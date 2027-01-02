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

var ErrReadOnlyCredential = errors.New("system SSH keys from ~/.ssh cannot be deleted from the vault")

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
func (s *Store) pinPath() string      { return filepath.Join(s.dataDir, "vault.pin") }
func (s *Store) pinFailsPath() string { return filepath.Join(s.dataDir, "vault.pin.fails") }

func (s *Store) HasPIN() bool {
	if !s.IsInitialized() {
		return false
	}
	_, err := os.Stat(s.pinPath())
	return err == nil
}

func (s *Store) ChangeMasterPassword(currentPassword, newPassword string) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	if !s.unlocked {
		return ErrVaultLocked
	}
	if strings.TrimSpace(newPassword) == "" {
		return errors.New("new master password cannot be empty")
	}
	if len(newPassword) < 4 {
		return errors.New("new master password must be at least 4 characters")
	}
	if currentPassword != s.masterPassword {
		return errors.New("current master password is incorrect")
	}

	oldMaster := s.masterPassword
	s.masterPassword = newPassword
	if err := s.saveVaultLocked(); err != nil {
		s.masterPassword = oldMaster
		return err
	}
	s.lastActivity = time.Now()
	return nil
}

func (s *Store) SetPIN(pin string) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	if !s.unlocked || s.masterPassword == "" {
		return ErrVaultLocked
	}
	trimmed := strings.TrimSpace(pin)
	if trimmed == "" {
		_ = os.Remove(s.pinPath())
		_ = os.Remove(s.pinFailsPath())
		return nil
	}
	if len(trimmed) != 4 {
		return errors.New("PIN must be exactly 4 digits")
	}
	enc, err := Encrypt([]byte(s.masterPassword), "nedshell-pin-v1:"+trimmed)
	if err != nil {
		return err
	}
	if err := os.WriteFile(s.pinPath(), enc, 0600); err != nil {
		return err
	}
	_ = os.Remove(s.pinFailsPath())
	return nil
}

func (s *Store) UnlockWithPIN(pin string) error {
	trimmed := strings.TrimSpace(pin)
	if trimmed == "" {
		return errors.New("PIN cannot be empty")
	}
	blob, err := os.ReadFile(s.pinPath())
	if err != nil {
		return errors.New("PIN unlock is not configured; enter Master Password")
	}
	masterBytes, err := Decrypt(blob, "nedshell-pin-v1:"+trimmed)
	if err != nil {
		fails := 1
		if raw, rErr := os.ReadFile(s.pinFailsPath()); rErr == nil {
			_, _ = fmt.Sscanf(strings.TrimSpace(string(raw)), "%d", &fails)
			fails++
		}
		if fails >= 5 {
			_ = os.Remove(s.pinPath())
			_ = os.Remove(s.pinFailsPath())
			return errors.New("too many failed PIN attempts — PIN cleared, please unlock with Master Password")
		}
		_ = os.WriteFile(s.pinFailsPath(), []byte(fmt.Sprintf("%d", fails)), 0600)
		return fmt.Errorf("invalid PIN (%d/5 attempts)", fails)
	}
	_ = os.Remove(s.pinFailsPath())
	if err := s.Unlock(string(masterBytes)); err != nil {
		// Stale local PIN points to an older Master Password (e.g. after pulling vault.enc from another device)
		_ = os.Remove(s.pinPath())
		_ = os.Remove(s.pinFailsPath())
		return errors.New("local PIN does not match the synced vault — PIN cleared, please unlock with your synced Master Password")
	}
	return nil
}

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
		switch strings.ToLower(strings.TrimSpace(sess.Protocol)) {
		case "vnc":
			sess.Port = 5900
		case "rdp":
			sess.Port = 3389
		default:
			sess.Port = 22
		}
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

func (s *Store) CreateFolder(name string) (model.Folder, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	trimmed := strings.TrimSpace(name)
	if trimmed == "" {
		return model.Folder{}, fmt.Errorf("folder name is required")
	}
	if strings.EqualFold(trimmed, ssh.LocalSSHConfigFolder) {
		return model.Folder{ID: "ssh_config", Name: ssh.LocalSSHConfigFolder}, nil
	}
	for _, f := range s.sessions.Folders {
		if strings.EqualFold(strings.TrimSpace(f.Name), trimmed) {
			return f, nil
		}
	}
	folder := model.Folder{
		ID:   fmt.Sprintf("fld_%d", time.Now().UnixNano()),
		Name: trimmed,
	}
	s.sessions.Folders = append(s.sessions.Folders, folder)
	if err := s.saveSessionsLocked(); err != nil {
		return model.Folder{}, err
	}
	return folder, nil
}

func (s *Store) RenameFolder(oldName, newName string) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	oldTrim := strings.TrimSpace(oldName)
	newTrim := strings.TrimSpace(newName)
	if oldTrim == "" || newTrim == "" {
		return fmt.Errorf("both old and new folder names are required")
	}
	if strings.EqualFold(oldTrim, ssh.LocalSSHConfigFolder) || strings.EqualFold(newTrim, ssh.LocalSSHConfigFolder) {
		return fmt.Errorf("cannot rename the live ~/.ssh/config folder")
	}
	if oldTrim == newTrim {
		return nil
	}

	for i := range s.sessions.Sessions {
		if strings.TrimSpace(s.sessions.Sessions[i].FolderID) == oldTrim {
			s.sessions.Sessions[i].FolderID = newTrim
		}
	}

	nextFolders := make([]model.Folder, 0, len(s.sessions.Folders)+1)
	hasTarget := false
	for _, f := range s.sessions.Folders {
		fName := strings.TrimSpace(f.Name)
		if fName == oldTrim {
			if !hasTarget {
				f.Name = newTrim
				nextFolders = append(nextFolders, f)
				hasTarget = true
			}
			continue
		}
		if strings.EqualFold(fName, newTrim) {
			if !hasTarget {
				nextFolders = append(nextFolders, f)
				hasTarget = true
			}
			continue
		}
		nextFolders = append(nextFolders, f)
	}
	if !hasTarget {
		nextFolders = append(nextFolders, model.Folder{
			ID:   fmt.Sprintf("fld_%d", time.Now().UnixNano()),
			Name: newTrim,
		})
	}
	s.sessions.Folders = nextFolders
	return s.saveSessionsLocked()
}

// DissolveFolder deletes a folder and all sessions inside it.
func (s *Store) DissolveFolder(name string) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	trimmed := strings.TrimSpace(name)
	if trimmed == "" {
		return fmt.Errorf("folder name is required")
	}
	if strings.EqualFold(trimmed, ssh.LocalSSHConfigFolder) {
		return fmt.Errorf("cannot delete the live ~/.ssh/config folder")
	}

	remainingSessions := make([]model.Session, 0, len(s.sessions.Sessions))
	for _, sess := range s.sessions.Sessions {
		if strings.TrimSpace(sess.FolderID) != trimmed {
			remainingSessions = append(remainingSessions, sess)
		}
	}
	s.sessions.Sessions = remainingSessions

	nextFolders := make([]model.Folder, 0, len(s.sessions.Folders))
	for _, f := range s.sessions.Folders {
		if strings.TrimSpace(f.Name) != trimmed {
			nextFolders = append(nextFolders, f)
		}
	}
	s.sessions.Folders = nextFolders
	return s.saveSessionsLocked()
}

func (s *Store) ReorderFolders(folderNames []string) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	existingByName := make(map[string]model.Folder, len(s.sessions.Folders))
	for _, f := range s.sessions.Folders {
		key := strings.TrimSpace(f.Name)
		if key != "" {
			existingByName[key] = f
		}
	}

	seen := make(map[string]bool, len(folderNames))
	next := make([]model.Folder, 0, len(folderNames)+len(s.sessions.Folders))
	for i, raw := range folderNames {
		name := strings.TrimSpace(raw)
		if name == "" || seen[name] || strings.EqualFold(name, ssh.LocalSSHConfigFolder) {
			continue
		}
		seen[name] = true
		if cur, ok := existingByName[name]; ok {
			cur.Name = name
			next = append(next, cur)
		} else {
			next = append(next, model.Folder{
				ID:   fmt.Sprintf("fld_%d_%d", time.Now().UnixNano(), i),
				Name: name,
			})
		}
	}
	for _, f := range s.sessions.Folders {
		key := strings.TrimSpace(f.Name)
		if key != "" && !seen[key] && !strings.EqualFold(key, ssh.LocalSSHConfigFolder) {
			seen[key] = true
			next = append(next, f)
		}
	}
	s.sessions.Folders = next
	return s.saveSessionsLocked()
}

func (s *Store) ReorderSessions(ordered []model.Session) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	existingByID := make(map[string]model.Session, len(s.sessions.Sessions))
	for _, sess := range s.sessions.Sessions {
		existingByID[sess.ID] = sess
	}

	seen := make(map[string]bool, len(ordered))
	next := make([]model.Session, 0, len(s.sessions.Sessions))
	for _, item := range ordered {
		cur, ok := existingByID[item.ID]
		if !ok || seen[item.ID] {
			continue
		}
		seen[item.ID] = true
		cur.FolderID = item.FolderID
		cur.Favorite = item.Favorite
		next = append(next, cur)
	}
	for _, sess := range s.sessions.Sessions {
		if !seen[sess.ID] {
			next = append(next, sess)
		}
	}
	s.sessions.Sessions = next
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

func (s *Store) GetSSHConfigSettings() model.SSHConfigSettings {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.sessions.SSHConfigSettings
}

func (s *Store) UpdateSSHConfigSettings(cfg model.SSHConfigSettings) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.sessions.SSHConfigSettings = cfg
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

func (s *Store) GetVPNProfiles() []model.VPNProfile {
	s.mu.RLock()
	defer s.mu.RUnlock()
	if s.sessions.VPNProfiles == nil {
		return []model.VPNProfile{}
	}
	out := make([]model.VPNProfile, len(s.sessions.VPNProfiles))
	copy(out, s.sessions.VPNProfiles)
	return out
}

func (s *Store) UpsertVPNProfile(profile model.VPNProfile) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	updated := false
	for i, existing := range s.sessions.VPNProfiles {
		if existing.ID == profile.ID {
			s.sessions.VPNProfiles[i] = profile
			updated = true
			break
		}
	}
	if !updated {
		s.sessions.VPNProfiles = append(s.sessions.VPNProfiles, profile)
	}
	return s.saveSessionsLocked()
}

func (s *Store) DeleteVPNProfile(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	filtered := make([]model.VPNProfile, 0, len(s.sessions.VPNProfiles))
	for _, p := range s.sessions.VPNProfiles {
		if p.ID != id {
			filtered = append(filtered, p)
		}
	}
	s.sessions.VPNProfiles = filtered
	return s.saveSessionsLocked()
}

func localSSHKeyCredentials() []model.Credential {
	discovered := ssh.DiscoverLocalSSHPrivateKeys()
	if len(discovered) == 0 {
		return nil
	}
	usedIDs := make(map[string]int, len(discovered))
	out := make([]model.Credential, 0, len(discovered))
	for _, k := range discovered {
		base := strings.Map(func(r rune) rune {
			if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '_' || r == '-' {
				return r
			}
			return '_'
		}, filepath.Base(k.Path))
		base = strings.Trim(base, "_")
		if base == "" {
			base = "key"
		}
		id := "local_ssh_" + base
		usedIDs[id]++
		if usedIDs[id] > 1 {
			id = fmt.Sprintf("%s_%d", id, usedIDs[id])
		}
		pubKey, fp := DerivePublicKeyInfo(k.PrivateKey, "")
		if pubKey == "" && k.PublicKey != "" {
			pubKey, fp = PublicKeyInfoFromAuthorizedKey(k.PublicKey)
		}
		out = append(out, model.Credential{
			ID:          id,
			Name:        k.Name,
			Type:        "key",
			PrivateKey:  k.PrivateKey,
			PublicKey:   pubKey,
			Fingerprint: fp,
			ReadOnly:    true,
			Source:      "local_ssh",
		})
	}
	return out
}

func lookupLocalSSHKeyCredential(id string) (model.Credential, bool) {
	if !strings.HasPrefix(id, "local_ssh_") {
		return model.Credential{}, false
	}
	for _, c := range localSSHKeyCredentials() {
		if c.ID == id {
			return c, true
		}
	}
	return model.Credential{}, false
}

func (s *Store) ListCredentials() ([]model.Credential, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	if !s.unlocked {
		return nil, ErrVaultLocked
	}
	s.lastActivity = time.Now()

	localCreds := localSSHKeyCredentials()
	localKeys := make(map[string]bool, len(localCreds))
	localFPs := make(map[string]bool, len(localCreds))
	out := make([]model.Credential, 0, len(localCreds)+len(s.vault.Credentials))

	for _, lc := range localCreds {
		if norm := strings.TrimSpace(lc.PrivateKey); norm != "" {
			localKeys[norm] = true
		}
		if lc.Fingerprint != "" {
			localFPs[lc.Fingerprint] = true
		}
		out = append(out, model.Credential{
			ID:          lc.ID,
			Name:        lc.Name,
			Type:        lc.Type,
			PublicKey:   lc.PublicKey,
			Fingerprint: lc.Fingerprint,
			ReadOnly:    true,
			Source:      "local_ssh",
		})
	}

	for _, c := range s.vault.Credentials {
		isLegacySSH := strings.HasPrefix(c.ID, "cred_ssh_") || c.Source == "local_ssh"
		norm := strings.TrimSpace(c.PrivateKey)
		if isLegacySSH && ((norm != "" && localKeys[norm]) || (c.Fingerprint != "" && localFPs[c.Fingerprint])) {
			continue
		}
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
			ReadOnly:    c.ReadOnly || isLegacySSH,
			Source:      c.Source,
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
		if lc, lok := lookupLocalSSHKeyCredential(id); lok {
			return lc, nil
		}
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
	if existing, ok := s.vault.Credentials[cred.ID]; ok {
		if existing.ReadOnly || existing.Source == "local_ssh" {
			return ErrReadOnlyCredential
		}
		if cred.Type == existing.Type {
			if cred.Type == "password" && cred.Password == "" {
				cred.Password = existing.Password
			}
			if cred.Type == "key" {
				if strings.TrimSpace(cred.PrivateKey) == "" {
					cred.PrivateKey = existing.PrivateKey
					if cred.Passphrase == "" {
						cred.Passphrase = existing.Passphrase
					}
				}
				if cred.PublicKey == "" {
					cred.PublicKey = existing.PublicKey
				}
				if cred.Fingerprint == "" {
					cred.Fingerprint = existing.Fingerprint
				}
			}
		}
	}
	if cred.Type == "key" && strings.TrimSpace(cred.PrivateKey) != "" {
		if pubKey, fp := DerivePublicKeyInfo(cred.PrivateKey, cred.Passphrase); pubKey != "" || fp != "" {
			cred.PublicKey = pubKey
			cred.Fingerprint = fp
		}
	}
	s.lastActivity = time.Now()
	s.vault.Credentials[cred.ID] = cred
	return s.saveVaultLocked()
}

// ImportLocalSSHKeys imports private keys from ~/.ssh into the unlocked vault, skipping duplicates.
func (s *Store) ImportLocalSSHKeys() (int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	if !s.unlocked {
		return 0, ErrVaultLocked
	}

	discovered := ssh.DiscoverLocalSSHPrivateKeys()
	if len(discovered) == 0 {
		return 0, nil
	}

	existingKeys := make(map[string]bool, len(s.vault.Credentials))
	existingFPs := make(map[string]bool, len(s.vault.Credentials))
	for _, c := range s.vault.Credentials {
		if norm := strings.TrimSpace(c.PrivateKey); norm != "" {
			existingKeys[norm] = true
		}
		if c.Fingerprint != "" {
			existingFPs[c.Fingerprint] = true
		}
	}

	imported := 0
	for i, k := range discovered {
		norm := strings.TrimSpace(k.PrivateKey)
		if norm == "" || existingKeys[norm] {
			continue
		}
		pubKey, fp := DerivePublicKeyInfo(k.PrivateKey, "")
		if fp != "" && existingFPs[fp] {
			continue
		}
		base := strings.Map(func(r rune) rune {
			if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '_' || r == '-' {
				return r
			}
			return '_'
		}, filepath.Base(k.Path))
		id := fmt.Sprintf("cred_ssh_%d_%d_%s", time.Now().UnixNano(), i, strings.Trim(base, "_"))
		s.vault.Credentials[id] = model.Credential{
			ID:          id,
			Name:        k.Name,
			Type:        "key",
			PrivateKey:  k.PrivateKey,
			PublicKey:   pubKey,
			Fingerprint: fp,
		}
		existingKeys[norm] = true
		if fp != "" {
			existingFPs[fp] = true
		}
		imported++
	}

	if imported > 0 {
		if err := s.saveVaultLocked(); err != nil {
			return imported, err
		}
	}
	return imported, nil
}

func (s *Store) DeleteCredential(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	if !s.unlocked {
		return ErrVaultLocked
	}
	if strings.HasPrefix(id, "local_ssh_") || strings.HasPrefix(id, "cred_ssh_") {
		return ErrReadOnlyCredential
	}
	if existing, ok := s.vault.Credentials[id]; ok && (existing.ReadOnly || existing.Source == "local_ssh") {
		return ErrReadOnlyCredential
	}
	s.lastActivity = time.Now()
	delete(s.vault.Credentials, id)
	return s.saveVaultLocked()
}

func (s *Store) buildHopForSessionLocked(sess model.Session, localIdentityFile string, includeAgentKeys bool) (ssh.Hop, error) {
	port := sess.Port
	if port <= 0 {
		port = 22
	}

	var cred model.Credential
	hasCred := false
	if sess.CredentialID != "" {
		c, ok := s.vault.Credentials[sess.CredentialID]
		if !ok {
			c, ok = lookupLocalSSHKeyCredential(sess.CredentialID)
		}
		if !ok {
			c, ok = lookupEphemeralCred(sess.CredentialID)
		}
		if !ok {
			return ssh.Hop{}, fmt.Errorf("%w: %s (for %s)", ErrCredentialMissing, sess.CredentialID, sess.Name)
		}
		cred = c
		hasCred = true
	}

	var agentKeys []ssh.AgentKey
	if includeAgentKeys && sess.AgentForward {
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
		if hasCred && cred.Type == "key" && strings.TrimSpace(cred.PrivateKey) != "" && !seenKeyIDs[cred.ID] {
			agentKeys = append(agentKeys, ssh.AgentKey{
				Name:       cred.Name,
				PrivateKey: []byte(cred.PrivateKey),
				Passphrase: []byte(cred.Passphrase),
			})
		}
	}

	hop := ssh.Hop{
		Name:         sess.Name,
		Host:         sess.Host,
		Port:         port,
		Username:     sess.Username,
		AgentForward: includeAgentKeys && sess.AgentForward,
		AgentKeys:    agentKeys,
	}

	if hasCred {
		hop.Password = cred.Password
		if cred.PrivateKey != "" {
			hop.PrivateKey = []byte(cred.PrivateKey)
		}
		if cred.Passphrase != "" {
			hop.Passphrase = []byte(cred.Passphrase)
		}
		return hop, nil
	}

	// No explicit vault credential assigned (e.g. ~/.ssh/config entry): try local IdentityFile or ~/.ssh/id_* first, then vault keys
	if keyBytes, err := ssh.ReadLocalIdentityKey(localIdentityFile); err == nil && len(keyBytes) > 0 {
		hop.PrivateKey = keyBytes
		for _, c := range s.vault.Credentials {
			if c.Type == "key" && c.Passphrase != "" && strings.TrimSpace(c.PrivateKey) == strings.TrimSpace(string(keyBytes)) {
				hop.Passphrase = []byte(c.Passphrase)
				break
			}
		}
		return hop, nil
	}

	for _, c := range s.vault.Credentials {
		if c.Type == "key" && strings.TrimSpace(c.PrivateKey) != "" {
			hop.PrivateKey = []byte(c.PrivateKey)
			if c.Passphrase != "" {
				hop.Passphrase = []byte(c.Passphrase)
			}
			return hop, nil
		}
	}
	for _, c := range s.vault.Credentials {
		if c.Password != "" {
			hop.Password = c.Password
			return hop, nil
		}
	}

	return hop, nil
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

	inStack := make(map[string]bool)
	done := make(map[string]bool)
	var hops []ssh.Hop

	var visit func(id string) error
	visit = func(id string) error {
		if done[id] {
			return nil
		}
		if inStack[id] {
			return fmt.Errorf("circular jump_host_ids detected at %s", id)
		}
		inStack[id] = true
		defer delete(inStack, id)

		localIdentityFile := ""
		sess, ok := sessMap[id]
		if !ok {
			sess, ok = lookupEphemeralSession(id)
			if !ok {
				sess, localIdentityFile, ok = ssh.LookupLocalSSHConfigSession(id)
				if !ok {
					return fmt.Errorf("%w: %s", ErrSessionNotFound, id)
				}
			}
		}

		for _, jumpID := range sess.JumpHostIDs {
			if err := visit(jumpID); err != nil {
				return err
			}
		}

		hop, err := s.buildHopForSessionLocked(sess, localIdentityFile, id == sessionID)
		if err != nil {
			return err
		}
		hops = append(hops, hop)
		done[id] = true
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

	inStack := make(map[string]bool)
	done := make(map[string]bool)
	var hops []ssh.Hop

	var visit func(id string) error
	visit = func(id string) error {
		if done[id] {
			return nil
		}
		if inStack[id] {
			return fmt.Errorf("circular jump_host_ids detected at %s", id)
		}
		inStack[id] = true
		defer delete(inStack, id)

		localIdentityFile := ""
		sess, ok := sessMap[id]
		if !ok {
			sess, ok = lookupEphemeralSession(id)
			if !ok {
				sess, localIdentityFile, ok = ssh.LookupLocalSSHConfigSession(id)
				if !ok {
					return fmt.Errorf("%w: %s", ErrSessionNotFound, id)
				}
			}
		}

		for _, jumpID := range sess.JumpHostIDs {
			if err := visit(jumpID); err != nil {
				return err
			}
		}

		hop, err := s.buildHopForSessionLocked(sess, localIdentityFile, false)
		if err != nil {
			return err
		}
		hops = append(hops, hop)
		done[id] = true
		return nil
	}

	if err := visit(sessionID); err != nil {
		return nil, err
	}
	return hops, nil
}

// ReloadFromDisk reloads metadata files (sessions, snippets, tunnels) and updates initialization state after a remote pull.
func (s *Store) ResolveDirectHop(host string, port int, username string, credentialID string) (ssh.Hop, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	if !s.unlocked {
		return ssh.Hop{}, ErrVaultLocked
	}
	s.lastActivity = time.Now()
	if port <= 0 {
		port = 22
	}
	if strings.TrimSpace(username) == "" {
		username = "root"
	}
	sess := model.Session{
		Host:         strings.TrimSpace(host),
		Port:         port,
		Username:     strings.TrimSpace(username),
		CredentialID: strings.TrimSpace(credentialID),
	}
	return s.buildHopForSessionLocked(sess, "", true)
}

func (s *Store) Reload() error {
	s.mu.Lock()
	if data, err := os.ReadFile(filepath.Join(s.dataDir, "sessions.json")); err == nil {
		var next model.SessionsFile
		if err := json.Unmarshal(data, &next); err != nil {
			s.mu.Unlock()
			return err
		}
		s.sessions = next
	} else if !os.IsNotExist(err) {
		s.mu.Unlock()
		return err
	}
	wasUnlocked := s.unlocked
	pw := s.masterPassword
	vaultPath := filepath.Join(s.dataDir, "vault.enc")
	s.mu.Unlock()

	if wasUnlocked && pw != "" {
		if _, err := os.Stat(vaultPath); err == nil {
			if err := s.Unlock(pw); err != nil {
				// Pulled vault.enc uses a different Master Password; clear stale local PIN so UI asks for Master Password
				_ = os.Remove(s.pinPath())
				_ = os.Remove(s.pinFailsPath())
				s.Lock()
			}
		}
	}
	return nil
}

type RemoteDesktopTarget struct {
	Session  model.Session
	Password string
	JumpHops []ssh.Hop
}

// ResolveRemoteDesktopTarget resolves a VNC or RDP session along with its optional Vault password and SSH jump chain.
func (s *Store) ResolveRemoteDesktopTarget(sessionID string) (RemoteDesktopTarget, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	if !s.unlocked {
		return RemoteDesktopTarget{}, ErrVaultLocked
	}
	s.lastActivity = time.Now()

	sessMap := make(map[string]model.Session, len(s.sessions.Sessions))
	for _, item := range s.sessions.Sessions {
		sessMap[item.ID] = item
	}

	targetSess, ok := sessMap[sessionID]
	if !ok {
		targetSess, ok = lookupEphemeralSession(sessionID)
		if !ok {
			return RemoteDesktopTarget{}, fmt.Errorf("%w: %s", ErrSessionNotFound, sessionID)
		}
	}

	var password string
	if strings.TrimSpace(targetSess.CredentialID) != "" {
		cred, ok := s.vault.Credentials[targetSess.CredentialID]
		if !ok {
			cred, ok = lookupEphemeralCred(targetSess.CredentialID)
			if !ok {
				return RemoteDesktopTarget{}, fmt.Errorf("%w: %s (for %s)", ErrCredentialMissing, targetSess.CredentialID, targetSess.Name)
			}
		}
		password = cred.Password
	}

	inStack := map[string]bool{sessionID: true}
	done := make(map[string]bool)
	var jumpHops []ssh.Hop

	var visitJump func(id string) error
	visitJump = func(id string) error {
		if done[id] {
			return nil
		}
		if inStack[id] {
			return fmt.Errorf("circular jump_host_ids detected at %s", id)
		}
		inStack[id] = true
		defer delete(inStack, id)

		js, ok := sessMap[id]
		if !ok {
			js, ok = lookupEphemeralSession(id)
			if !ok {
				return fmt.Errorf("%w: %s", ErrSessionNotFound, id)
			}
		}

		for _, parentJump := range js.JumpHostIDs {
			if err := visitJump(parentJump); err != nil {
				return err
			}
		}

		cred, ok := s.vault.Credentials[js.CredentialID]
		if !ok {
			cred, ok = lookupEphemeralCred(js.CredentialID)
			if !ok {
				return fmt.Errorf("%w: %s (for %s)", ErrCredentialMissing, js.CredentialID, js.Name)
			}
		}

		jumpHops = append(jumpHops, ssh.Hop{
			Name:       js.Name,
			Host:       js.Host,
			Port:       js.Port,
			Username:   js.Username,
			Password:   cred.Password,
			PrivateKey: []byte(cred.PrivateKey),
			Passphrase: []byte(cred.Passphrase),
		})
		done[id] = true
		return nil
	}

	for _, jid := range targetSess.JumpHostIDs {
		if err := visitJump(jid); err != nil {
			return RemoteDesktopTarget{}, err
		}
	}

	return RemoteDesktopTarget{
		Session:  targetSess,
		Password: password,
		JumpHops: jumpHops,
	}, nil
}
