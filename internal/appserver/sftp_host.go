package appserver

import (
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"

	"github.com/arashforoughi/NedShell/internal/audit"
	"github.com/arashforoughi/NedShell/internal/ssh"
	"github.com/arashforoughi/NedShell/internal/vault"
)

var resolveSFTPHops func(sessionID string) ([]ssh.Hop, error)

func initExtraSFTPRoutes(mux *http.ServeMux, store *vault.Store, kh *ssh.KnownHostsStore, mgr *ssh.SFTPManager, al *audit.Logger) {
	_ = kh
	resolveSFTPHops = func(sessionID string) ([]ssh.Hop, error) {
		if sessionID == "__local__" || sessionID == "__host__" {
			return nil, nil
		}
		return store.ResolveHops(sessionID)
	}
	mux.HandleFunc("POST /api/sftp/transfer", func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			SrcSessionID string `json:"src_session_id"`
			SrcPath      string `json:"src_path"`
			DstSessionID string `json:"dst_session_id"`
			DstDir       string `json:"dst_dir"`
		}
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		sh, err := resolveSFTPHops(req.SrcSessionID)
		if err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		dh, err := resolveSFTPHops(req.DstSessionID)
		if err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		dst, err := mgr.TransferEntry(req.SrcSessionID, sh, req.SrcPath, req.DstSessionID, dh, req.DstDir)
		if err != nil {
			writeErr(w, http.StatusBadGateway, err)
			return
		}
		al.Record("sftp", "file.transfer", req.SrcPath+" -> "+dst, req.SrcSessionID+" -> "+req.DstSessionID, "ok")
		writeJSON(w, http.StatusOK, map[string]string{"transferred": dst})
	})

	mux.HandleFunc("POST /api/sftp/transfer-stream", func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			SrcSessionID string `json:"src_session_id"`
			SrcPath      string `json:"src_path"`
			DstSessionID string `json:"dst_session_id"`
			DstDir       string `json:"dst_dir"`
		}
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		sh, err := resolveSFTPHops(req.SrcSessionID)
		if err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		dh, err := resolveSFTPHops(req.DstSessionID)
		if err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}

		w.Header().Set("Content-Type", "application/x-ndjson")
		w.Header().Set("Cache-Control", "no-cache")
		w.Header().Set("X-Accel-Buffering", "no")
		w.WriteHeader(http.StatusOK)

		rc := http.NewResponseController(w)
		var mu sync.Mutex
		var lastSent, lastTotal int64
		writeEvent := func(payload map[string]any) {
			mu.Lock()
			defer mu.Unlock()
			b, err := json.Marshal(payload)
			if err != nil {
				return
			}
			_, _ = w.Write(append(b, '\n'))
			_ = rc.Flush()
		}

		dst, err := mgr.TransferEntryWithProgress(
			r.Context(),
			req.SrcSessionID,
			sh,
			req.SrcPath,
			req.DstSessionID,
			dh,
			req.DstDir,
			func(p ssh.TransferProgress) {
				lastSent = p.Sent
				lastTotal = p.Total
				writeEvent(map[string]any{
					"type":        "progress",
					"file_name":   p.FileName,
					"sent":        p.Sent,
					"total":       p.Total,
					"percent":     p.Percent,
					"files_done":  p.FilesDone,
					"files_total": p.FilesTotal,
				})
			},
		)
		if err != nil {
			writeEvent(map[string]any{
				"type":  "error",
				"error": err.Error(),
			})
			return
		}
		al.Record("sftp", "file.transfer", req.SrcPath+" -> "+dst, req.SrcSessionID+" -> "+req.DstSessionID, "ok")
		writeEvent(map[string]any{
			"type":        "done",
			"transferred": dst,
			"sent":        lastSent,
			"total":       lastTotal,
			"percent":     100,
		})
	})

	mux.HandleFunc("POST /api/sftp/{id}/save-local-stream", func(w http.ResponseWriter, r *http.Request) {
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
		sh, err := resolveSFTPHops(sessionID)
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

		w.Header().Set("Content-Type", "application/x-ndjson")
		w.Header().Set("Cache-Control", "no-cache")
		w.Header().Set("X-Accel-Buffering", "no")
		w.WriteHeader(http.StatusOK)

		rc := http.NewResponseController(w)
		var mu sync.Mutex
		var lastSent, lastTotal int64
		writeEvent := func(payload map[string]any) {
			mu.Lock()
			defer mu.Unlock()
			b, err := json.Marshal(payload)
			if err != nil {
				return
			}
			_, _ = w.Write(append(b, '\n'))
			_ = rc.Flush()
		}

		dst, err := mgr.TransferEntryWithProgress(
			r.Context(),
			sessionID,
			sh,
			req.Path,
			"__host__",
			nil,
			downloadsDir,
			func(p ssh.TransferProgress) {
				lastSent = p.Sent
				lastTotal = p.Total
				writeEvent(map[string]any{
					"type":        "progress",
					"file_name":   p.FileName,
					"sent":        p.Sent,
					"total":       p.Total,
					"percent":     p.Percent,
					"files_done":  p.FilesDone,
					"files_total": p.FilesTotal,
				})
			},
		)
		if err != nil {
			writeEvent(map[string]any{
				"type":  "error",
				"error": err.Error(),
			})
			return
		}
		al.Record("sftp", "file.download_local", req.Path+" -> "+dst, "session="+sessionID, "ok")
		writeEvent(map[string]any{
			"type":       "done",
			"saved_path": dst,
			"sent":       lastSent,
			"total":      lastTotal,
			"percent":    100,
		})
	})

	mux.HandleFunc("GET /api/sftp/{id}/du", func(w http.ResponseWriter, r *http.Request) {
		id := r.PathValue("id")
		tp := r.URL.Query().Get("path")
		h, err := resolveSFTPHops(id)
		if err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		sz, err := mgr.CalcDirSize(id, h, tp)
		if err != nil {
			writeErr(w, http.StatusBadGateway, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"path": tp, "size": sz})
	})
}
