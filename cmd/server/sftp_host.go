package main

import (
	"encoding/json"
	"net/http"

	"github.com/arashforoughi/NedShell/internal/audit"
	"github.com/arashforoughi/NedShell/internal/ssh"
	"github.com/arashforoughi/NedShell/internal/vault"
)

var resolveSFTPHops func(sessionID string) ([]ssh.Hop, error)

func initExtraSFTPRoutes(mux *http.ServeMux, store *vault.Store, kh *ssh.KnownHostsStore, mgr *ssh.SFTPManager, al *audit.Logger) {
	resolveSFTPHops = func(sessionID string) ([]ssh.Hop, error) {
		if sessionID == "__host__" {
			host, port, user := ssh.HostTargetConfig()
			cands, err := store.BuildHostMachineHops("Localhost", host, port, user)
			if err != nil {
				return nil, err
			}
			for _, h := range cands {
				if _, cl, e := ssh.DialChain([]ssh.Hop{h}, kh.Verify); e == nil {
					cl()
					return []ssh.Hop{h}, nil
				}
			}
			return []ssh.Hop{cands[0]}, nil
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
