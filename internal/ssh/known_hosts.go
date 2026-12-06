package ssh

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"

	gossh "golang.org/x/crypto/ssh"
)

type KnownHost struct {
	ID          string    `json:"id"`
	Host        string    `json:"host"`
	KeyType     string    `json:"key_type"`
	PublicKey   string    `json:"public_key"`
	Fingerprint string    `json:"fingerprint"`
	FirstSeen   time.Time `json:"first_seen"`
	LastSeen    time.Time `json:"last_seen"`
}

type knownHostsFile struct {
	Hosts map[string]KnownHost `json:"hosts"`
}

// HostKeyMismatchError is returned when a server presents a different public key than previously trusted.
type HostKeyMismatchError struct {
	Host                string
	KeyType             string
	ExpectedFingerprint string
	ReceivedFingerprint string
}

func (e *HostKeyMismatchError) Error() string {
	return fmt.Sprintf(
		"REMOTE HOST IDENTIFICATION HAS CHANGED for %s (%s): expected %s, got %s — revoke the old key in Trusted Hosts if this server was rebuilt",
		e.Host, e.KeyType, e.ExpectedFingerprint, e.ReceivedFingerprint,
	)
}

type KnownHostsStore struct {
	mu       sync.RWMutex
	filePath string
	hosts    map[string]KnownHost
	onTrust  func(host string)
}

func NewKnownHostsStore(dataDir string, onTrust func(host string)) (*KnownHostsStore, error) {
	if err := os.MkdirAll(dataDir, 0700); err != nil {
		return nil, err
	}
	s := &KnownHostsStore{
		filePath: filepath.Join(dataDir, "known_hosts.json"),
		hosts:    make(map[string]KnownHost),
		onTrust:  onTrust,
	}
	if err := s.Reload(); err != nil {
		return nil, err
	}
	return s, nil
}

func normalizeHost(hostname string) string {
	host, port, err := net.SplitHostPort(hostname)
	if err != nil {
		return strings.ToLower(strings.TrimSpace(hostname))
	}
	return net.JoinHostPort(strings.ToLower(host), port)
}

func hostID(normHost string) string {
	return base64.RawURLEncoding.EncodeToString([]byte(normHost))
}

func (s *KnownHostsStore) Reload() error {
	s.mu.Lock()
	defer s.mu.Unlock()

	raw, err := os.ReadFile(s.filePath)
	if os.IsNotExist(err) {
		s.hosts = make(map[string]KnownHost)
		return nil
	}
	if err != nil {
		return err
	}

	var data knownHostsFile
	if err := json.Unmarshal(raw, &data); err != nil {
		return err
	}
	if data.Hosts == nil {
		data.Hosts = make(map[string]KnownHost)
	}
	s.hosts = data.Hosts
	return nil
}

func (s *KnownHostsStore) saveLocked() error {
	raw, err := json.MarshalIndent(knownHostsFile{Hosts: s.hosts}, "", "  ")
	if err != nil {
		return err
	}
	tmpPath := s.filePath + ".tmp"
	if err := os.WriteFile(tmpPath, raw, 0600); err != nil {
		return err
	}
	return os.Rename(tmpPath, s.filePath)
}

// Verify implements gossh.HostKeyCallback using Trust-On-First-Use (TOFU).
func (s *KnownHostsStore) Verify(hostname string, _ net.Addr, key gossh.PublicKey) error {
	normHost := normalizeHost(hostname)
	receivedFP := gossh.FingerprintSHA256(key)
	receivedPub := strings.TrimSpace(string(gossh.MarshalAuthorizedKey(key)))
	now := time.Now().UTC()

	s.mu.Lock()
	existing, found := s.hosts[normHost]
	if !found {
		s.hosts[normHost] = KnownHost{
			ID:          hostID(normHost),
			Host:        normHost,
			KeyType:     key.Type(),
			PublicKey:   receivedPub,
			Fingerprint: receivedFP,
			FirstSeen:   now,
			LastSeen:    now,
		}
		err := s.saveLocked()
		onTrust := s.onTrust
		s.mu.Unlock()

		if err != nil {
			return fmt.Errorf("persist trusted host key: %w", err)
		}
		if onTrust != nil {
			onTrust(normHost)
		}
		return nil
	}

	storedKey, _, _, _, parseErr := gossh.ParseAuthorizedKey([]byte(existing.PublicKey))
	if parseErr != nil {
		s.mu.Unlock()
		return fmt.Errorf("corrupted known_hosts entry for %s: %w", normHost, parseErr)
	}

	if !bytes.Equal(storedKey.Marshal(), key.Marshal()) {
		s.mu.Unlock()
		return &HostKeyMismatchError{
			Host:                normHost,
			KeyType:             key.Type(),
			ExpectedFingerprint: existing.Fingerprint,
			ReceivedFingerprint: receivedFP,
		}
	}

	// Update LastSeen at most once per minute to avoid unnecessary disk writes
	if now.Sub(existing.LastSeen) > time.Minute {
		existing.LastSeen = now
		s.hosts[normHost] = existing
		_ = s.saveLocked()
	}
	s.mu.Unlock()
	return nil
}

func (s *KnownHostsStore) List() []KnownHost {
	s.mu.RLock()
	defer s.mu.RUnlock()

	out := make([]KnownHost, 0, len(s.hosts))
	for _, h := range s.hosts {
		out = append(out, h)
	}
	sort.Slice(out, func(i, j int) bool {
		return out[i].Host < out[j].Host
	})
	return out
}

func (s *KnownHostsStore) Delete(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	for normHost, entry := range s.hosts {
		if entry.ID == id {
			delete(s.hosts, normHost)
			return s.saveLocked()
		}
	}
	return errors.New("trusted host not found")
}
