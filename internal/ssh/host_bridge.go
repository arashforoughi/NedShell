package ssh

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"os/exec"
	"os/user"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/coder/websocket"
	gossh "golang.org/x/crypto/ssh"
)

// IsRunningInContainer reports whether NedShell is executing inside a container.
func IsRunningInContainer() bool {
	if _, err := os.Stat("/.dockerenv"); err == nil {
		return true
	}
	if _, err := os.Stat("/run/.containerenv"); err == nil {
		return true
	}
	return false
}


// ResolvePrimaryHostUser auto-detects the primary non-root human user (UID >= 1000) when HOST_SSH_USER is unset.
func ResolvePrimaryHostUser() string {
	if envUser := strings.TrimSpace(os.Getenv("HOST_SSH_USER")); envUser != "" {
		return envUser
	}

	if IsRunningInContainer() {
		var passwdBytes []byte
		if b, err := os.ReadFile("/proc/1/root/etc/passwd"); err == nil {
			passwdBytes = b
		} else if b, err := exec.Command("nsenter", "-t", "1", "-m", "-u", "-i", "-n", "-p", "cat", "/etc/passwd").Output(); err == nil {
			passwdBytes = b
		}
		if len(passwdBytes) > 0 {
			bestUser := ""
			bestUID := 1 << 30
			fallbackUser := ""
			fallbackUID := 1 << 30

			for _, line := range strings.Split(string(passwdBytes), "\n") {
				line = strings.TrimSpace(line)
				if line == "" || strings.HasPrefix(line, "#") {
					continue
				}
				parts := strings.Split(line, ":")
				if len(parts) < 7 {
					continue
				}
				name := parts[0]
				if name == "nobody" || name == "nfsnobody" {
					continue
				}
				uid, err := strconv.Atoi(parts[2])
				if err != nil || uid < 1000 || uid >= 65534 {
					continue
				}
				shell := parts[6]
				isNoLogin := strings.HasSuffix(shell, "/nologin") || strings.HasSuffix(shell, "/false")
				if !isNoLogin && uid < bestUID {
					bestUID = uid
					bestUser = name
				}
				if uid < fallbackUID {
					fallbackUID = uid
					fallbackUser = name
				}
			}
			if bestUser != "" {
				return bestUser
			}
			if fallbackUser != "" {
				return fallbackUser
			}
		}
	}

	if u := strings.TrimSpace(os.Getenv("USER")); u != "" && u != "root" {
		return u
	}
	if cur, err := user.Current(); err == nil && cur.Username != "" && cur.Username != "root" {
		return cur.Username
	}
	return "root"
}

// ResolveHostUserHome returns the home directory, UID, and GID for a host user.
func ResolveHostUserHome(username string) (string, int, int) {
	if username == "" {
		username = ResolvePrimaryHostUser()
	}
	var passwdBytes []byte
	if IsRunningInContainer() {
		if b, err := os.ReadFile("/proc/1/root/etc/passwd"); err == nil {
			passwdBytes = b
		} else if b, err := exec.Command("nsenter", "-t", "1", "-m", "-u", "-i", "-n", "-p", "cat", "/etc/passwd").Output(); err == nil {
			passwdBytes = b
		}
	} else {
		passwdBytes, _ = os.ReadFile("/etc/passwd")
	}

	for _, line := range strings.Split(string(passwdBytes), "\n") {
		parts := strings.Split(strings.TrimSpace(line), ":")
		if len(parts) >= 6 && parts[0] == username {
			uid, _ := strconv.Atoi(parts[2])
			gid, _ := strconv.Atoi(parts[3])
			home := strings.TrimSpace(parts[5])
			if home == "" {
				home = filepath.Join("/home", username)
			}
			return home, uid, gid
		}
	}

	if !IsRunningInContainer() {
		if h, err := os.UserHomeDir(); err == nil && h != "" {
			return h, os.Getuid(), os.Getgid()
		}
	}
	if username == "root" {
		return "/root", 0, 0
	}
	return filepath.Join("/home", username), 1000, 1000
}

// HostTargetConfig resolves the host machine SSH address, port, and username from environment variables.
func HostTargetConfig() (host string, port int, username string) {
	host = strings.TrimSpace(os.Getenv("HOST_SSH_ADDR"))
	if host == "" {
		host = "host.docker.internal"
	}
	port = 22
	if p, err := strconv.Atoi(strings.TrimSpace(os.Getenv("HOST_SSH_PORT"))); err == nil && p > 0 && p <= 65535 {
		port = p
	}
	username = ResolvePrimaryHostUser()
	return host, port, username
}

// ServeHostTerminalWS opens an interactive shell on the host laptop/workstation without requiring a saved session.
func ServeHostTerminalWS(
	w http.ResponseWriter,
	r *http.Request,
	candidateHops []Hop,
	buildErr error,
	hostKeyCallback gossh.HostKeyCallback,
	allowedOrigins []string,
	registry *TerminalRegistry,
	onActivity func(),
) {
	if !IsRunningInContainer() {
		ServeLocalTerminalWS(w, r, allowedOrigins, registry, onActivity)
		return
	}

	wsConn, err := websocket.Accept(w, r, &websocket.AcceptOptions{
		OriginPatterns: buildOriginPatterns(r, allowedOrigins),
	})
	if err != nil {
		return
	}
	defer wsConn.CloseNow()

	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()

	if registry != nil {
		regID := registry.register(cancel)
		defer registry.unregister(regID)
	}

	host, port, username := HostTargetConfig()

	if buildErr != nil || len(candidateHops) == 0 {
		msg := fmt.Sprintf(
			"\r\n\x1b[31mCannot connect to %s@%s:%d: %v\x1b[0m\r\nAdd your host SSH key or password to the Vault first.\r\n",
			username, host, port, buildErr,
		)
		_ = wsConn.Write(ctx, websocket.MessageBinary, []byte(msg))
		return
	}

	var client *gossh.Client
	var cleanup func()
	var lastErr error

	for _, hop := range candidateHops {
		c, cl, dialErr := DialChain([]Hop{hop}, hostKeyCallback)
		if dialErr == nil {
			client = c
			cleanup = cl
			break
		}
		lastErr = dialErr
	}

	if client == nil {
		msg := fmt.Sprintf(
			"\r\n\x1b[31mFailed to connect to localhost (%s@%s:%d): %v\x1b[0m\r\n\r\n"+
				"\x1b[33mQuick macOS checklist:\x1b[0m\r\n"+
				"  1. Enable \x1b[1mSystem Settings -> General -> Sharing -> Remote Login\x1b[0m\r\n"+
				"  2. Ensure your Vault public key is in \x1b[36m~/.ssh/authorized_keys\x1b[0m on your Mac\r\n"+
				"  3. Press \x1b[1mEnter\x1b[0m to retry\r\n",
			username, host, port, lastErr,
		)
		_ = wsConn.Write(ctx, websocket.MessageBinary, []byte(msg))
		return
	}
	defer cleanup()

	go func() {
		<-ctx.Done()
		cleanup()
	}()

	session, err := client.NewSession()
	if err != nil {
		return
	}
	defer session.Close()

	modes := gossh.TerminalModes{
		gossh.ECHO:          1,
		gossh.TTY_OP_ISPEED: 14400,
		gossh.TTY_OP_OSPEED: 14400,
	}

	if err := session.RequestPty("xterm-256color", 24, 80, modes); err != nil {
		return
	}

	stdin, err := session.StdinPipe()
	if err != nil {
		return
	}
	stdout, err := session.StdoutPipe()
	if err != nil {
		return
	}
	stderr, err := session.StderrPipe()
	if err != nil {
		return
	}

	if err := session.Shell(); err != nil {
		return
	}

	go func() {
		ticker := time.NewTicker(30 * time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				_, _, _ = client.SendRequest("keepalive@openssh.com", true, nil)
			}
		}
	}()

	pumpOutput := func(rd interface{ Read([]byte) (int, error) }) {
		buf := make([]byte, 32*1024)
		for {
			n, readErr := rd.Read(buf)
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
	}

	go pumpOutput(stdout)
	go pumpOutput(stderr)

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
				if _, err := stdin.Write(data); err != nil {
					return
				}
			case websocket.MessageText:
				var ctrl controlMsg
				if json.Unmarshal(data, &ctrl) == nil && ctrl.Type == "resize" && ctrl.Cols > 0 && ctrl.Rows > 0 {
					_ = session.WindowChange(ctrl.Rows, ctrl.Cols)
				}
			}
		}
	}()

	_ = session.Wait()
	_ = wsConn.Close(websocket.StatusNormalClosure, "localhost session ended")
}
