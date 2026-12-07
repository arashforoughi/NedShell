package vault

import (
	"fmt"
	"strings"
	"sync"
	"time"

	"github.com/arashforoughi/NedShell/internal/model"
)

var (
	ephemeralMu       sync.RWMutex
	ephemeralSessions = make(map[string]model.Session)
	ephemeralCreds    = make(map[string]model.Credential)
)

func lookupEphemeralSession(id string) (model.Session, bool) {
	ephemeralMu.RLock()
	defer ephemeralMu.RUnlock()
	sess, ok := ephemeralSessions[id]
	return sess, ok
}

func lookupEphemeralCred(id string) (model.Credential, bool) {
	ephemeralMu.RLock()
	defer ephemeralMu.RUnlock()
	cred, ok := ephemeralCreds[id]
	return cred, ok
}

func clearEphemeral() {
	ephemeralMu.Lock()
	defer ephemeralMu.Unlock()
	ephemeralSessions = make(map[string]model.Session)
	ephemeralCreds = make(map[string]model.Credential)
}

// CreateQuickSession registers an in-memory SSH session (and optional one-time credential)
// without writing to sessions.json or vault.enc.
func (s *Store) CreateQuickSession(sess model.Session, tempCred *model.Credential) (model.Session, error) {
	s.mu.RLock()
	unlocked := s.unlocked
	s.mu.RUnlock()

	if !unlocked {
		return model.Session{}, ErrVaultLocked
	}

	now := time.Now().UnixNano()
	if sess.Port <= 0 || sess.Port > 65535 {
		sess.Port = 22
	}
	if strings.TrimSpace(sess.Username) == "" {
		sess.Username = "root"
	}
	if strings.TrimSpace(sess.Name) == "" {
		sess.Name = fmt.Sprintf("%s@%s", sess.Username, sess.Host)
	}
	sess.ID = fmt.Sprintf("quick_%d", now)
	sess.FolderID = "Quick Connect"

	ephemeralMu.Lock()
	defer ephemeralMu.Unlock()

	if tempCred != nil {
		credID := fmt.Sprintf("qcred_%d", now)
		tempCred.ID = credID
		ephemeralCreds[credID] = *tempCred
		sess.CredentialID = credID
	}

	ephemeralSessions[sess.ID] = sess
	return sess, nil
}
