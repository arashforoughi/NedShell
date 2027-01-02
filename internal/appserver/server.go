package appserver

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	storagesync "github.com/arashforoughi/NedShell/internal/sync"
	"io"
	"io/fs"
	"log"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/arashforoughi/NedShell/internal/audit"
	"github.com/arashforoughi/NedShell/internal/auth"
	"github.com/arashforoughi/NedShell/internal/model"
	"github.com/arashforoughi/NedShell/internal/ssh"
	gitSync "github.com/arashforoughi/NedShell/internal/sync"
	"github.com/arashforoughi/NedShell/internal/vault"
)

func writeJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(payload)
}

func writeErr(w http.ResponseWriter, status int, err error) {
	writeJSON(w, status, map[string]string{"error": err.Error()})
}

type Config struct {
	DataDir          string
	ListenAddr       string
	ReadClipboard    func() (string, error)
	WriteClipboard   func(string) error
	ToggleFullscreen func() bool
	IsFullscreen     func() bool
	WindowPlatform   string
	WindowFrameless  bool
	MinimizeWindow   func()
	ToggleMaximize   func() bool
	IsMaximized      func() bool
	CloseWindow      func()
	GetWindowPos     func() (int, int)
	SetWindowPos     func(x, y int)
}

type Instance struct {
	Addr     string
	Handler  http.Handler
	Shutdown func(ctx context.Context) error
}

func Start(cfg Config, uiFS fs.FS) (*Instance, error) {
	if cfg.DataDir == "" {
		cfg.DataDir = "./data"
	}
	if cfg.ListenAddr == "" {
		cfg.ListenAddr = ":8080"
	}
	dataDir := &cfg.DataDir
	listenAddr := &cfg.ListenAddr

	authMgr, err := auth.NewManager(os.Getenv("NEDSHELL_AUTH_USER"), os.Getenv("NEDSHELL_AUTH_PASS"))
	if err != nil {
		log.Fatalf("init auth: %v", err)
	}
	if authMgr.Enabled() {
		log.Println("built-in login authentication is enabled")
	}

	var allowedOrigins []string
	if rawOrigins := os.Getenv("ALLOWED_ORIGINS"); rawOrigins != "" {
		allowedOrigins = strings.Split(rawOrigins, ",")
	}

	store, err := vault.NewStore(*dataDir)
	if err != nil {
		log.Fatalf("init store: %v", err)
	}

	var syncer *gitSync.GitSyncer
	if repo := os.Getenv("GITHUB_SYNC_REPO"); repo != "" {
		syncer = &gitSync.GitSyncer{
			LocalDir: *dataDir,
			RepoURL:  repo,
			Token:    os.Getenv("GITHUB_SYNC_TOKEN"),
		}
		if err := syncer.Pull(); err != nil {
			log.Printf("warning: initial GitHub pull failed: %v", err)
		} else {
			_ = store.ReloadSessions()
			log.Println("synced initial state from GitHub")
		}
	}

	autoPush := func(msg string) {
		if syncer == nil {
			return
		}
		go func() {
			if err := syncer.Push(msg); err != nil {
				log.Printf("background git push failed: %v", err)
			}
		}()
	}

	knownHosts, err := ssh.NewKnownHostsStore(*dataDir, func(host string) {
		autoPush("chore(ssh): trust host key for " + host)
	})
	if err != nil {
		log.Fatalf("init known_hosts store: %v", err)
	}

	auditLog := audit.NewLogger(*dataDir)
	prefsStore := NewPreferencesStore(*dataDir)
	recStore := NewRecordingStore(*dataDir, prefsStore)
	sftpMgr := ssh.NewSFTPManager(knownHosts.Verify)
	termRegistry := ssh.NewTerminalRegistry()

	tunnelBind := os.Getenv("TUNNEL_BIND_ADDR") // Defaults to 0.0.0.0 inside container
	tunnelMgr := ssh.NewTunnelManager(tunnelBind, knownHosts.Verify)
	vpnMgr := ssh.NewVPNManager()

	telemetryMgr := ssh.NewTelemetryManager(knownHosts.Verify)

	closeAllSessions := func() {
		termRegistry.CloseAll()
		sftpMgr.CloseAll()
		tunnelMgr.StopAll()
		vpnMgr.Stop()
		telemetryMgr.CloseAll()
	}

	autoStartTunnels := func() {
		for _, rule := range store.GetTunnels() {
			if !rule.AutoStart || tunnelMgr.IsRunning(rule.ID) {
				continue
			}
			rCopy := rule
			_ = tunnelMgr.StartSupervised(rCopy, func() ([]ssh.Hop, error) {
				return store.ResolveHopsPassive(rCopy.SessionID)
			})
		}
	}

	if minsStr := os.Getenv("VAULT_AUTO_LOCK_MINUTES"); minsStr != "" {
		if mins, err := strconv.Atoi(minsStr); err == nil && mins > 0 {
			store.EnableAutoLock(time.Duration(mins)*time.Minute, func() {
				log.Printf("vault auto-locked after %d minutes of inactivity (active sessions preserved)", mins)
			})
			log.Printf("vault auto-lock enabled (%d minutes)", mins)
		}
	}

	storageMgr := storagesync.NewStorageManager(*dataDir)

	proxyAuth := auth.LoadProxyAuthFromEnv()

	mux := http.NewServeMux()

	// --- Status & Optional Built-In Auth ---
	mux.HandleFunc("GET /api/status", func(w http.ResponseWriter, r *http.Request) {
		proxyUser, proxyOK := proxyAuth.AuthenticateRequest(r)
		authMode := "password"
		if proxyOK {
			authMode = "proxy"
		}

		_, proxyAuthed := proxyAuth.AuthenticateRequest(r)
		authed := proxyAuthed || (authMgr.IsAuthenticated(r))
		unlocked := false
		if authed {
			unlocked = store.IsUnlocked()
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"auth_enabled":      proxyOK || proxyAuth.Enabled() || (authMgr.Enabled()),
			"authenticated":     proxyOK || (authed),
			"auth_mode":         authMode,
			"auth_user":         proxyUser,
			"proxy_logout_url":  proxyAuth.LogoutURL(),
			"initialized":       store.IsInitialized(),
			"pin_enabled":       store.HasPIN(),
			"unlocked":          unlocked,
			"sync_enabled":      storageMgr.IsSyncEnabled(),
			"sync_provider":     storageMgr.GetPublicConfig().Provider,
			"auto_lock_minutes": store.AutoLockMinutes(),
		})
	})

	// --- Storage & Sync Backend Configuration ---
	mux.HandleFunc("GET /api/storage/config", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		writeJSON(w, http.StatusOK, storageMgr.GetPublicConfig())
	})

	mux.HandleFunc("POST /api/storage/config", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		var req storagesync.StorageConfig
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		pub, err := storageMgr.SaveConfig(req)
		if err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		writeJSON(w, http.StatusOK, pub)
	})

	mux.HandleFunc("DELETE /api/storage/config", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		pub, err := storageMgr.DisconnectConfig()
		if err != nil {
			writeErr(w, http.StatusInternalServerError, err)
			return
		}
		writeJSON(w, http.StatusOK, pub)
	})

	mux.HandleFunc("POST /api/storage/test", func(w http.ResponseWriter, r *http.Request) {
		var req storagesync.StorageConfig
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		if err := storageMgr.TestConfig(req); err != nil {
			writeErr(w, http.StatusBadGateway, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
	})

	mux.HandleFunc("POST /api/sync/pull", func(w http.ResponseWriter, r *http.Request) {
		res, err := storageMgr.PullWithResult()
		if err != nil {
			writeErr(w, http.StatusBadGateway, err)
			return
		}
		if err := store.Reload(); err != nil {
			writeErr(w, http.StatusInternalServerError, fmt.Errorf("pulled files but failed to reload sessions/vault: %w", err))
			return
		}
		if err := prefsStore.Reload(); err != nil {
			writeErr(w, http.StatusInternalServerError, fmt.Errorf("pulled files but failed to reload preferences: %w", err))
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"ok":             true,
			"files":          res.Files,
			"branch":         res.Branch,
			"changed":        res.Changed,
			"sessions_count": res.SessionsCount,
			"folders_count":  res.FoldersCount,
			"vault_locked":   !store.IsUnlocked(),
		})
	})

	mux.HandleFunc("POST /api/sync/push", func(w http.ResponseWriter, r *http.Request) {
		res, err := storageMgr.PushWithResult()
		if err != nil {
			writeErr(w, http.StatusBadGateway, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"ok":             true,
			"files":          res.Files,
			"branch":         res.Branch,
			"changed":        res.Changed,
			"sessions_count": res.SessionsCount,
			"folders_count":  res.FoldersCount,
		})
	})

	mux.HandleFunc("POST /api/auth/login", func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			Username string `json:"username"`
			Password string `json:"password"`
		}
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		ok, errMsg := authMgr.Login(w, r, req.Username, req.Password)
		if !ok {
			writeJSON(w, http.StatusUnauthorized, map[string]string{"error": errMsg})
			return
		}
		writeJSON(w, http.StatusOK, map[string]bool{"authenticated": true})
	})

	mux.HandleFunc("POST /api/auth/logout", func(w http.ResponseWriter, r *http.Request) {
		authMgr.Logout(w)
		store.Lock()
		closeAllSessions()
		writeJSON(w, http.StatusOK, map[string]bool{"authenticated": false})
	})

	// --- Vault Lifecycle ---
	mux.HandleFunc("POST /api/vault/unlock", func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			MasterPassword string `json:"master_password"`
			PIN            string `json:"pin"`
		}
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		wasInit := store.IsInitialized()
		var unlockErr error
		if !wasInit && strings.TrimSpace(req.MasterPassword) != "" {
			unlockErr = store.Unlock(req.MasterPassword)
			if unlockErr == nil && strings.TrimSpace(req.PIN) != "" {
				if pinErr := store.SetPIN(req.PIN); pinErr != nil {
					writeErr(w, http.StatusBadRequest, pinErr)
					return
				}
			}
		} else if strings.TrimSpace(req.PIN) != "" {
			unlockErr = store.UnlockWithPIN(req.PIN)
		} else {
			unlockErr = store.Unlock(req.MasterPassword)
		}
		if unlockErr != nil {
			writeErr(w, http.StatusUnauthorized, unlockErr)
			return
		}
		if !wasInit {
			autoPush("chore: initialize encrypted vault")
		}
		if importedKeys, err := store.ImportLocalSSHKeys(); err == nil && importedKeys > 0 {
			autoPush(fmt.Sprintf("chore(vault): import %d local ssh key(s)", importedKeys))
		}
		go autoStartTunnels()
		writeJSON(w, http.StatusOK, map[string]bool{"unlocked": true})
	})

	mux.HandleFunc("POST /api/vault/lock", func(w http.ResponseWriter, r *http.Request) {
		store.Lock()
		writeJSON(w, http.StatusOK, map[string]bool{"unlocked": false})
	})

	mux.HandleFunc("POST /api/vault/password", func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			CurrentPassword string `json:"current_password"`
			NewPassword     string `json:"new_password"`
			PIN             string `json:"pin"`
		}
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		hadPIN := store.HasPIN()
		if err := store.ChangeMasterPassword(req.CurrentPassword, req.NewPassword); err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		if strings.TrimSpace(req.PIN) != "" {
			if err := store.SetPIN(req.PIN); err != nil {
				writeErr(w, http.StatusBadRequest, err)
				return
			}
		} else if hadPIN {
			// Clear old PIN wrapped with old password unless a new PIN was provided
			_ = store.SetPIN("")
		}
		autoPush("chore(vault): rotate master password")
		writeJSON(w, http.StatusOK, map[string]bool{"ok": true, "pin_enabled": store.HasPIN()})
	})

	mux.HandleFunc("POST /api/vault/pin", func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			PIN string `json:"pin"`
		}
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		if err := store.SetPIN(req.PIN); err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]bool{"pin_enabled": store.HasPIN()})
	})

	// --- Sessions CRUD ---
	mux.HandleFunc("GET /api/sessions", func(w http.ResponseWriter, r *http.Request) {
		data := store.GetSessions()
		sshCfgSettings := store.GetSSHConfigSettings()
		if sshCfgSettings.CredentialID == "" && store.IsUnlocked() {
			discovered := ssh.DiscoverLocalSSHPrivateKeys()
			if len(discovered) == 1 {
				if creds, err := store.ListCredentials(); err == nil {
					for _, c := range creds {
						if c.Type == "key" && (c.Name == discovered[0].Name || strings.HasSuffix(c.Name, "/"+filepath.Base(discovered[0].Path))) {
							sshCfgSettings.CredentialID = c.ID
							_ = store.UpdateSSHConfigSettings(sshCfgSettings)
							break
						}
					}
				}
			}
		}
		data.SSHConfigSettings = sshCfgSettings
		sshCfgSessions := ssh.GetLocalSSHConfigSessions()
		if !sshCfgSettings.Hidden && (len(sshCfgSessions) > 0 || ssh.LocalSSHConfigExists()) {
			hasFolder := false
			for _, f := range data.Folders {
				if strings.EqualFold(strings.TrimSpace(f.Name), ssh.LocalSSHConfigFolder) {
					hasFolder = true
					break
				}
			}
			if !hasFolder {
				data.Folders = append([]model.Folder{{ID: "ssh_config", Name: ssh.LocalSSHConfigFolder}}, data.Folders...)
			}
			if sshCfgSettings.CredentialID != "" {
				for i := range sshCfgSessions {
					sshCfgSessions[i].CredentialID = sshCfgSettings.CredentialID
				}
			}
			data.Sessions = append(sshCfgSessions, data.Sessions...)
		}
		writeJSON(w, http.StatusOK, data)
	})

	// --- Native System Clipboard Bridge & History ---
	ensureClipboardWatcher()

	mux.HandleFunc("GET /api/clipboard", func(w http.ResponseWriter, r *http.Request) {
		var (
			text string
			err  error
		)
		if cfg.ReadClipboard != nil {
			text, err = cfg.ReadClipboard()
		}
		if cfg.ReadClipboard == nil || err != nil {
			text, err = readSystemClipboard()
		}
		if err != nil {
			writeErr(w, http.StatusInternalServerError, err)
			return
		}
		recordClipboardEntry(text)
		writeJSON(w, http.StatusOK, map[string]string{"text": text})
	})

	mux.HandleFunc("POST /api/clipboard", func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			Text string `json:"text"`
		}
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		var writeErrOut error
		if cfg.WriteClipboard != nil {
			writeErrOut = cfg.WriteClipboard(req.Text)
		}
		if cfg.WriteClipboard == nil || writeErrOut != nil {
			writeErrOut = writeSystemClipboard(req.Text)
		}
		if err := writeErrOut; err != nil {
			writeErr(w, http.StatusInternalServerError, err)
			return
		}
		recordClipboardEntry(req.Text)
		writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
	})

	mux.HandleFunc("GET /api/clipboard/history", func(w http.ResponseWriter, r *http.Request) {
		readClip := readSystemClipboard
		if cfg.ReadClipboard != nil {
			readClip = func() (string, error) {
				if t, e := cfg.ReadClipboard(); e == nil {
					return t, nil
				}
				return readSystemClipboard()
			}
		}
		if text, err := readClip(); err == nil && text != "" {
			recordClipboardEntry(text)
		}
		writeJSON(w, http.StatusOK, map[string]any{"items": getClipboardHistory()})
	})

	mux.HandleFunc("DELETE /api/clipboard/history", func(w http.ResponseWriter, r *http.Request) {
		id := strings.TrimSpace(r.URL.Query().Get("id"))
		deleteClipboardHistory(id)
		writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
	})

	mux.HandleFunc("POST /api/ssh-config/settings", func(w http.ResponseWriter, r *http.Request) {
		var req model.SSHConfigSettings
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		if err := store.UpdateSSHConfigSettings(req); err != nil {
			writeErr(w, http.StatusInternalServerError, err)
			return
		}
		writeJSON(w, http.StatusOK, req)
	})

	mux.HandleFunc("POST /api/sessions/{id}/credential", func(w http.ResponseWriter, r *http.Request) {
		id := r.PathValue("id")
		var req struct {
			CredentialID string `json:"credential_id"`
		}
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		if strings.HasPrefix(id, "sshcfg_") {
			cfg := store.GetSSHConfigSettings()
			cfg.CredentialID = strings.TrimSpace(req.CredentialID)
			if err := store.UpdateSSHConfigSettings(cfg); err != nil {
				writeErr(w, http.StatusInternalServerError, err)
				return
			}
			writeJSON(w, http.StatusOK, map[string]any{"ok": true, "credential_id": cfg.CredentialID})
			return
		}
		for _, s := range store.GetSessions().Sessions {
			if s.ID == id {
				updated := s
				updated.CredentialID = strings.TrimSpace(req.CredentialID)
				if err := store.UpsertSession(updated); err != nil {
					writeErr(w, http.StatusInternalServerError, err)
					return
				}
				autoPush("chore(sessions): update credential for " + updated.Name)
				writeJSON(w, http.StatusOK, updated)
				return
			}
		}
		writeErr(w, http.StatusNotFound, fmt.Errorf("session not found"))
	})

	mux.HandleFunc("POST /api/sessions", func(w http.ResponseWriter, r *http.Request) {
		var sess model.Session
		if err := json.NewDecoder(r.Body).Decode(&sess); err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		if sess.ID == "" {
			sess.ID = fmt.Sprintf("sess_%d", time.Now().UnixNano())
		}
		if err := store.UpsertSession(sess); err != nil {
			writeErr(w, http.StatusInternalServerError, err)
			return
		}
		auditLog.Record("config", "session.save", sess.Name, fmt.Sprintf("%s@%s:%d", sess.Username, sess.Host, sess.Port), "ok")
		autoPush("chore(sessions): update " + sess.Name)
		writeJSON(w, http.StatusOK, sess)
	})

	mux.HandleFunc("POST /api/folders", func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			Name string `json:"name"`
		}
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		folder, err := store.CreateFolder(req.Name)
		if err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		auditLog.Record("config", "folder.create", folder.Name, "created folder", "ok")
		autoPush("chore(folders): create " + folder.Name)
		writeJSON(w, http.StatusOK, folder)
	})

	mux.HandleFunc("POST /api/folders/rename", func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			OldName string `json:"old_name"`
			NewName string `json:"new_name"`
		}
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		if err := store.RenameFolder(req.OldName, req.NewName); err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		auditLog.Record("config", "folder.rename", req.NewName, fmt.Sprintf("renamed from %s", req.OldName), "ok")
		autoPush("chore(folders): rename " + req.OldName + " -> " + req.NewName)
		writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
	})

	mux.HandleFunc("POST /api/folders/dissolve", func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			Name string `json:"name"`
		}
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		if err := store.DissolveFolder(req.Name); err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		auditLog.Record("config", "folder.dissolve", req.Name, "deleted folder and contained servers", "ok")
		autoPush("chore(folders): dissolve " + req.Name)
		writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
	})

	mux.HandleFunc("POST /api/folders/reorder", func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			Folders []string `json:"folders"`
		}
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		if err := store.ReorderFolders(req.Folders); err != nil {
			writeErr(w, http.StatusInternalServerError, err)
			return
		}
		autoPush("chore(folders): reorder folders")
		writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
	})

	mux.HandleFunc("POST /api/sessions/reorder", func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			Sessions []model.Session `json:"sessions"`
		}
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		if err := store.ReorderSessions(req.Sessions); err != nil {
			writeErr(w, http.StatusInternalServerError, err)
			return
		}
		autoPush("chore(sessions): reorder servers")
		writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
	})

	mux.HandleFunc("POST /api/sessions/{id}/copy-id", func(w http.ResponseWriter, r *http.Request) {
		if !store.IsUnlocked() {
			writeErr(w, http.StatusLocked, vault.ErrVaultLocked)
			return
		}
		sessionID := r.PathValue("id")
		var req struct {
			CredentialID     string `json:"credential_id"`
			SwitchCredential bool   `json:"switch_credential"`
		}
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		if strings.TrimSpace(req.CredentialID) == "" {
			writeErr(w, http.StatusBadRequest, fmt.Errorf("credential_id is required"))
			return
		}

		cred, err := store.GetCredential(req.CredentialID)
		if err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		if cred.Type != "key" || strings.TrimSpace(cred.PublicKey) == "" {
			writeErr(w, http.StatusBadRequest, fmt.Errorf("selected credential does not contain a valid SSH public key"))
			return
		}

		hops, err := store.ResolveHops(sessionID)
		if err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}

		alreadyPresent, err := ssh.DeployPublicKey(hops, knownHosts.Verify, cred.PublicKey)
		if err != nil {
			auditLog.Record("ssh", "key.copy_id", sessionID, "key="+cred.Name+" err="+err.Error(), "error")
			writeErr(w, http.StatusBadGateway, err)
			return
		}

		var updatedSess *model.Session
		switched := false
		for _, s := range store.GetSessions().Sessions {
			if s.ID == sessionID {
				copySess := s
				if req.SwitchCredential && copySess.CredentialID != cred.ID {
					copySess.CredentialID = cred.ID
					if saveErr := store.UpsertSession(copySess); saveErr != nil {
						writeErr(w, http.StatusInternalServerError, saveErr)
						return
					}
					switched = true
					autoPush("chore(sessions): switch " + copySess.Name + " to key " + cred.Name)
				}
				updatedSess = &copySess
				break
			}
		}

		targetLabel := sessionID
		if updatedSess != nil {
			targetLabel = updatedSess.Name
		}
		auditLog.Record("ssh", "key.copy_id", targetLabel, fmt.Sprintf("key=%s already_present=%v switched=%v", cred.Name, alreadyPresent, switched), "ok")
		writeJSON(w, http.StatusOK, map[string]any{
			"deployed":            true,
			"already_present":     alreadyPresent,
			"switched_credential": switched,
			"session":             updatedSess,
		})
	})

	mux.HandleFunc("DELETE /api/sessions/{id}", func(w http.ResponseWriter, r *http.Request) {
		id := r.PathValue("id")
		if strings.HasPrefix(id, "sshcfg_") {
			writeJSON(w, http.StatusOK, map[string]string{"deleted": id})
			return
		}
		if err := store.DeleteSession(id); err != nil {
			writeErr(w, http.StatusInternalServerError, err)
			return
		}
		auditLog.Record("config", "session.delete", id, "", "ok")
		autoPush("chore(sessions): delete " + id)
		writeJSON(w, http.StatusOK, map[string]string{"deleted": id})
	})

	// --- Ephemeral Quick Connect (RAM-only, never persisted or synced) ---
	mux.HandleFunc("POST /api/sessions/quick", func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			Host         string   `json:"host"`
			Port         int      `json:"port"`
			Username     string   `json:"username"`
			CredentialID string   `json:"credential_id"`
			Password     string   `json:"password"`
			PrivateKey   string   `json:"private_key"`
			Passphrase   string   `json:"passphrase"`
			JumpHostIDs  []string `json:"jump_host_ids"`
			AgentForward bool     `json:"agent_forward"`
		}
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		if strings.TrimSpace(req.Host) == "" {
			writeErr(w, http.StatusBadRequest, fmt.Errorf("host is required"))
			return
		}

		var tempCred *model.Credential
		if req.CredentialID == "" {
			if strings.TrimSpace(req.PrivateKey) != "" {
				tempCred = &model.Credential{
					Name:       "Quick Key",
					Type:       "key",
					PrivateKey: req.PrivateKey,
					Passphrase: req.Passphrase,
				}
			} else if req.Password != "" {
				tempCred = &model.Credential{
					Name:     "Quick Password",
					Type:     "password",
					Password: req.Password,
				}
			} else {
				writeErr(w, http.StatusBadRequest, fmt.Errorf("select a vault credential or enter a password/key"))
				return
			}
		}

		sess, err := store.CreateQuickSession(model.Session{
			Host:         strings.TrimSpace(req.Host),
			Port:         req.Port,
			Username:     strings.TrimSpace(req.Username),
			CredentialID: req.CredentialID,
			JumpHostIDs:  req.JumpHostIDs,
			AgentForward: req.AgentForward,
		}, tempCred)
		if err != nil {
			status := http.StatusBadRequest
			if errors.Is(err, vault.ErrVaultLocked) {
				status = http.StatusLocked
			}
			writeErr(w, status, err)
			return
		}
		writeJSON(w, http.StatusOK, sess)
	})

	// --- Command Snippets CRUD ---
	mux.HandleFunc("GET /api/snippets", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusOK, store.GetSnippets())
	})

	mux.HandleFunc("POST /api/snippets", func(w http.ResponseWriter, r *http.Request) {
		var snip model.Snippet
		if err := json.NewDecoder(r.Body).Decode(&snip); err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		if strings.TrimSpace(snip.Name) == "" || strings.TrimSpace(snip.Command) == "" {
			writeErr(w, http.StatusBadRequest, fmt.Errorf("snippet name and command are required"))
			return
		}
		if snip.ID == "" {
			snip.ID = fmt.Sprintf("snip_%d", time.Now().UnixNano())
		}
		if err := store.UpsertSnippet(snip); err != nil {
			writeErr(w, http.StatusInternalServerError, err)
			return
		}
		autoPush("chore(snippets): update " + snip.Name)
		writeJSON(w, http.StatusOK, snip)
	})

	mux.HandleFunc("DELETE /api/snippets/{id}", func(w http.ResponseWriter, r *http.Request) {
		id := r.PathValue("id")
		if err := store.DeleteSnippet(id); err != nil {
			writeErr(w, http.StatusInternalServerError, err)
			return
		}
		autoPush("chore(snippets): delete " + id)
		writeJSON(w, http.StatusOK, map[string]string{"deleted": id})
	})

	// --- SSH Port Forwarding (-L) & SOCKS5 (-D) Tunnels ---
	// --- Local sshuttle VPN (Linux & macOS) ---
	mux.HandleFunc("GET /api/vpn/status", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusOK, vpnMgr.Status())
	})

	mux.HandleFunc("GET /api/vpn/profiles", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusOK, store.GetVPNProfiles())
	})

	mux.HandleFunc("POST /api/vpn/profiles", func(w http.ResponseWriter, r *http.Request) {
		var p model.VPNProfile
		if err := json.NewDecoder(r.Body).Decode(&p); err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		p.Name = strings.TrimSpace(p.Name)
		p.SessionID = strings.TrimSpace(p.SessionID)
		if p.Name == "" || p.SessionID == "" {
			writeErr(w, http.StatusBadRequest, fmt.Errorf("name and session_id are required"))
			return
		}
		if p.ID == "" {
			p.ID = fmt.Sprintf("vpn_%d", time.Now().UnixNano())
		}
		if len(p.Subnets) == 0 {
			p.Subnets = []string{"0/0"}
		}
		if err := store.UpsertVPNProfile(p); err != nil {
			writeErr(w, http.StatusInternalServerError, err)
			return
		}
		auditLog.Record("vpn", "vpn.profile_save", p.Name, strings.Join(p.Subnets, ","), "ok")
		autoPush("chore(vpn): save profile " + p.Name)
		writeJSON(w, http.StatusOK, p)
	})

	mux.HandleFunc("DELETE /api/vpn/profiles/{id}", func(w http.ResponseWriter, r *http.Request) {
		id := r.PathValue("id")
		if st := vpnMgr.Status(); st.ActiveProfileID == id && (st.State == "connected" || st.State == "connecting") {
			vpnMgr.Stop()
		}
		if err := store.DeleteVPNProfile(id); err != nil {
			writeErr(w, http.StatusInternalServerError, err)
			return
		}
		auditLog.Record("vpn", "vpn.profile_delete", id, "", "ok")
		autoPush("chore(vpn): delete profile " + id)
		writeJSON(w, http.StatusOK, map[string]string{"deleted": id})
	})

	mux.HandleFunc("POST /api/vpn/start", func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			ProfileID    string   `json:"profile_id"`
			ProfileName  string   `json:"profile_name"`
			SessionID    string   `json:"session_id"`
			Subnets      []string `json:"subnets"`
			ExcludeIPs   []string `json:"exclude_ips"`
			DNS          *bool    `json:"dns"`
			Compression  *bool    `json:"compression"`
			ExtraArgs    string   `json:"extra_args"`
			SudoPassword string   `json:"sudo_password"`
		}
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}

		opts := ssh.VPNStartOptions{
			ProfileID:    strings.TrimSpace(req.ProfileID),
			ProfileName:  strings.TrimSpace(req.ProfileName),
			SessionID:    strings.TrimSpace(req.SessionID),
			Subnets:      req.Subnets,
			ExcludeIPs:   req.ExcludeIPs,
			DNS:          true,
			Compression:  true,
			ExtraArgs:    strings.TrimSpace(req.ExtraArgs),
			SudoPassword: req.SudoPassword,
		}

		if opts.ProfileID != "" {
			var found *model.VPNProfile
			for _, p := range store.GetVPNProfiles() {
				if p.ID == opts.ProfileID {
					cp := p
					found = &cp
					break
				}
			}
			if found == nil {
				writeErr(w, http.StatusNotFound, fmt.Errorf("VPN profile not found"))
				return
			}
			opts.ProfileName = found.Name
			opts.SessionID = found.SessionID
			opts.Subnets = found.Subnets
			opts.ExcludeIPs = found.ExcludeIPs
			opts.DNS = found.DNS
			opts.Compression = found.Compression
			opts.ExtraArgs = found.ExtraArgs
		}
		if req.DNS != nil {
			opts.DNS = *req.DNS
		}
		if req.Compression != nil {
			opts.Compression = *req.Compression
		}
		if opts.SessionID == "" {
			writeErr(w, http.StatusBadRequest, fmt.Errorf("session_id or profile_id is required"))
			return
		}

		hops, err := store.ResolveHops(opts.SessionID)
		if err != nil {
			status := http.StatusBadRequest
			if errors.Is(err, vault.ErrVaultLocked) {
				status = http.StatusLocked
			}
			writeErr(w, status, err)
			return
		}
		if opts.ProfileName == "" && len(hops) > 0 {
			opts.ProfileName = hops[len(hops)-1].Name
		}
		if err := vpnMgr.Start(opts, hops); err != nil {
			auditLog.Record("vpn", "vpn.start", opts.ProfileName, err.Error(), "error")
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		auditLog.Record("vpn", "vpn.start", opts.ProfileName, fmt.Sprintf("hops=%d subnets=%s", len(hops), strings.Join(opts.Subnets, ",")), "ok")
		writeJSON(w, http.StatusOK, vpnMgr.Status())
	})

	mux.HandleFunc("POST /api/vpn/stop", func(w http.ResponseWriter, r *http.Request) {
		st := vpnMgr.Status()
		vpnMgr.Stop()
		auditLog.Record("vpn", "vpn.stop", st.ActiveProfileName, "", "ok")
		writeJSON(w, http.StatusOK, vpnMgr.Status())
	})

	mux.HandleFunc("GET /api/tunnels", func(w http.ResponseWriter, r *http.Request) {
		rules := store.GetTunnels()
		type tunnelResponse struct {
			model.TunnelRule
			ssh.TunnelRuntime
		}
		out := make([]tunnelResponse, 0, len(rules))
		for _, rule := range rules {
			out = append(out, tunnelResponse{
				TunnelRule:    rule,
				TunnelRuntime: tunnelMgr.Status(rule.ID),
			})
		}
		writeJSON(w, http.StatusOK, out)
	})

	resolveTunnelRuleHops := func(rule model.TunnelRule, passive bool) ([]ssh.Hop, error) {
		if rule.SessionID == "__direct__" || (rule.SessionID == "" && strings.TrimSpace(rule.DirectHost) != "") {
			hop, err := store.ResolveDirectHop(rule.DirectHost, rule.DirectPort, rule.DirectUser, rule.DirectCredentialID)
			if err != nil {
				return nil, err
			}
			return []ssh.Hop{hop}, nil
		}
		if passive {
			return store.ResolveHopsPassive(rule.SessionID)
		}
		return store.ResolveHops(rule.SessionID)
	}

	mux.HandleFunc("GET /api/window/fullscreen", func(w http.ResponseWriter, r *http.Request) {
		if cfg.IsFullscreen == nil {
			writeJSON(w, http.StatusOK, map[string]any{"supported": false, "fullscreen": false})
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"supported": true, "fullscreen": cfg.IsFullscreen()})
	})

	mux.HandleFunc("POST /api/window/fullscreen", func(w http.ResponseWriter, r *http.Request) {
		if cfg.ToggleFullscreen == nil {
			writeJSON(w, http.StatusOK, map[string]any{"supported": false, "fullscreen": false})
			return
		}
		fsState := cfg.ToggleFullscreen()
		writeJSON(w, http.StatusOK, map[string]any{"supported": true, "fullscreen": fsState})
	})

	mux.HandleFunc("GET /api/window/info", func(w http.ResponseWriter, r *http.Request) {
		isMax := false
		if cfg.IsMaximized != nil {
			isMax = cfg.IsMaximized()
		}
		isFs := false
		if cfg.IsFullscreen != nil {
			isFs = cfg.IsFullscreen()
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"desktop":    cfg.WindowPlatform != "",
			"platform":   cfg.WindowPlatform,
			"frameless":  cfg.WindowFrameless,
			"maximized":  isMax,
			"fullscreen": isFs,
		})
	})

	mux.HandleFunc("POST /api/window/minimize", func(w http.ResponseWriter, r *http.Request) {
		if cfg.MinimizeWindow != nil {
			cfg.MinimizeWindow()
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true})
	})

	mux.HandleFunc("POST /api/window/maximize", func(w http.ResponseWriter, r *http.Request) {
		maximized := false
		if cfg.ToggleMaximize != nil {
			maximized = cfg.ToggleMaximize()
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "maximized": maximized})
	})

	mux.HandleFunc("POST /api/window/close", func(w http.ResponseWriter, r *http.Request) {
		if cfg.CloseWindow != nil {
			go func() {
				time.Sleep(25 * time.Millisecond)
				cfg.CloseWindow()
			}()
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true})
	})

	mux.HandleFunc("GET /api/window/position", func(w http.ResponseWriter, r *http.Request) {
		if cfg.GetWindowPos == nil {
			writeJSON(w, http.StatusOK, map[string]any{"supported": false, "x": 0, "y": 0})
			return
		}
		x, y := cfg.GetWindowPos()
		writeJSON(w, http.StatusOK, map[string]any{"supported": true, "x": x, "y": y})
	})

	mux.HandleFunc("POST /api/window/position", func(w http.ResponseWriter, r *http.Request) {
		if cfg.SetWindowPos == nil {
			writeJSON(w, http.StatusOK, map[string]any{"ok": false})
			return
		}
		var req struct {
			X int `json:"x"`
			Y int `json:"y"`
		}
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		cfg.SetWindowPos(req.X, req.Y)
		writeJSON(w, http.StatusOK, map[string]any{"ok": true})
	})

	mux.HandleFunc("POST /api/system/open-url", func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			URL string `json:"url"`
		}
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		target := strings.TrimSpace(req.URL)
		if !strings.HasPrefix(target, "https://") && !strings.HasPrefix(target, "http://") {
			writeErr(w, http.StatusBadRequest, fmt.Errorf("only http and https URLs are allowed"))
			return
		}
		var cmd *exec.Cmd
		switch runtime.GOOS {
		case "darwin":
			cmd = exec.Command("/usr/bin/open", target)
		case "windows":
			cmd = exec.Command("rundll32", "url.dll,FileProtocolHandler", target)
			hideWindow(cmd)
		default:
			cmd = exec.Command("xdg-open", target)
		}
		if err := cmd.Start(); err != nil {
			writeErr(w, http.StatusInternalServerError, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
	})

	mux.HandleFunc("POST /api/tunnels", func(w http.ResponseWriter, r *http.Request) {
		var rule model.TunnelRule
		if err := json.NewDecoder(r.Body).Decode(&rule); err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		hasTarget := rule.SessionID != "" || strings.TrimSpace(rule.DirectHost) != ""
		if strings.TrimSpace(rule.Name) == "" || !hasTarget || rule.LocalPort < 1 || rule.LocalPort > 65535 {
			writeErr(w, http.StatusBadRequest, fmt.Errorf("name, target host/session, and valid local_port are required"))
			return
		}
		if rule.SessionID == "" && strings.TrimSpace(rule.DirectHost) != "" {
			rule.SessionID = "__direct__"
		}
		if rule.Type != "local" && rule.Type != "remote" && rule.Type != "socks5" {
			writeErr(w, http.StatusBadRequest, fmt.Errorf("type must be 'local', 'remote', or 'socks5'"))
			return
		}
		if rule.Type == "local" && (strings.TrimSpace(rule.RemoteHost) == "" || rule.RemotePort < 1 || rule.RemotePort > 65535) {
			writeErr(w, http.StatusBadRequest, fmt.Errorf("remote_host and valid remote_port are required for local tunnels"))
			return
		}
		if rule.Type == "remote" && (rule.RemotePort < 1 || rule.RemotePort > 65535) {
			writeErr(w, http.StatusBadRequest, fmt.Errorf("valid remote_port is required for remote tunnels"))
			return
		}
		if rule.ID == "" {
			rule.ID = fmt.Sprintf("tun_%d", time.Now().UnixNano())
		}
		tunnelMgr.Stop(rule.ID)
		if err := store.UpsertTunnel(rule); err != nil {
			writeErr(w, http.StatusInternalServerError, err)
			return
		}
		autoPush("chore(tunnels): update " + rule.Name)
		writeJSON(w, http.StatusOK, rule)
	})

	mux.HandleFunc("DELETE /api/tunnels/{id}", func(w http.ResponseWriter, r *http.Request) {
		id := r.PathValue("id")
		tunnelMgr.Stop(id)
		if err := store.DeleteTunnel(id); err != nil {
			writeErr(w, http.StatusInternalServerError, err)
			return
		}
		autoPush("chore(tunnels): delete " + id)
		writeJSON(w, http.StatusOK, map[string]string{"deleted": id})
	})

	mux.HandleFunc("POST /api/tunnels/{id}/start", func(w http.ResponseWriter, r *http.Request) {
		id := r.PathValue("id")
		var targetRule *model.TunnelRule
		for _, rule := range store.GetTunnels() {
			if rule.ID == id {
				rCopy := rule
				targetRule = &rCopy
				break
			}
		}
		if targetRule == nil {
			writeErr(w, http.StatusNotFound, fmt.Errorf("tunnel rule not found"))
			return
		}
		ruleCopy := *targetRule
		if err := tunnelMgr.StartSupervised(ruleCopy, func() ([]ssh.Hop, error) {
			return resolveTunnelRuleHops(ruleCopy, false)
		}); err != nil {
			writeErr(w, http.StatusBadGateway, err)
			return
		}
		writeJSON(w, http.StatusOK, tunnelMgr.Status(id))
	})

	mux.HandleFunc("POST /api/tunnels/{id}/stop", func(w http.ResponseWriter, r *http.Request) {
		id := r.PathValue("id")
		tunnelMgr.Stop(id)
		writeJSON(w, http.StatusOK, tunnelMgr.Status(id))
	})

	// --- OpenSSH ~/.ssh/config Importer ---
	mux.HandleFunc("POST /api/import/ssh-config/preview", func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			Format              string `json:"format"`
			ConfigText          string `json:"config_text"`
			DefaultFolder       string `json:"default_folder"`
			DefaultUser         string `json:"default_user"`
			DefaultCredentialID string `json:"default_credential_id"`
		}
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		if strings.TrimSpace(req.ConfigText) == "" {
			writeErr(w, http.StatusBadRequest, fmt.Errorf("configuration content is empty"))
			return
		}
		preview := ssh.ParseImportConfig(req.Format, req.ConfigText, req.DefaultFolder, req.DefaultUser, req.DefaultCredentialID)
		writeJSON(w, http.StatusOK, preview)
	})

	mux.HandleFunc("POST /api/import/ssh-config/commit", func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			Sessions       []model.Session    `json:"sessions"`
			NewCredentials []model.Credential `json:"new_credentials"`
		}
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		for _, cred := range req.NewCredentials {
			if err := store.UpsertCredential(cred); err != nil {
				writeErr(w, http.StatusLocked, err)
				return
			}
		}
		if err := store.UpsertSessionsBulk(req.Sessions); err != nil {
			writeErr(w, http.StatusInternalServerError, err)
			return
		}
		autoPush(fmt.Sprintf("chore(import): import %d SSH sessions", len(req.Sessions)))
		writeJSON(w, http.StatusOK, map[string]int{"imported": len(req.Sessions)})
	})

	// --- Vault Credentials CRUD ---
	mux.HandleFunc("GET /api/credentials", func(w http.ResponseWriter, r *http.Request) {
		creds, err := store.ListCredentials()
		if err != nil {
			writeErr(w, http.StatusLocked, err)
			return
		}
		writeJSON(w, http.StatusOK, creds)
	})

	mux.HandleFunc("POST /api/credentials", func(w http.ResponseWriter, r *http.Request) {
		var cred model.Credential
		if err := json.NewDecoder(r.Body).Decode(&cred); err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		if cred.ID == "" {
			cred.ID = fmt.Sprintf("cred_%d", time.Now().UnixNano())
		}
		if err := store.UpsertCredential(cred); err != nil {
			if errors.Is(err, vault.ErrReadOnlyCredential) {
				writeErr(w, http.StatusForbidden, err)
				return
			}
			writeErr(w, http.StatusLocked, err)
			return
		}
		autoPush("chore(vault): update credential " + cred.Name)
		writeJSON(w, http.StatusOK, map[string]string{"id": cred.ID, "name": cred.Name, "type": cred.Type})
	})

	mux.HandleFunc("POST /api/credentials/generate", func(w http.ResponseWriter, r *http.Request) {
		if !store.IsUnlocked() {
			writeErr(w, http.StatusLocked, vault.ErrVaultLocked)
			return
		}
		var req struct {
			Name       string `json:"name"`
			Algorithm  string `json:"algorithm"`
			Passphrase string `json:"passphrase"`
			Comment    string `json:"comment"`
		}
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		cred, err := vault.GenerateSSHKeypair(req.Name, req.Algorithm, req.Passphrase, req.Comment)
		if err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		if err := store.UpsertCredential(cred); err != nil {
			writeErr(w, http.StatusLocked, err)
			return
		}
		autoPush("chore(vault): generate SSH keypair " + cred.Name)
		auditLog.Record("vault", "key.generate", cred.Name, cred.Fingerprint, "ok")
		writeJSON(w, http.StatusOK, map[string]string{
			"id":          cred.ID,
			"name":        cred.Name,
			"type":        cred.Type,
			"public_key":  cred.PublicKey,
			"fingerprint": cred.Fingerprint,
		})
	})

	mux.HandleFunc("DELETE /api/credentials/{id}", func(w http.ResponseWriter, r *http.Request) {
		id := r.PathValue("id")
		if err := store.DeleteCredential(id); err != nil {
			if errors.Is(err, vault.ErrReadOnlyCredential) {
				writeErr(w, http.StatusForbidden, err)
				return
			}
			writeErr(w, http.StatusLocked, err)
			return
		}
		autoPush("chore(vault): delete credential " + id)
		writeJSON(w, http.StatusOK, map[string]string{"deleted": id})
	})

	// --- Trusted SSH Host Keys ---
	mux.HandleFunc("GET /api/known-hosts", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusOK, knownHosts.List())
	})

	mux.HandleFunc("DELETE /api/known-hosts/{id}", func(w http.ResponseWriter, r *http.Request) {
		id := r.PathValue("id")
		if err := knownHosts.Delete(id); err != nil {
			writeErr(w, http.StatusNotFound, err)
			return
		}
		autoPush("chore(ssh): revoke host key " + id)
		writeJSON(w, http.StatusOK, map[string]string{"deleted": id})
	})

	// --- GitHub Cloud Sync ---

	// --- Interactive WebSocket SSH Terminal ---
	mux.HandleFunc("GET /api/ws/ssh/{id}", func(w http.ResponseWriter, r *http.Request) {
		sessID := r.PathValue("id")
		hops, err := store.ResolveHops(sessID)
		if err != nil {
			auditLog.Record("ssh", "session.connect_error", sessID, err.Error(), "error")
			ssh.ServeTerminalWSError(w, r, allowedOrigins, err)
			return
		}
		targetHop := hops[len(hops)-1]
		targetLabel := fmt.Sprintf("%s@%s:%d", targetHop.Username, targetHop.Host, targetHop.Port)
		var hopNames []string
		for _, h := range hops[:len(hops)-1] {
			if h.Name != "" {
				hopNames = append(hopNames, h.Name)
			} else {
				hopNames = append(hopNames, fmt.Sprintf("%s:%d", h.Host, h.Port))
			}
		}
		hopTrail := "direct"
		if len(hopNames) > 0 {
			hopTrail = strings.Join(hopNames, " -> ")
		}
		detail := fmt.Sprintf("hops=%d (%s), agent_forward=%v", len(hops), hopTrail, targetHop.AgentForward)
		auditLog.Record("ssh", "session.connect", targetLabel, detail, "ok")
		startedAt := time.Now()
		ssh.ServeTerminalWS(w, r, hops, knownHosts.Verify, allowedOrigins, termRegistry, store.Touch)
		auditLog.Record("ssh", "session.disconnect", targetLabel, fmt.Sprintf("duration=%s", time.Since(startedAt).Round(time.Second)), "ok")
	})

	// --- VNC / RDP Credential Secret ---
	mux.HandleFunc("GET /api/sessions/{id}/desktop-secret", func(w http.ResponseWriter, r *http.Request) {
		target, err := store.ResolveRemoteDesktopTarget(r.PathValue("id"))
		if err != nil {
			if err == vault.ErrVaultLocked {
				writeErr(w, http.StatusLocked, err)
			} else {
				writeErr(w, http.StatusBadRequest, err)
			}
			return
		}
		writeJSON(w, http.StatusOK, map[string]string{
			"password": target.Password,
		})
	})

	// --- Interactive Web VNC (noVNC <-> RFB/TCP or SSH Jump Chain) ---
	mux.HandleFunc("GET /api/ws/vnc/{id}", func(w http.ResponseWriter, r *http.Request) {
		target, err := store.ResolveRemoteDesktopTarget(r.PathValue("id"))
		if err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		targetLabel := fmt.Sprintf("%s:%d", target.Session.Host, target.Session.Port)
		auditLog.Record("vnc", "session.connect", targetLabel, fmt.Sprintf("jumps=%d", len(target.JumpHops)), "ok")
		startedAt := time.Now()
		ssh.ServeVNCWS(
			w,
			r,
			target.Session.Host,
			target.Session.Port,
			target.JumpHops,
			knownHosts.Verify,
			allowedOrigins,
			termRegistry,
			store.Touch,
		)
		auditLog.Record("vnc", "session.disconnect", targetLabel, fmt.Sprintf("duration=%s", time.Since(startedAt).Round(time.Second)), "ok")
	})

	// --- Interactive Web RDP (Guacamole <-> guacd or SSH Jump Chain) ---
	mux.HandleFunc("GET /api/ws/rdp/{id}", func(w http.ResponseWriter, r *http.Request) {
		target, err := store.ResolveRemoteDesktopTarget(r.PathValue("id"))
		if err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		width, _ := strconv.Atoi(r.URL.Query().Get("width"))
		height, _ := strconv.Atoi(r.URL.Query().Get("height"))
		dpi, _ := strconv.Atoi(r.URL.Query().Get("dpi"))

		targetLabel := fmt.Sprintf("%s@%s:%d", target.Session.Username, target.Session.Host, target.Session.Port)
		auditLog.Record("rdp", "session.connect", targetLabel, fmt.Sprintf("jumps=%d", len(target.JumpHops)), "ok")
		startedAt := time.Now()
		ssh.ServeRDPWS(
			w,
			r,
			ssh.RDPConnectParams{
				Host:       target.Session.Host,
				Port:       target.Session.Port,
				Username:   target.Session.Username,
				Password:   target.Password,
				Domain:     target.Session.Domain,
				IgnoreCert: target.Session.IgnoreCert,
				Width:      width,
				Height:     height,
				DPI:        dpi,
				JumpHops:   target.JumpHops,
			},
			knownHosts.Verify,
			allowedOrigins,
			termRegistry,
			store.Touch,
		)
		auditLog.Record("rdp", "session.disconnect", targetLabel, fmt.Sprintf("duration=%s", time.Since(startedAt).Round(time.Second)), "ok")
	})

	// --- Smart RDP Diagnostics, Local guacd Starter & Native Client Fallback ---
	mux.HandleFunc("GET /api/rdp/status", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusOK, ssh.GetRDPStatus())
	})

	mux.HandleFunc("POST /api/rdp/guacd/start", func(w http.ResponseWriter, r *http.Request) {
		status, err := ssh.StartLocalGuacd()
		if err != nil {
			auditLog.Record("rdp", "guacd.start", status.GuacdAddress, err.Error(), "error")
			writeJSON(w, http.StatusBadRequest, map[string]any{
				"error":  err.Error(),
				"status": status,
			})
			return
		}
		auditLog.Record("rdp", "guacd.start", status.GuacdAddress, "local guacd started", "ok")
		writeJSON(w, http.StatusOK, status)
	})

	mux.HandleFunc("POST /api/rdp/{id}/launch-native", func(w http.ResponseWriter, r *http.Request) {
		target, err := store.ResolveRemoteDesktopTarget(r.PathValue("id"))
		if err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		var req struct {
			Client string `json:"client"`
		}
		_ = json.NewDecoder(r.Body).Decode(&req)

		clientName, launchErr := ssh.LaunchNativeRDP(
			ssh.RDPConnectParams{
				Host:       target.Session.Host,
				Port:       target.Session.Port,
				Username:   target.Session.Username,
				Password:   target.Password,
				Domain:     target.Session.Domain,
				IgnoreCert: target.Session.IgnoreCert,
				JumpHops:   target.JumpHops,
			},
			target.Session.Name,
			req.Client,
		)
		targetLabel := fmt.Sprintf("%s@%s:%d", target.Session.Username, target.Session.Host, target.Session.Port)
		if launchErr != nil {
			auditLog.Record("rdp", "native.launch", targetLabel, launchErr.Error(), "error")
			writeErr(w, http.StatusBadRequest, launchErr)
			return
		}
		auditLog.Record("rdp", "native.launch", targetLabel, "client="+clientName, "ok")
		writeJSON(w, http.StatusOK, map[string]any{
			"ok":     true,
			"client": clientName,
		})
	})

	mux.HandleFunc("GET /api/rdp/{id}/file", func(w http.ResponseWriter, r *http.Request) {
		target, err := store.ResolveRemoteDesktopTarget(r.PathValue("id"))
		if err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		filename, content := ssh.BuildRDPFile(
			ssh.RDPConnectParams{
				Host:       target.Session.Host,
				Port:       target.Session.Port,
				Username:   target.Session.Username,
				Domain:     target.Session.Domain,
				IgnoreCert: target.Session.IgnoreCert,
			},
			target.Session.Name,
		)
		writeJSON(w, http.StatusOK, map[string]string{
			"filename": filename,
			"content":  content,
		})
	})

	// --- Interactive Localhost PTY Terminal ---
	mux.HandleFunc("GET /api/ws/local", func(w http.ResponseWriter, r *http.Request) {
		if ssh.IsContainerVMHost() {
			host, port, username := ssh.HostTargetConfig()
			targetLabel := fmt.Sprintf("%s@%s:%d", username, host, port)
			candidates, buildErr := store.BuildHostMachineHops("Localhost", host, port, username)
			auditLog.Record("host", "session.connect", targetLabel, "desktop-vm-host", "ok")
			startedAt := time.Now()
			ssh.ServeHostTerminalWS(w, r, candidates, buildErr, knownHosts.Verify, allowedOrigins, termRegistry, store.Touch)
			auditLog.Record("host", "session.disconnect", targetLabel, fmt.Sprintf("duration=%s", time.Since(startedAt).Round(time.Second)), "ok")
			return
		}
		shellPath := ssh.ResolveLocalShell()
		auditLog.Record("local", "session.connect", shellPath, "local-pty", "ok")
		startedAt := time.Now()
		ssh.ServeLocalTerminalWS(w, r, allowedOrigins, termRegistry, store.Touch)
		auditLog.Record("local", "session.disconnect", shellPath, fmt.Sprintf("duration=%s", time.Since(startedAt).Round(time.Second)), "ok")
	})

	// --- Direct Host Machine (Laptop) Terminal ---
	mux.HandleFunc("GET /api/ws/host", func(w http.ResponseWriter, r *http.Request) {
		host, port, username := ssh.HostTargetConfig()
		targetLabel := fmt.Sprintf("%s@%s:%d", username, host, port)
		candidates, buildErr := store.BuildHostMachineHops("Localhost", host, port, username)
		auditLog.Record("host", "session.connect", targetLabel, "host-machine", "ok")
		startedAt := time.Now()
		ssh.ServeHostTerminalWS(w, r, candidates, buildErr, knownHosts.Verify, allowedOrigins, termRegistry, store.Touch)
		auditLog.Record("host", "session.disconnect", targetLabel, fmt.Sprintf("duration=%s", time.Since(startedAt).Round(time.Second)), "ok")
	})

	// --- Host Health Telemetry ---
	mux.HandleFunc("GET /api/telemetry/{id}", func(w http.ResponseWriter, r *http.Request) {
		sessionID := r.PathValue("id")
		diskMount := strings.TrimSpace(r.URL.Query().Get("mount"))
		if sessionID == "__local__" || sessionID == "__host__" {
			if ssh.IsContainerVMHost() {
				host, port, username := ssh.HostTargetConfig()
				cands, _ := store.BuildHostMachineHops("Localhost", host, port, username)
				writeJSON(w, http.StatusOK, telemetryMgr.CollectHostWithFallback(cands, diskMount))
				return
			}
			writeJSON(w, http.StatusOK, telemetryMgr.CollectLocal(diskMount))
			return
		}
		if diskMount == "" {
			for _, s := range store.GetSessions().Sessions {
				if s.ID == sessionID && strings.TrimSpace(s.DiskMount) != "" {
					diskMount = strings.TrimSpace(s.DiskMount)
					break
				}
			}
		}
		hops, err := store.ResolveHopsPassive(sessionID)
		if err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		writeJSON(w, http.StatusOK, telemetryMgr.Collect(sessionID, hops, diskMount))
	})

	// --- Remote tmux Session Inspection & Management ---
	mux.HandleFunc("GET /api/tmux/{id}/sessions", func(w http.ResponseWriter, r *http.Request) {
		sessionID := r.PathValue("id")
		if sessionID == "__local__" {
			if ssh.IsContainerVMHost() {
				host, port, username := ssh.HostTargetConfig()
				cands, err := store.BuildHostMachineHops("Localhost", host, port, username)
				if err != nil || len(cands) == 0 {
					writeJSON(w, http.StatusOK, ssh.TmuxSessionsResult{Installed: true})
					return
				}
				writeJSON(w, http.StatusOK, ssh.ListTmuxSessions([]ssh.Hop{cands[0]}, knownHosts.Verify))
				return
			}
			writeJSON(w, http.StatusOK, ssh.ListLocalTmuxSessions())
			return
		}
		if sessionID == "__host__" {
			host, port, username := ssh.HostTargetConfig()
			cands, err := store.BuildHostMachineHops("Localhost", host, port, username)
			if err != nil || len(cands) == 0 {
				writeJSON(w, http.StatusOK, ssh.TmuxSessionsResult{Installed: true})
				return
			}
			writeJSON(w, http.StatusOK, ssh.ListTmuxSessions([]ssh.Hop{cands[0]}, knownHosts.Verify))
			return
		}
		if false {
			return
		}
		hops, err := store.ResolveHopsPassive(sessionID)
		if err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		writeJSON(w, http.StatusOK, ssh.ListTmuxSessions(hops, knownHosts.Verify))
	})

	mux.HandleFunc("POST /api/tmux/{id}/kill", func(w http.ResponseWriter, r *http.Request) {
		sessionID := r.PathValue("id")
		var req struct {
			Names      []string `json:"names"`
			KillServer bool     `json:"kill_server"`
		}
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		if sessionID == "__local__" {
			if err := ssh.KillLocalTmuxSessions(req.Names, req.KillServer); err != nil {
				writeErr(w, http.StatusBadRequest, err)
				return
			}
			writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
			return
		}
		hops, err := store.ResolveHopsPassive(sessionID)
		if err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		if err := ssh.KillTmuxSessions(hops, knownHosts.Verify, req.Names, req.KillServer); err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		targetHop := hops[len(hops)-1]
		targetLabel := fmt.Sprintf("%s@%s", targetHop.Username, targetHop.Host)
		if req.KillServer {
			auditLog.Record("tmux", "server.kill", targetLabel, "tmux kill-server", "ok")
		} else {
			auditLog.Record("tmux", "session.kill", targetLabel, strings.Join(req.Names, ", "), "ok")
		}
		writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
	})

	// --- Cloud Storage & Sync Configuration (Local / Git / S3 / Google Drive) ---

	// --- SFTP File Browser ---
	initExtraSFTPRoutes(mux, store, knownHosts, sftpMgr, auditLog)
	mux.HandleFunc("GET /api/sftp/{id}/list", func(w http.ResponseWriter, r *http.Request) {
		sessionID := r.PathValue("id")
		hops, err := resolveSFTPHops(sessionID)
		if err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		cwd, entries, err := sftpMgr.ListDir(sessionID, hops, r.URL.Query().Get("path"))
		if err != nil {
			writeErr(w, http.StatusBadGateway, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"cwd": cwd, "entries": entries})
	})

	mux.HandleFunc("GET /api/sftp/{id}/download", func(w http.ResponseWriter, r *http.Request) {
		sessionID := r.PathValue("id")
		remotePath := r.URL.Query().Get("path")
		hops, err := resolveSFTPHops(sessionID)
		if err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		reader, size, err := sftpMgr.OpenDownload(sessionID, hops, remotePath)
		if err != nil {
			writeErr(w, http.StatusBadGateway, err)
			return
		}
		defer reader.Close()

		w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="%s"`, path.Base(remotePath)))
		w.Header().Set("Content-Type", "application/octet-stream")
		w.Header().Set("Content-Length", fmt.Sprintf("%d", size))
		_, _ = io.Copy(w, reader)
	})

	mux.HandleFunc("POST /api/sftp/{id}/upload", func(w http.ResponseWriter, r *http.Request) {
		sessionID := r.PathValue("id")
		targetDir := r.URL.Query().Get("path")
		if targetDir == "" {
			targetDir = "/tmp"
		}
		hops, err := resolveSFTPHops(sessionID)
		if err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		if err := r.ParseMultipartForm(128 << 20); err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		file, header, err := r.FormFile("file")
		if err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		defer file.Close()

		remoteFile := path.Join(targetDir, header.Filename)
		if err := sftpMgr.Upload(sessionID, hops, remoteFile, file); err != nil {
			writeErr(w, http.StatusBadGateway, err)
			return
		}
		auditLog.Record("sftp", "file.upload", remoteFile, "session="+sessionID, "ok")
		writeJSON(w, http.StatusOK, map[string]string{"uploaded": remoteFile})
	})

	mux.HandleFunc("GET /api/sftp/{id}/read", func(w http.ResponseWriter, r *http.Request) {
		sessionID := r.PathValue("id")
		remotePath := r.URL.Query().Get("path")
		if remotePath == "" {
			writeErr(w, http.StatusBadRequest, fmt.Errorf("path is required"))
			return
		}
		hops, err := resolveSFTPHops(sessionID)
		if err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		content, octalMode, err := sftpMgr.ReadTextFile(sessionID, hops, remotePath)
		if err != nil {
			writeErr(w, http.StatusBadGateway, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]string{
			"path":    remotePath,
			"content": content,
			"mode":    octalMode,
		})
	})

	mux.HandleFunc("POST /api/sftp/{id}/write", func(w http.ResponseWriter, r *http.Request) {
		sessionID := r.PathValue("id")
		var req struct {
			Path    string `json:"path"`
			Content string `json:"content"`
		}
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		if strings.TrimSpace(req.Path) == "" {
			writeErr(w, http.StatusBadRequest, fmt.Errorf("path is required"))
			return
		}
		hops, err := resolveSFTPHops(sessionID)
		if err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		if err := sftpMgr.WriteTextFile(sessionID, hops, req.Path, req.Content); err != nil {
			writeErr(w, http.StatusBadGateway, err)
			return
		}
		auditLog.Record("sftp", "file.write", req.Path, "session="+sessionID, "ok")
		writeJSON(w, http.StatusOK, map[string]string{"saved": req.Path})
	})

	mux.HandleFunc("POST /api/sftp/{id}/mkdir", func(w http.ResponseWriter, r *http.Request) {
		sessionID := r.PathValue("id")
		var req struct {
			Path string `json:"path"`
		}
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		if strings.TrimSpace(req.Path) == "" {
			writeErr(w, http.StatusBadRequest, fmt.Errorf("path is required"))
			return
		}
		hops, err := resolveSFTPHops(sessionID)
		if err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		if err := sftpMgr.Mkdir(sessionID, hops, req.Path); err != nil {
			writeErr(w, http.StatusBadGateway, err)
			return
		}
		auditLog.Record("sftp", "dir.mkdir", req.Path, "session="+sessionID, "ok")
		writeJSON(w, http.StatusOK, map[string]string{"created": req.Path})
	})

	mux.HandleFunc("POST /api/sftp/{id}/rename", func(w http.ResponseWriter, r *http.Request) {
		sessionID := r.PathValue("id")
		var req struct {
			OldPath string `json:"old_path"`
			NewPath string `json:"new_path"`
		}
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		if strings.TrimSpace(req.OldPath) == "" || strings.TrimSpace(req.NewPath) == "" {
			writeErr(w, http.StatusBadRequest, fmt.Errorf("old_path and new_path are required"))
			return
		}
		hops, err := resolveSFTPHops(sessionID)
		if err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		if err := sftpMgr.Rename(sessionID, hops, req.OldPath, req.NewPath); err != nil {
			writeErr(w, http.StatusBadGateway, err)
			return
		}
		auditLog.Record("sftp", "entry.rename", req.OldPath+" -> "+req.NewPath, "session="+sessionID, "ok")
		writeJSON(w, http.StatusOK, map[string]string{"renamed": req.NewPath})
	})

	mux.HandleFunc("POST /api/sftp/{id}/chmod", func(w http.ResponseWriter, r *http.Request) {
		sessionID := r.PathValue("id")
		var req struct {
			Path string `json:"path"`
			Mode string `json:"mode"`
		}
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		parsedMode, err := strconv.ParseUint(strings.TrimSpace(req.Mode), 8, 32)
		if err != nil || parsedMode > 07777 {
			writeErr(w, http.StatusBadRequest, fmt.Errorf("invalid octal permissions mode %q", req.Mode))
			return
		}
		hops, err := resolveSFTPHops(sessionID)
		if err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		if err := sftpMgr.Chmod(sessionID, hops, req.Path, uint32(parsedMode)); err != nil {
			writeErr(w, http.StatusBadGateway, err)
			return
		}
		auditLog.Record("sftp", "entry.chmod", req.Path, fmt.Sprintf("mode=%04o session=%s", parsedMode, sessionID), "ok")
		writeJSON(w, http.StatusOK, map[string]string{"path": req.Path, "mode": fmt.Sprintf("%04o", parsedMode)})
	})

	mux.HandleFunc("POST /api/sftp/{id}/save-local", func(w http.ResponseWriter, r *http.Request) {
		sessionID := r.PathValue("id")
		var req struct {
			Path string `json:"path"`
		}
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		if strings.TrimSpace(req.Path) == "" {
			writeErr(w, http.StatusBadRequest, fmt.Errorf("path is required"))
			return
		}
		hops, err := resolveSFTPHops(sessionID)
		if err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		homeDir, err := os.UserHomeDir()
		if err != nil || strings.TrimSpace(homeDir) == "" {
			homeDir = os.TempDir()
		}
		downloadsDir := filepath.Join(homeDir, "Downloads")
		_ = os.MkdirAll(downloadsDir, 0755)

		dstPath, err := sftpMgr.TransferEntry(sessionID, hops, req.Path, "__host__", nil, downloadsDir)
		if err != nil {
			writeErr(w, http.StatusBadGateway, err)
			return
		}
		auditLog.Record("sftp", "file.download_local", req.Path+" -> "+dstPath, "session="+sessionID, "ok")
		writeJSON(w, http.StatusOK, map[string]string{"saved_path": dstPath})
	})

	mux.HandleFunc("DELETE /api/sftp/{id}/entry", func(w http.ResponseWriter, r *http.Request) {
		sessionID := r.PathValue("id")
		remotePath := r.URL.Query().Get("path")
		if remotePath == "" {
			writeErr(w, http.StatusBadRequest, fmt.Errorf("path is required"))
			return
		}
		hops, err := resolveSFTPHops(sessionID)
		if err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		if err := sftpMgr.Delete(sessionID, hops, remotePath); err != nil {
			writeErr(w, http.StatusBadGateway, err)
			return
		}
		auditLog.Record("sftp", "entry.delete", remotePath, "session="+sessionID, "ok")
		writeJSON(w, http.StatusOK, map[string]string{"deleted": remotePath})
	})

	// --- Activity & Connection Audit Log ---

	const currentAppVersion = "0.9.15"
	initPreferenceRoutes(mux, prefsStore)
	initRecordingRoutes(mux, recStore, prefsStore)
	initUpdateRoutes(mux, currentAppVersion)
	initWeatherRoutes(mux)
	initNetworkInfoRoutes(mux)

	mux.HandleFunc("GET /api/audit", func(w http.ResponseWriter, r *http.Request) {
		category := r.URL.Query().Get("category")
		q := r.URL.Query().Get("q")
		writeJSON(w, http.StatusOK, map[string]any{
			"events": auditLog.List(category, q, 300),
		})
	})

	mux.HandleFunc("DELETE /api/audit", func(w http.ResponseWriter, r *http.Request) {
		auditLog.Clear()
		writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
	})

	fileServer := http.FileServer(http.FS(uiFS))

	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		cleanPath := strings.TrimPrefix(path.Clean(r.URL.Path), "/")
		if cleanPath == "" {
			cleanPath = "index.html"
		}
		if _, err := fs.Stat(uiFS, cleanPath); err != nil {
			r.URL.Path = "/"
		}
		fileServer.ServeHTTP(w, r)
	})

	ln, err := net.Listen("tcp", *listenAddr)
	if err != nil {
		closeAllSessions()
		return nil, fmt.Errorf("listen %s: %w", *listenAddr, err)
	}

	handler := authMgr.Middleware(mux)
	srv := &http.Server{
		Addr:              ln.Addr().String(),
		Handler:           handler,
		ReadHeaderTimeout: 10 * time.Second,
	}

	go func() {
		log.Printf("NedShell listening on %s (data-dir=%s)", ln.Addr().String(), *dataDir)
		if err := srv.Serve(ln); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Printf("http server error: %v", err)
		}
	}()

	return &Instance{
		Addr:    ln.Addr().String(),
		Handler: handler,
		Shutdown: func(ctx context.Context) error {
			closeAllSessions()
			return srv.Shutdown(ctx)
		},
	}, nil
}

func readSystemClipboard() (string, error) {
	var candidates [][]string
	switch runtime.GOOS {
	case "darwin":
		candidates = [][]string{{"pbpaste"}}
	case "windows":
		candidates = [][]string{{"powershell.exe", "-NoProfile", "-Command", "Get-Clipboard -Raw"}}
	default:
		candidates = [][]string{
			{"wl-paste", "--no-newline"},
			{"xclip", "-o", "-selection", "clipboard"},
			{"xsel", "--clipboard", "--output"},
			{"python3", "-c", "import tkinter as tk; r = tk.Tk(); r.withdraw(); print(r.clipboard_get(), end='')"},
		}
	}
	var lastErr error
	for _, args := range candidates {
		path, err := exec.LookPath(args[0])
		if err != nil {
			lastErr = err
			continue
		}
		cmd := exec.Command(path, args[1:]...)
		hideWindow(cmd)
		out, err := cmd.Output()
		if err == nil {
			return string(out), nil
		}
		lastErr = err
	}
	if lastErr != nil {
		return "", lastErr
	}
	return "", fmt.Errorf("no clipboard utility available")
}

func writeSystemClipboard(text string) error {
	var candidates [][]string
	switch runtime.GOOS {
	case "darwin":
		candidates = [][]string{{"pbcopy"}}
	case "windows":
		candidates = [][]string{{"clip.exe"}}
	default:
		candidates = [][]string{
			{"wl-copy"},
			{"xclip", "-i", "-selection", "clipboard"},
			{"xsel", "--clipboard", "--input"},
		}
	}
	var lastErr error
	for _, args := range candidates {
		path, err := exec.LookPath(args[0])
		if err != nil {
			lastErr = err
			continue
		}
		cmd := exec.Command(path, args[1:]...)
		hideWindow(cmd)
		cmd.Stdin = bytes.NewBufferString(text)
		if err := cmd.Run(); err == nil {
			return nil
		} else {
			lastErr = err
		}
	}
	if lastErr != nil {
		return lastErr
	}
	return fmt.Errorf("no clipboard utility available")
}

type clipboardHistoryItem struct {
	ID        string `json:"id"`
	Text      string `json:"text"`
	CreatedAt string `json:"created_at"`
}

var (
	clipMu          sync.Mutex
	clipItems       []clipboardHistoryItem
	clipLoaded      bool
	clipWatcherOnce sync.Once
)

func clipboardHistoryFilePath() string {
	home, err := os.UserHomeDir()
	if err != nil || home == "" {
		return ""
	}
	dir := filepath.Join(home, ".nedshell")
	_ = os.MkdirAll(dir, 0o700)
	return filepath.Join(dir, "clipboard_history.json")
}

func loadClipboardHistoryLocked() {
	if clipLoaded {
		return
	}
	clipLoaded = true
	p := clipboardHistoryFilePath()
	if p == "" {
		return
	}
	raw, err := os.ReadFile(p)
	if err != nil {
		return
	}
	_ = json.Unmarshal(raw, &clipItems)
}

func saveClipboardHistoryLocked() {
	p := clipboardHistoryFilePath()
	if p == "" {
		return
	}
	raw, err := json.MarshalIndent(clipItems, "", "  ")
	if err == nil {
		_ = os.WriteFile(p, raw, 0o600)
	}
}

func recordClipboardEntry(text string) {
	if strings.TrimSpace(text) == "" || len(text) > 65536 {
		return
	}
	clipMu.Lock()
	defer clipMu.Unlock()
	loadClipboardHistoryLocked()
	if len(clipItems) > 0 && clipItems[0].Text == text {
		return
	}
	filtered := make([]clipboardHistoryItem, 0, len(clipItems)+1)
	for _, item := range clipItems {
		if item.Text != text {
			filtered = append(filtered, item)
		}
	}
	entry := clipboardHistoryItem{
		ID:        strconv.FormatInt(time.Now().UnixNano(), 36),
		Text:      text,
		CreatedAt: time.Now().UTC().Format(time.RFC3339),
	}
	clipItems = append([]clipboardHistoryItem{entry}, filtered...)
	if len(clipItems) > 50 {
		clipItems = clipItems[:50]
	}
	saveClipboardHistoryLocked()
}

func getClipboardHistory() []clipboardHistoryItem {
	clipMu.Lock()
	defer clipMu.Unlock()
	loadClipboardHistoryLocked()
	out := make([]clipboardHistoryItem, len(clipItems))
	copy(out, clipItems)
	return out
}

func deleteClipboardHistory(id string) {
	clipMu.Lock()
	defer clipMu.Unlock()
	loadClipboardHistoryLocked()
	if id == "" {
		clipItems = nil
	} else {
		next := make([]clipboardHistoryItem, 0, len(clipItems))
		for _, item := range clipItems {
			if item.ID != id {
				next = append(next, item)
			}
		}
		clipItems = next
	}
	saveClipboardHistoryLocked()
}

func ensureClipboardWatcher() {
	clipWatcherOnce.Do(func() {
		if runtime.GOOS == "linux" && os.Getenv("NEDSHELL_WATCH_CLIPBOARD") != "1" {
			return
		}
		if text, err := readSystemClipboard(); err == nil && text != "" {
			recordClipboardEntry(text)
		}
		go func() {
			ticker := time.NewTicker(1200 * time.Millisecond)
			defer ticker.Stop()
			for range ticker.C {
				if text, err := readSystemClipboard(); err == nil && text != "" {
					recordClipboardEntry(text)
				}
			}
		}()
	})
}
