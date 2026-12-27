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
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"sync"

	"github.com/coder/websocket"
)

type localPTYSession interface {
	io.ReadWriteCloser
	Resize(cols, rows int) error
	Wait() error
}

var (
	hostNsOnce sync.Once
	hostNsOK   bool
)

// canEnterHostNamespace checks if NedShell is running in a container with host PID/namespace access.
func canEnterHostNamespace() bool {
	hostNsOnce.Do(func() {
		if runtime.GOOS == "windows" || !IsRunningInContainer() {
			return
		}
		if _, err := exec.LookPath("nsenter"); err != nil {
			return
		}
		if err := exec.Command("nsenter", "-t", "1", "-m", "-u", "-i", "-n", "-p", "true").Run(); err == nil {
			hostNsOK = true
		}
	})
	return hostNsOK
}

// IsLocalPTYEnabled returns true unless ENABLE_LOCAL_PTY is explicitly set to false/0.
func IsLocalPTYEnabled() bool {
	v := strings.TrimSpace(strings.ToLower(os.Getenv("ENABLE_LOCAL_PTY")))
	return v != "false" && v != "0" && v != "no"
}

// ResolveLocalShell picks the best interactive shell available on the local machine.
func ResolveLocalShell() string {
	if runtime.GOOS == "windows" {
		for _, c := range []string{"pwsh.exe", "powershell.exe", strings.TrimSpace(os.Getenv("COMSPEC")), "cmd.exe"} {
			if c == "" {
				continue
			}
			if p, err := exec.LookPath(c); err == nil {
				return p
			}
		}
		return "cmd.exe"
	}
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

func buildLocalShellCommand() *exec.Cmd {
	if canEnterHostNamespace() && !IsContainerVMHost() {
		_, _, targetUser := HostTargetConfig()
		script := `TARGET_USER="$1"
if [ -n "$TARGET_USER" ] && id -u "$TARGET_USER" >/dev/null 2>&1; then
  exec su - "$TARGET_USER"
fi
if [ -x /bin/bash ]; then
  exec /bin/bash -l
fi
exec /bin/sh -l`
		cmd := exec.Command("nsenter", "-t", "1", "-m", "-u", "-i", "-n", "-p", "/bin/sh", "-c", script, "nedshell-host", targetUser)
		cmd.Env = []string{
			"PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
			"TERM=xterm-256color",
			"COLORTERM=truecolor",
		}
		return cmd
	}

	shellPath := ResolveLocalShell()
	var shellArgs []string
	if runtime.GOOS != "windows" {
		switch filepath.Base(shellPath) {
		case "zsh", "bash", "sh", "fish", "ksh", "tcsh":
			shellArgs = []string{"-l"}
		}
	}
	cmd := exec.Command(shellPath, shellArgs...)
	cmd.Env = append(os.Environ(),
		"TERM=xterm-256color",
		"COLORTERM=truecolor",
		"SHELL="+shellPath,
	)
	if home, err := os.UserHomeDir(); err == nil && home != "" {
		cmd.Dir = home
	}
	return cmd
}

func runLocalOrHostCommand(args ...string) ([]byte, error) {
	if canEnterHostNamespace() && !IsContainerVMHost() {
		_, _, targetUser := HostTargetConfig()
		nsArgs := []string{"-t", "1", "-m", "-u", "-i", "-n", "-p"}
		if targetUser != "" {
			quoted := make([]string, len(args))
			for i, a := range args {
				quoted[i] = "'" + strings.ReplaceAll(a, "'", "'\\''") + "'"
			}
			cmdStr := strings.Join(quoted, " ")
			script := fmt.Sprintf(`if id -u %q >/dev/null 2>&1; then exec su - %q -c %q; else exec %s; fi`, targetUser, targetUser, cmdStr, cmdStr)
			nsArgs = append(nsArgs, "/bin/sh", "-c", script)
		} else {
			nsArgs = append(nsArgs, args...)
		}
		return exec.Command("nsenter", nsArgs...).CombinedOutput()
	}
	return exec.Command(args[0], args[1:]...).CombinedOutput()
}

// ServeLocalTerminalWS spawns a host/local interactive PTY shell bridged over WebSocket.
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
	wsConn.SetReadLimit(16 * 1024 * 1024)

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

	session, err := startLocalPTY(80, 24)
	if err != nil {
		_ = wsConn.Write(ctx, websocket.MessageBinary, []byte("\r\n\x1b[31mFailed to start local PTY: "+err.Error()+"\x1b[0m\r\n"))
		return
	}

	var closeOnce sync.Once
	cleanup := func() {
		closeOnce.Do(func() {
			_ = session.Close()
		})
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
			n, readErr := session.Read(buf)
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
				if _, err := io.Copy(session, bytes.NewReader(data)); err != nil {
					return
				}
			case websocket.MessageText:
				var ctrl controlMsg
				if json.Unmarshal(data, &ctrl) == nil && ctrl.Type == "resize" && ctrl.Cols > 0 && ctrl.Rows > 0 {
					_ = session.Resize(ctrl.Cols, ctrl.Rows)
				}
			}
		}
	}()

	_ = session.Wait()
	_ = wsConn.Close(websocket.StatusNormalClosure, "local shell exited")
}

// ListLocalTmuxSessions inspects local/host tmux sessions when using the tmux bar on a Localhost tab.
func ListLocalTmuxSessions() TmuxSessionsResult {
	if runtime.GOOS == "windows" {
		return TmuxSessionsResult{
			Installed: false,
			Sessions:  []TmuxSession{},
			Error:     "tmux is not available on native Windows",
		}
	}
	out, err := runLocalOrHostCommand("tmux", "list-sessions", "-F", "#{session_name}|#{session_windows}|#{session_attached}|#{session_created}")
	trimmed := strings.TrimSpace(string(out))
	if err != nil && (strings.Contains(trimmed, "not found") || strings.Contains(trimmed, "No such file")) && !strings.Contains(trimmed, "error connecting to") {
		return TmuxSessionsResult{
			Installed: false,
			Sessions:  []TmuxSession{},
			Error:     "tmux is not installed on host",
		}
	}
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

// KillLocalTmuxSessions terminates selected local/host tmux sessions or the tmux server.
func KillLocalTmuxSessions(names []string, killServer bool) error {
	if runtime.GOOS == "windows" {
		return nil
	}
	if killServer {
		out, err := runLocalOrHostCommand("tmux", "kill-server")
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
		out, err := runLocalOrHostCommand("tmux", "kill-session", "-t", clean)
		if err != nil && !strings.Contains(string(out), "no server running") && !strings.Contains(string(out), "can't find session") {
			return fmt.Errorf("kill tmux session %s: %s (%w)", clean, strings.TrimSpace(string(out)), err)
		}
	}
	return nil
}
