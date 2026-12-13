package vault

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/arashforoughi/NedShell/internal/model"
	"github.com/arashforoughi/NedShell/internal/ssh"
)

var (
	ErrVaultLocked       = errors.New("vault is locked")
	ErrSessionNotFound   = errors.New("session not found")
	ErrCredentialMissing = errors.New("credential not found in vault")
)

type Store struct {
	mu              sync.RWMutex
	dataDir         string
	masterPassword  string
	unlocked        bool
	lastActivity    time.Time
	autoLockTimeout time.Duration
	onAutoLock      func()
	sessions        model.SessionsFile
	vault           model.VaultData
}

func NewStore(dataDir string) (*Store, error) {
	if err := os.MkdirAll(dataDir, 0700); err != nil {
		return nil, err
	}
	s := &Store{
		dataDir: dataDir,
		sessions: model.SessionsFile{
			Folders:  []model.Folder{},
			Sessions: []model.Session{},
		},
		vault: model.VaultData{
			Credentials: make(map[string]model.Credential),
		},
	}
	_ = s.ReloadSessions()
	return s, nil
}

// EnableAutoLock starts a background watcher that locks the vault after d of inactivity.
func (s *Store) EnableAutoLock(d time.Duration, onAutoLock func()) {
	if d <= 0 {
		return
	}
	s.mu.Lock()
	s.autoLockTimeout = d
	s.onAutoLock = onAutoLock
	s.mu.Unlock()

	go func() {
		ticker := time.NewTicker(15 * time.Second)
		defer ticker.Stop()
		for range ticker.C {
			s.mu.Lock()
			expired := s.unlocked && s.autoLockTimeout > 0 && time.Since(s.lastActivity) > s.autoLockTimeout
			if expired {
				s.masterPassword = ""
				s.vault = model.VaultData{Credentials: make(map[string]model.Credential)}
				s.unlocked = false
			}
			cb := s.onAutoLock
			s.mu.Unlock()

			if expired && cb != nil {
				cb()
			}
		}
	}()
}

func (s *Store) AutoLockMinutes() int {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return int(s.autoLockTimeout.Minutes())
}

// Touch resets the idle auto-lock timer while the user is actively interacting with SSH or SFTP.
func (s *Store) Touch() {
	s.mu.Lock()
	if s.unlocked {
		s.lastActivity = time.Now()
	}
	s.mu.Unlock()
}

func (s *Store) sessionsPath() string { return filepath.Join(s.dataDir, "sessions.json") }
func (s *Store) vaultPath() string    { return filepath.Join(s.dataDir, "vault.enc") }

func (s *Store) IsInitialized() bool {
	_, err := os.Stat(s.vaultPath())
	return err == nil
}

func (s *Store) IsUnlocked() bool {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.unlocked
}

func (s *Store) Unlock(password string) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	if password == "" {
		return errors.New("master password cannot be empty")
	}

	if !s.IsInitialized() {
		s.masterPassword = password
		s.vault = model.VaultData{Credentials: make(map[string]model.Credential)}
		s.unlocked = true
		s.lastActivity = time.Now()
		return s.saveVaultLocked()
	}

	blob, err := os.ReadFile(s.vaultPath())
	if err != nil {
		return err
	}

	plaintext, err := Decrypt(blob, password)
	if err != nil {
		return errors.New("invalid master password or corrupted vault")
	}

	var data model.VaultData
	if err := json.Unmarshal(plaintext, &data); err != nil {
		return err
	}
	if data.Credentials == nil {
		data.Credentials = make(map[string]model.Credential)
	}

	s.masterPassword = password
	s.vault = data
	s.unlocked = true
	s.lastActivity = time.Now()
	return nil
}

func (s *Store) Lock() {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.masterPassword = ""
	s.vault = model.VaultData{Credentials: make(map[string]model.Credential)}
	s.unlocked = false
	clearEphemeral()
}

func (s *Store) ReloadSessions() error {
	s.mu.Lock()
	defer s.mu.Unlock()

	raw, err := os.ReadFile(s.sessionsPath())
	if os.IsNotExist(err) {
		return nil
	}
	if err != nil {
		return err
	}
	return json.Unmarshal(raw, &s.sessions)
}

func (s *Store) saveSessionsLocked() error {
	raw, err := json.MarshalIndent(s.sessions, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(s.sessionsPath(), raw, 0600)
}

func (s *Store) saveVaultLocked() error {
	if !s.unlocked {
		return ErrVaultLocked
	}
	raw, err := json.Marshal(s.vault)
	if err != nil {
		return err
	}
	encrypted, err := Encrypt(raw, s.masterPassword)
	if err != nil {
		return err
	}
	return os.WriteFile(s.vaultPath(), encrypted, 0600)
}

func (s *Store) GetSessions() model.SessionsFile {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.sessions
}

func (s *Store) UpsertSession(sess model.Session) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	if sess.Port == 0 {
		sess.Port = 22
	}
	updated := false
	for i, existing := range s.sessions.Sessions {
		if existing.ID == sess.ID {
			s.sessions.Sessions[i] = sess
			updated = true
			break
		}
	}
	if !updated {
		s.sessions.Sessions = append(s.sessions.Sessions, sess)
	}
	return s.saveSessionsLocked()
}

func (s *Store) UpsertSessionsBulk(items []model.Session) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	indexByID := make(map[string]int, len(s.sessions.Sessions))
	for i, existing := range s.sessions.Sessions {
		indexByID[existing.ID] = i
	}

	for _, sess := range items {
		if sess.Port == 0 {
			sess.Port = 22
		}
		if idx, exists := indexByID[sess.ID]; exists {
			s.sessions.Sessions[idx] = sess
		} else {
			indexByID[sess.ID] = len(s.sessions.Sessions)
			s.sessions.Sessions = append(s.sessions.Sessions, sess)
		}
	}
	return s.saveSessionsLocked()
}

func (s *Store) DeleteSession(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	filtered := make([]model.Session, 0, len(s.sessions.Sessions))
	for _, sess := range s.sessions.Sessions {
		if sess.ID != id {
			filtered = append(filtered, sess)
		}
	}
	s.sessions.Sessions = filtered
	return s.saveSessionsLocked()
}

func (s *Store) GetSnippets() []model.Snippet {
	s.mu.RLock()
	defer s.mu.RUnlock()
	if s.sessions.Snippets == nil {
		return []model.Snippet{}
	}
	return s.sessions.Snippets
}

func (s *Store) UpsertSnippet(snip model.Snippet) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	updated := false
	for i, existing := range s.sessions.Snippets {
		if existing.ID == snip.ID {
			s.sessions.Snippets[i] = snip
			updated = true
			break
		}
	}
	if !updated {
		s.sessions.Snippets = append(s.sessions.Snippets, snip)
	}
	return s.saveSessionsLocked()
}

func (s *Store) DeleteSnippet(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	filtered := make([]model.Snippet, 0, len(s.sessions.Snippets))
	for _, snip := range s.sessions.Snippets {
		if snip.ID != id {
			filtered = append(filtered, snip)
		}
	}
	s.sessions.Snippets = filtered
	return s.saveSessionsLocked()
}

func (s *Store) GetTunnels() []model.TunnelRule {
	s.mu.RLock()
	defer s.mu.RUnlock()
	if s.sessions.Tunnels == nil {
		return []model.TunnelRule{}
	}
	return s.sessions.Tunnels
}

func (s *Store) UpsertTunnel(rule model.TunnelRule) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	updated := false
	for i, existing := range s.sessions.Tunnels {
		if existing.ID == rule.ID {
			s.sessions.Tunnels[i] = rule
			updated = true
			break
		}
	}
	if !updated {
		s.sessions.Tunnels = append(s.sessions.Tunnels, rule)
	}
	return s.saveSessionsLocked()
}

func (s *Store) DeleteTunnel(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	filtered := make([]model.TunnelRule, 0, len(s.sessions.Tunnels))
	for _, rule := range s.sessions.Tunnels {
		if rule.ID != id {
			filtered = append(filtered, rule)
		}
	}
	s.sessions.Tunnels = filtered
	return s.saveSessionsLocked()
}

func (s *Store) ListCredentials() ([]model.Credential, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	if !s.unlocked {
		return nil, ErrVaultLocked
	}
	s.lastActivity = time.Now()
	out := make([]model.Credential, 0, len(s.vault.Credentials))
	for _, c := range s.vault.Credentials {
		pubKey := c.PublicKey
		fp := c.Fingerprint
		if c.Type == "key" && pubKey == "" && c.PrivateKey != "" {
			pubKey, fp = DerivePublicKeyInfo(c.PrivateKey, c.Passphrase)
		}
		out = append(out, model.Credential{
			ID:          c.ID,
			Name:        c.Name,
			Type:        c.Type,
			PublicKey:   pubKey,
			Fingerprint: fp,
		})
	}
	return out, nil
}

func (s *Store) GetCredential(id string) (model.Credential, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	if !s.unlocked {
		return model.Credential{}, ErrVaultLocked
	}
	s.lastActivity = time.Now()
	c, ok := s.vault.Credentials[id]
	if !ok {
		return model.Credential{}, fmt.Errorf("%w: %s", ErrCredentialMissing, id)
	}
	if c.Type == "key" && c.PublicKey == "" && c.PrivateKey != "" {
		c.PublicKey, c.Fingerprint = DerivePublicKeyInfo(c.PrivateKey, c.Passphrase)
	}
	return c, nil
}

func (s *Store) UpsertCredential(cred model.Credential) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	if !s.unlocked {
		return ErrVaultLocked
	}
	s.lastActivity = time.Now()
	s.vault.Credentials[cred.ID] = cred
	return s.saveVaultLocked()
}

func (s *Store) DeleteCredential(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	if !s.unlocked {
		return ErrVaultLocked
	}
	s.lastActivity = time.Now()
	delete(s.vault.Credentials, id)
	return s.saveVaultLocked()
}

func (s *Store) ResolveHops(sessionID string) ([]ssh.Hop, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	if !s.unlocked {
		return nil, ErrVaultLocked
	}
	s.lastActivity = time.Now()

	sessMap := make(map[string]model.Session, len(s.sessions.Sessions))
	for _, sess := range s.sessions.Sessions {
		sessMap[sess.ID] = sess
	}

	visited := make(map[string]bool)
	var hops []ssh.Hop

	var visit func(id string) error
	visit = func(id string) error {
		if visited[id] {
			return fmt.Errorf("circular jump_host_ids detected at %s", id)
		}
		visited[id] = true

		sess, ok := sessMap[id]
		if !ok {
			sess, ok = lookupEphemeralSession(id)
			if !ok {
				return fmt.Errorf("%w: %s", ErrSessionNotFound, id)
			}
		}

		for _, jumpID := range sess.JumpHostIDs {
			if err := visit(jumpID); err != nil {
				return err
			}
		}

		cred, ok := s.vault.Credentials[sess.CredentialID]
		if !ok {
			cred, ok = lookupEphemeralCred(sess.CredentialID)
			if !ok {
				return fmt.Errorf("%w: %s (for %s)", ErrCredentialMissing, sess.CredentialID, sess.Name)
			}
		}

		var agentKeys []ssh.AgentKey
		if id == sessionID && sess.AgentForward {
			seenKeyIDs := make(map[string]bool)
			for _, c := range s.vault.Credentials {
				if c.Type == "key" && strings.TrimSpace(c.PrivateKey) != "" {
					agentKeys = append(agentKeys, ssh.AgentKey{
						Name:       c.Name,
						PrivateKey: []byte(c.PrivateKey),
						Passphrase: []byte(c.Passphrase),
					})
					seenKeyIDs[c.ID] = true
				}
			}
			if cred.Type == "key" && strings.TrimSpace(cred.PrivateKey) != "" && !seenKeyIDs[cred.ID] {
				agentKeys = append(agentKeys, ssh.AgentKey{
					Name:       cred.Name,
					PrivateKey: []byte(cred.PrivateKey),
					Passphrase: []byte(cred.Passphrase),
				})
			}
		}

		hops = append(hops, ssh.Hop{
			Name:         sess.Name,
			Host:         sess.Host,
			Port:         sess.Port,
			Username:     sess.Username,
			Password:     cred.Password,
			PrivateKey:   []byte(cred.PrivateKey),
			Passphrase:   []byte(cred.Passphrase),
			AgentForward: id == sessionID && sess.AgentForward,
			AgentKeys:    agentKeys,
		})
		return nil
	}

	if err := visit(sessionID); err != nil {
		return nil, err
	}
	return hops, nil
}

// ResolveHopsPassive resolves the jump chain without resetting the vault idle auto-lock timer.
func (s *Store) ResolveHopsPassive(sessionID string) ([]ssh.Hop, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()

	if !s.unlocked {
		return nil, ErrVaultLocked
	}

	sessMap := make(map[string]model.Session, len(s.sessions.Sessions))
	for _, sess := range s.sessions.Sessions {
		sessMap[sess.ID] = sess
	}

	visited := make(map[string]bool)
	var hops []ssh.Hop

	var visit func(id string) error
	visit = func(id string) error {
		if visited[id] {
			return fmt.Errorf("circular jump_host_ids detected at %s", id)
		}
		visited[id] = true

		sess, ok := sessMap[id]
		if !ok {
			sess, ok = lookupEphemeralSession(id)
			if !ok {
				return fmt.Errorf("%w: %s", ErrSessionNotFound, id)
			}
		}

		for _, jumpID := range sess.JumpHostIDs {
			if err := visit(jumpID); err != nil {
				return err
			}
		}

		cred, ok := s.vault.Credentials[sess.CredentialID]
		if !ok {
			cred, ok = lookupEphemeralCred(sess.CredentialID)
			if !ok {
				return fmt.Errorf("%w: %s (for %s)", ErrCredentialMissing, sess.CredentialID, sess.Name)
			}
		}

		hops = append(hops, ssh.Hop{
			Name:       sess.Name,
			Host:       sess.Host,
			Port:       sess.Port,
			Username:   sess.Username,
			Password:   cred.Password,
			PrivateKey: []byte(cred.PrivateKey),
			Passphrase: []byte(cred.Passphrase),
		})
		return nil
	}

	if err := visit(sessionID); err != nil {
		return nil, err
	}
	return hops, nil
}

// ReloadFromDisk reloads metadata files (sessions, snippets, tunnels) and updates initialization state after a remote pull.
func (s *Store) Reload() error {
	s.Lock()
	s.mu.Lock()
	defer s.mu.Unlock()

	data, err := os.ReadFile(filepath.Join(s.dataDir, "sessions.json"))
	if err != nil {
		if os.IsNotExist(err) {
			return nil
		}
		return err
	}
	return json.Unmarshal(data, &s.sessions)
}
