package ssh

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"strconv"
	"strings"

	"github.com/coder/websocket"
	"github.com/creack/pty"
)

// IsLocalPTYEnabled returns true unless ENABLE_LOCAL_PTY is explicitly set to false/0.
func IsLocalPTYEnabled() bool {
	v := strings.TrimSpace(strings.ToLower(os.Getenv("ENABLE_LOCAL_PTY")))
	return v != "false" && v != "0" && v != "no"
}

// ResolveLocalShell picks the best interactive shell available on the local machine.
func ResolveLocalShell() string {
	candidates := []string{
		strings.TrimSpace(os.Getenv("SHELL")),
		"/bin/zsh",
		"/bin/bash",
		"/bin/sh",
	}
	for _, c := range candidates {
		if c == "" {
			continue
		}
		if info, err := os.Stat(c); err == nil && !info.IsDir() {
			return c
		}
	}
	return "/bin/sh"
}

// ServeLocalTerminalWS spawns a local interactive PTY shell bridged over WebSocket.
func ServeLocalTerminalWS(
	w http.ResponseWriter,
	r *http.Request,
	allowedOrigins []string,
	registry *TerminalRegistry,
	onActivity func(),
) {
	wsConn, err := websocket.Accept(w, r, &websocket.AcceptOptions{
		OriginPatterns: buildOriginPatterns(r, allowedOrigins),
	})
	if err != nil {
		return
	}
	defer wsConn.CloseNow()

	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()

	if !IsLocalPTYEnabled() {
		_ = wsConn.Write(ctx, websocket.MessageBinary, []byte("\r\n\x1b[31mLocal terminal is disabled (ENABLE_LOCAL_PTY=false).\x1b[0m\r\n"))
		return
	}

	if registry != nil {
		regID := registry.register(cancel)
		defer registry.unregister(regID)
	}

	shellPath := ResolveLocalShell()
	cmd := exec.Command(shellPath)
	cmd.Env = append(os.Environ(),
		"TERM=xterm-256color",
		"COLORTERM=truecolor",
		"SHELL="+shellPath,
	)
	if home, err := os.UserHomeDir(); err == nil && home != "" {
		cmd.Dir = home
	}

	ptmx, err := pty.StartWithSize(cmd, &pty.Winsize{Rows: 24, Cols: 80})
	if err != nil {
		_ = wsConn.Write(ctx, websocket.MessageBinary, []byte("\r\n\x1b[31mFailed to start local PTY: "+err.Error()+"\x1b[0m\r\n"))
		return
	}

	cleanup := func() {
		_ = ptmx.Close()
		if cmd.Process != nil {
			_ = cmd.Process.Kill()
		}
	}
	defer cleanup()

	go func() {
		<-ctx.Done()
		cleanup()
	}()

	// Stream PTY output to browser WebSocket
	go func() {
		buf := make([]byte, 32*1024)
		for {
			n, readErr := ptmx.Read(buf)
			if n > 0 {
				if writeErr := wsConn.Write(ctx, websocket.MessageBinary, buf[:n]); writeErr != nil {
					cancel()
					return
				}
			}
			if readErr != nil {
				cancel()
				return
			}
		}
	}()

	// Read browser keystrokes & resize events
	go func() {
		defer cancel()
		for {
			msgType, data, readErr := wsConn.Read(ctx)
			if readErr != nil {
				return
			}
			if onActivity != nil {
				onActivity()
			}
			switch msgType {
			case websocket.MessageBinary:
				if _, err := io.Copy(ptmx, bytes.NewReader(data)); err != nil {
					return
				}
			case websocket.MessageText:
				var ctrl controlMsg
				if json.Unmarshal(data, &ctrl) == nil && ctrl.Type == "resize" && ctrl.Cols > 0 && ctrl.Rows > 0 {
					_ = pty.Setsize(ptmx, &pty.Winsize{
						Rows: uint16(ctrl.Rows),
						Cols: uint16(ctrl.Cols),
					})
				}
			}
		}
	}()

	_ = cmd.Wait()
	_ = wsConn.Close(websocket.StatusNormalClosure, "local shell exited")
}

// ListLocalTmuxSessions inspects local tmux sessions when using the tmux bar on a Localhost tab.
func ListLocalTmuxSessions() TmuxSessionsResult {
	if _, err := exec.LookPath("tmux"); err != nil {
		return TmuxSessionsResult{
			Installed: false,
			Sessions:  []TmuxSession{},
			Error:     "tmux is not installed locally",
		}
	}
	out, _ := exec.Command("tmux", "list-sessions", "-F", "#{session_name}|#{session_windows}|#{session_attached}|#{session_created}").CombinedOutput()
	trimmed := strings.TrimSpace(string(out))
	if trimmed == "" ||
		strings.Contains(trimmed, "no server running") ||
		strings.Contains(trimmed, "error connecting to") ||
		strings.Contains(trimmed, "No such file or directory") {
		return TmuxSessionsResult{Installed: true, Sessions: []TmuxSession{}}
	}

	var sessions []TmuxSession
	for _, line := range strings.Split(trimmed, "\n") {
		parts := strings.Split(strings.TrimSpace(line), "|")
		if len(parts) < 4 {
			continue
		}
		wins, _ := strconv.Atoi(parts[1])
		attached := parts[2] != "" && parts[2] != "0"
		created, _ := strconv.ParseInt(parts[3], 10, 64)
		sessions = append(sessions, TmuxSession{
			Name:        parts[0],
			Windows:     wins,
			Attached:    attached,
			CreatedUnix: created,
		})
	}
	if sessions == nil {
		sessions = []TmuxSession{}
	}
	return TmuxSessionsResult{Installed: true, Sessions: sessions}
}

// KillLocalTmuxSessions terminates selected local tmux sessions or the local tmux server.
func KillLocalTmuxSessions(names []string, killServer bool) error {
	if killServer {
		out, err := exec.Command("tmux", "kill-server").CombinedOutput()
		if err != nil && !strings.Contains(string(out), "no server running") {
			return fmt.Errorf("tmux kill-server: %s (%w)", strings.TrimSpace(string(out)), err)
		}
		return nil
	}
	for _, name := range names {
		clean := strings.TrimSpace(name)
		if clean == "" {
			continue
		}
		out, err := exec.Command("tmux", "kill-session", "-t", clean).CombinedOutput()
		if err != nil && !strings.Contains(string(out), "no server running") && !strings.Contains(string(out), "can't find session") {
			return fmt.Errorf("kill tmux session %s: %s (%w)", clean, strings.TrimSpace(string(out)), err)
		}
	}
	return nil
}
