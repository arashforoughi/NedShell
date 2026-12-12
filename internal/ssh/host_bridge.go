package ssh

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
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
	username = strings.TrimSpace(os.Getenv("HOST_SSH_USER"))
	if username == "" {
		username = strings.TrimSpace(os.Getenv("USER"))
	}
	if username == "" {
		username = "arash"
	}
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
