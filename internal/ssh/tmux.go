package ssh

import (
	"bytes"
	"fmt"
	"strconv"
	"strings"

	gossh "golang.org/x/crypto/ssh"
)

type TmuxSession struct {
	Name        string `json:"name"`
	Windows     int    `json:"windows"`
	Attached    bool   `json:"attached"`
	CreatedUnix int64  `json:"created_unix"`
}

type TmuxSessionsResult struct {
	Installed bool          `json:"installed"`
	Sessions  []TmuxSession `json:"sessions"`
	Error     string        `json:"error,omitempty"`
}

func shellSingleQuote(s string) string {
	return "'" + strings.ReplaceAll(s, "'", `'\''`) + "'"
}

func runRemoteCommand(hops []Hop, hostKeyCallback gossh.HostKeyCallback, cmd string) (string, error) {
	client, cleanup, err := DialChain(hops, hostKeyCallback)
	if err != nil {
		return "", err
	}
	defer cleanup()

	sess, err := client.NewSession()
	if err != nil {
		return "", err
	}
	defer sess.Close()

	var out bytes.Buffer
	sess.Stdout = &out
	sess.Stderr = &out
	runErr := sess.Run(cmd)
	return out.String(), runErr
}

// ListTmuxSessions queries active tmux sessions on the target host without touching the interactive PTY.
func ListTmuxSessions(hops []Hop, hostKeyCallback gossh.HostKeyCallback) TmuxSessionsResult {
	cmd := `command -v tmux >/dev/null 2>&1 || { echo "__NO_TMUX__"; exit 0; }; tmux list-sessions -F "#{session_name}|#{session_windows}|#{session_attached}|#{session_created}" 2>&1 || true`
	raw, err := runRemoteCommand(hops, hostKeyCallback, cmd)
	if err != nil {
		return TmuxSessionsResult{
			Installed: true,
			Sessions:  []TmuxSession{},
			Error:     err.Error(),
		}
	}

	trimmed := strings.TrimSpace(raw)
	if strings.Contains(trimmed, "__NO_TMUX__") {
		return TmuxSessionsResult{
			Installed: false,
			Sessions:  []TmuxSession{},
			Error:     "tmux is not installed on this host",
		}
	}

	if trimmed == "" ||
		strings.Contains(trimmed, "no server running") ||
		strings.Contains(trimmed, "error connecting to") ||
		strings.Contains(trimmed, "No such file or directory") {
		return TmuxSessionsResult{
			Installed: true,
			Sessions:  []TmuxSession{},
		}
	}

	var sessions []TmuxSession
	for _, line := range strings.Split(trimmed, "\n") {
		line = strings.TrimSpace(line)
		if line == "" {
			continue
		}
		parts := strings.Split(line, "|")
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
	return TmuxSessionsResult{
		Installed: true,
		Sessions:  sessions,
	}
}

// KillTmuxSessions terminates selected tmux sessions (or the entire tmux server) on the target host.
func KillTmuxSessions(hops []Hop, hostKeyCallback gossh.HostKeyCallback, names []string, killServer bool) error {
	if killServer {
		out, err := runRemoteCommand(hops, hostKeyCallback, "tmux kill-server 2>&1")
		if err != nil && !strings.Contains(out, "no server running") {
			return fmt.Errorf("tmux kill-server: %s (%w)", strings.TrimSpace(out), err)
		}
		return nil
	}

	var cmds []string
	for _, name := range names {
		clean := strings.TrimSpace(name)
		if clean == "" {
			continue
		}
		cmds = append(cmds, "tmux kill-session -t "+shellSingleQuote(clean))
	}
	if len(cmds) == 0 {
		return fmt.Errorf("no tmux sessions selected")
	}

	script := strings.Join(cmds, " ; ")
	out, err := runRemoteCommand(hops, hostKeyCallback, script+" 2>&1")
	if err != nil && !strings.Contains(out, "no server running") && !strings.Contains(out, "can't find session") {
		return fmt.Errorf("kill tmux session: %s (%w)", strings.TrimSpace(out), err)
	}
	return nil
}
