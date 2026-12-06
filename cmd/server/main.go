package main

import (
	"context"
	"embed"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"io/fs"
	"log"
	"net/http"
	"os"
	"os/signal"
	"path"
	"strings"
	"syscall"
	"time"

	"github.com/arashforoughi/NedShell/internal/model"
	"github.com/arashforoughi/NedShell/internal/ssh"
	gitSync "github.com/arashforoughi/NedShell/internal/sync"
	"github.com/arashforoughi/NedShell/internal/vault"
)

//go:embed all:dist
var embeddedUI embed.FS

func writeJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(payload)
}

func writeErr(w http.ResponseWriter, status int, err error) {
	writeJSON(w, status, map[string]string{"error": err.Error()})
}

func main() {
	dataDir := flag.String("data-dir", "./data", "Directory for sessions.json, vault.enc, known_hosts.json, and Git repo")
	listenAddr := flag.String("listen", ":8080", "HTTP listen address")
	flag.Parse()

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

	sftpMgr := ssh.NewSFTPManager(knownHosts.Verify)
	mux := http.NewServeMux()

	mux.HandleFunc("GET /api/status", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusOK, map[string]any{
			"initialized":  store.IsInitialized(),
			"unlocked":     store.IsUnlocked(),
			"sync_enabled": syncer != nil,
		})
	})

	mux.HandleFunc("POST /api/vault/unlock", func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			MasterPassword string `json:"master_password"`
		}
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		wasInit := store.IsInitialized()
		if err := store.Unlock(req.MasterPassword); err != nil {
			writeErr(w, http.StatusUnauthorized, err)
			return
		}
		if !wasInit {
			autoPush("chore: initialize encrypted vault")
		}
		writeJSON(w, http.StatusOK, map[string]bool{"unlocked": true})
	})

	mux.HandleFunc("POST /api/vault/lock", func(w http.ResponseWriter, r *http.Request) {
		store.Lock()
		writeJSON(w, http.StatusOK, map[string]bool{"unlocked": false})
	})

	mux.HandleFunc("GET /api/sessions", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusOK, store.GetSessions())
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
		autoPush("chore(sessions): update " + sess.Name)
		writeJSON(w, http.StatusOK, sess)
	})

	mux.HandleFunc("DELETE /api/sessions/{id}", func(w http.ResponseWriter, r *http.Request) {
		id := r.PathValue("id")
		if err := store.DeleteSession(id); err != nil {
			writeErr(w, http.StatusInternalServerError, err)
			return
		}
		autoPush("chore(sessions): delete " + id)
		writeJSON(w, http.StatusOK, map[string]string{"deleted": id})
	})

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
			writeErr(w, http.StatusLocked, err)
			return
		}
		autoPush("chore(vault): update credential " + cred.Name)
		writeJSON(w, http.StatusOK, map[string]string{"id": cred.ID, "name": cred.Name, "type": cred.Type})
	})

	mux.HandleFunc("DELETE /api/credentials/{id}", func(w http.ResponseWriter, r *http.Request) {
		id := r.PathValue("id")
		if err := store.DeleteCredential(id); err != nil {
			writeErr(w, http.StatusLocked, err)
			return
		}
		autoPush("chore(vault): delete credential " + id)
		writeJSON(w, http.StatusOK, map[string]string{"deleted": id})
	})

	// --- Trusted SSH Host Keys (TOFU / known_hosts) ---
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

	mux.HandleFunc("POST /api/sync/pull", func(w http.ResponseWriter, r *http.Request) {
		if syncer == nil {
			writeErr(w, http.StatusBadRequest, fmt.Errorf("GITHUB_SYNC_REPO not configured"))
			return
		}
		if err := syncer.Pull(); err != nil {
			writeErr(w, http.StatusBadGateway, err)
			return
		}
		_ = store.ReloadSessions()
		_ = knownHosts.Reload()
		store.Lock()
		writeJSON(w, http.StatusOK, map[string]string{"status": "pulled"})
	})

	mux.HandleFunc("POST /api/sync/push", func(w http.ResponseWriter, r *http.Request) {
		if syncer == nil {
			writeErr(w, http.StatusBadRequest, fmt.Errorf("GITHUB_SYNC_REPO not configured"))
			return
		}
		if err := syncer.Push("chore: manual sync from NedShell UI"); err != nil {
			writeErr(w, http.StatusBadGateway, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]string{"status": "pushed"})
	})

	mux.HandleFunc("GET /api/ws/ssh/{id}", func(w http.ResponseWriter, r *http.Request) {
		hops, err := store.ResolveHops(r.PathValue("id"))
		if err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		ssh.ServeTerminalWS(w, r, hops, knownHosts.Verify)
	})

	mux.HandleFunc("GET /api/sftp/{id}/list", func(w http.ResponseWriter, r *http.Request) {
		sessionID := r.PathValue("id")
		hops, err := store.ResolveHops(sessionID)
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
		hops, err := store.ResolveHops(sessionID)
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
		hops, err := store.ResolveHops(sessionID)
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
		writeJSON(w, http.StatusOK, map[string]string{"uploaded": remoteFile})
	})

	distFS, err := fs.Sub(embeddedUI, "dist")
	if err != nil {
		log.Fatalf("embed dist: %v", err)
	}
	fileServer := http.FileServer(http.FS(distFS))

	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		cleanPath := strings.TrimPrefix(path.Clean(r.URL.Path), "/")
		if cleanPath == "" {
			cleanPath = "index.html"
		}
		if _, err := fs.Stat(distFS, cleanPath); err != nil {
			r.URL.Path = "/"
		}
		fileServer.ServeHTTP(w, r)
	})

	srv := &http.Server{
		Addr:              *listenAddr,
		Handler:           mux,
		ReadHeaderTimeout: 10 * time.Second,
	}

	go func() {
		log.Printf("NedShell listening on %s (data-dir=%s)", *listenAddr, *dataDir)
		if err := srv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			log.Fatalf("listen: %v", err)
		}
	}()

	stop := make(chan os.Signal, 1)
	signal.Notify(stop, syscall.SIGINT, syscall.SIGTERM)
	<-stop

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	_ = srv.Shutdown(ctx)
}
