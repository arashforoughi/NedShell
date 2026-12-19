package ssh

import (
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/arashforoughi/NedShell/internal/model"
)

const LocalSSHConfigFolder = "~/.ssh/config"

type LocalSSHKeyFile struct {
	Name       string
	Path       string
	PrivateKey string
	PublicKey  string
}

var localSSHCache struct {
	mu          sync.Mutex
	fingerprint string
	drafts      []ImportedSessionDraft
	byID        map[string]ImportedSessionDraft
}

func localSSHDir() string {
	home, err := os.UserHomeDir()
	if err != nil || strings.TrimSpace(home) == "" {
		return ""
	}
	return filepath.Join(home, ".ssh")
}

func localSSHConfigPath() string {
	dir := localSSHDir()
	if dir == "" {
		return ""
	}
	return filepath.Join(dir, "config")
}

func computeSSHConfigFingerprint(mainPath string) string {
	info, err := os.Stat(mainPath)
	if err != nil {
		return ""
	}
	var sb strings.Builder
	fmt.Fprintf(&sb, "%s:%d:%d;", mainPath, info.ModTime().UnixNano(), info.Size())

	sshDir := filepath.Dir(mainPath)
	for _, sub := range []string{"config.d", "conf.d"} {
		entries, err := os.ReadDir(filepath.Join(sshDir, sub))
		if err != nil {
			continue
		}
		for _, e := range entries {
			if fi, err := e.Info(); err == nil && !fi.IsDir() {
				fmt.Fprintf(&sb, "%s:%d:%d;", e.Name(), fi.ModTime().UnixNano(), fi.Size())
			}
		}
	}
	return sb.String()
}

func refreshLocalSSHConfigCache() []ImportedSessionDraft {
	cfgPath := localSSHConfigPath()
	if cfgPath == "" {
		return nil
	}

	fp := computeSSHConfigFingerprint(cfgPath)
	localSSHCache.mu.Lock()
	defer localSSHCache.mu.Unlock()

	if fp == "" {
		localSSHCache.fingerprint = ""
		localSSHCache.drafts = nil
		localSSHCache.byID = nil
		return nil
	}

	if fp == localSSHCache.fingerprint && localSSHCache.byID != nil {
		return localSSHCache.drafts
	}

	raw, err := os.ReadFile(cfgPath)
	if err != nil {
		return nil
	}

	preview := parseSSHConfigInternal(string(raw), LocalSSHConfigFolder, defaultOSUsername(), "", filepath.Dir(cfgPath), true)
	byID := make(map[string]ImportedSessionDraft, len(preview.Sessions))
	for _, d := range preview.Sessions {
		if d.IdentityFile != "" {
			d.IdentityFile = expandSSHPath(d.IdentityFile)
		}
		byID[d.ID] = d
	}

	localSSHCache.fingerprint = fp
	localSSHCache.drafts = preview.Sessions
	localSSHCache.byID = byID
	return preview.Sessions
}

// LocalSSHConfigExists reports whether ~/.ssh/config exists on the local machine.
func LocalSSHConfigExists() bool {
	p := localSSHConfigPath()
	if p == "" {
		return false
	}
	info, err := os.Stat(p)
	return err == nil && !info.IsDir()
}

// GetLocalSSHConfigSessions returns live sessions parsed from ~/.ssh/config.
func GetLocalSSHConfigSessions() []model.Session {
	drafts := refreshLocalSSHConfigCache()
	if len(drafts) == 0 {
		return nil
	}
	out := make([]model.Session, 0, len(drafts))
	for _, d := range drafts {
		out = append(out, d.Session)
	}
	return out
}

// LookupLocalSSHConfigSession finds a session by ID from ~/.ssh/config along with its expanded IdentityFile path.
func LookupLocalSSHConfigSession(id string) (model.Session, string, bool) {
	if !strings.HasPrefix(id, "sshcfg_") {
		return model.Session{}, "", false
	}
	_ = refreshLocalSSHConfigCache()
	localSSHCache.mu.Lock()
	defer localSSHCache.mu.Unlock()
	if localSSHCache.byID == nil {
		return model.Session{}, "", false
	}
	d, ok := localSSHCache.byID[id]
	if !ok {
		return model.Session{}, "", false
	}
	return d.Session, d.IdentityFile, true
}

// ReadLocalIdentityKey reads a private key file referenced by ~/.ssh/config (trying common default keys if empty).
func ReadLocalIdentityKey(identityFile string) ([]byte, error) {
	if strings.TrimSpace(identityFile) != "" {
		return os.ReadFile(expandSSHPath(identityFile))
	}
	home, err := os.UserHomeDir()
	if err != nil || home == "" {
		return nil, os.ErrNotExist
	}
	for _, name := range []string{"id_ed25519", "id_ecdsa", "id_rsa"} {
		p := filepath.Join(home, ".ssh", name)
		if b, err := os.ReadFile(p); err == nil && len(b) > 0 {
			return b, nil
		}
	}
	return nil, fmt.Errorf("no default SSH key found in ~/.ssh")
}

// DiscoverLocalSSHPrivateKeys scans ~/.ssh and IdentityFile directives in ~/.ssh/config for private key files.
func DiscoverLocalSSHPrivateKeys() []LocalSSHKeyFile {
	sshDir := localSSHDir()
	if sshDir == "" {
		return nil
	}

	candidatePaths := make([]string, 0, 8)
	seenPaths := make(map[string]bool)
	addCandidate := func(p string) {
		p = expandSSHPath(p)
		if p == "" {
			return
		}
		if clean, err := filepath.Abs(p); err == nil {
			p = clean
		}
		if !seenPaths[p] {
			seenPaths[p] = true
			candidatePaths = append(candidatePaths, p)
		}
	}

	ignoredNames := map[string]bool{
		"config":           true,
		"known_hosts":      true,
		"known_hosts.old":  true,
		"authorized_keys":  true,
		"authorized_keys2": true,
		"environment":      true,
		"rc":               true,
		".ds_store":        true,
	}

	if entries, err := os.ReadDir(sshDir); err == nil {
		for _, entry := range entries {
			if entry.IsDir() {
				continue
			}
			name := entry.Name()
			lower := strings.ToLower(name)
			if strings.HasSuffix(lower, ".pub") || ignoredNames[lower] {
				continue
			}
			addCandidate(filepath.Join(sshDir, name))
		}
	}

	for _, draft := range refreshLocalSSHConfigCache() {
		if draft.IdentityFile != "" && !strings.HasSuffix(strings.ToLower(draft.IdentityFile), ".pub") {
			addCandidate(draft.IdentityFile)
		}
	}

	sort.Strings(candidatePaths)
	out := make([]LocalSSHKeyFile, 0, len(candidatePaths))
	for _, p := range candidatePaths {
		info, err := os.Stat(p)
		if err != nil || info.IsDir() || info.Size() == 0 || info.Size() > 65536 {
			continue
		}
		raw, err := os.ReadFile(p)
		if err != nil {
			continue
		}
		trimmed := strings.TrimSpace(string(raw))
		if !strings.HasPrefix(trimmed, "-----BEGIN ") || !strings.Contains(trimmed, "PRIVATE KEY-----") {
			continue
		}
		label := p
		if filepath.Dir(p) == sshDir {
			label = "~/.ssh/" + filepath.Base(p)
		}
		pubText := ""
		if pubRaw, err := os.ReadFile(p + ".pub"); err == nil {
			pubText = strings.TrimSpace(string(pubRaw))
		}
		out = append(out, LocalSSHKeyFile{
			Name:       label,
			Path:       p,
			PrivateKey: trimmed + "\n",
			PublicKey:  pubText,
		})
	}
	return out
}

var _ = time.Now
