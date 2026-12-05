package vault

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sync"

	"github.com/arashforoughi/NedShell/internal/model"
	"github.com/arashforoughi/NedShell/internal/ssh"
)

var (
	ErrVaultLocked       = errors.New("vault is locked")
	ErrSessionNotFound   = errors.New("session not found")
	ErrCredentialMissing = errors.New("credential not found in vault")
)

type Store struct {
	mu             sync.RWMutex
	dataDir        string
	masterPassword string
	unlocked       bool
	sessions       model.SessionsFile
	vault          model.VaultData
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
	return nil
}

func (s *Store) Lock() {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.masterPassword = ""
	s.vault = model.VaultData{Credentials: make(map[string]model.Credential)}
	s.unlocked = false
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

func (s *Store) ListCredentials() ([]model.Credential, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()

	if !s.unlocked {
		return nil, ErrVaultLocked
	}
	out := make([]model.Credential, 0, len(s.vault.Credentials))
	for _, c := range s.vault.Credentials {
		out = append(out, model.Credential{
			ID:   c.ID,
			Name: c.Name,
			Type: c.Type,
		})
	}
	return out, nil
}

func (s *Store) UpsertCredential(cred model.Credential) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	if !s.unlocked {
		return ErrVaultLocked
	}
	s.vault.Credentials[cred.ID] = cred
	return s.saveVaultLocked()
}

func (s *Store) DeleteCredential(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	if !s.unlocked {
		return ErrVaultLocked
	}
	delete(s.vault.Credentials, id)
	return s.saveVaultLocked()
}

func (s *Store) ResolveHops(sessionID string) ([]ssh.Hop, error) {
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
			return fmt.Errorf("%w: %s", ErrSessionNotFound, id)
		}

		for _, jumpID := range sess.JumpHostIDs {
			if err := visit(jumpID); err != nil {
				return err
			}
		}

		cred, ok := s.vault.Credentials[sess.CredentialID]
		if !ok {
			return fmt.Errorf("%w: %s (for %s)", ErrCredentialMissing, sess.CredentialID, sess.Name)
		}

		hops = append(hops, ssh.Hop{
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
