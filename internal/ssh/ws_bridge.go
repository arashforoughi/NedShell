package ssh

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/coder/websocket"
	gossh "golang.org/x/crypto/ssh"
	"golang.org/x/crypto/ssh/agent"
)

type controlMsg struct {
	Type string `json:"type"`
	Cols int    `json:"cols"`
	Rows int    `json:"rows"`
}

type wsEventMsg struct {
	Type    string `json:"type"`
	TS      string `json:"ts,omitempty"`
	Level   string `json:"level,omitempty"`
	Message string `json:"message,omitempty"`
}

// TerminalRegistry tracks active WebSocket SSH sessions so they can be closed when the vault locks.
type TerminalRegistry struct {
	mu      sync.Mutex
	cancels map[uint64]context.CancelFunc
	nextID  uint64
}

func NewTerminalRegistry() *TerminalRegistry {
	return &TerminalRegistry{
		cancels: make(map[uint64]context.CancelFunc),
	}
}

func (tr *TerminalRegistry) register(cancel context.CancelFunc) uint64 {
	tr.mu.Lock()
	defer tr.mu.Unlock()
	tr.nextID++
	id := tr.nextID
	tr.cancels[id] = cancel
	return id
}

func (tr *TerminalRegistry) unregister(id uint64) {
	tr.mu.Lock()
	defer tr.mu.Unlock()
	delete(tr.cancels, id)
}

func (tr *TerminalRegistry) CloseAll() {
	tr.mu.Lock()
	defer tr.mu.Unlock()
	for id, cancel := range tr.cancels {
		cancel()
		delete(tr.cancels, id)
	}
}

func buildOriginPatterns(r *http.Request, allowedOrigins []string) []string {
	var patterns []string
	addHost := func(raw string) {
		raw = strings.TrimSpace(raw)
		raw = strings.TrimPrefix(raw, "https://")
		raw = strings.TrimPrefix(raw, "http://")
		raw = strings.TrimSuffix(raw, "/")
		if raw != "" {
			patterns = append(patterns, raw)
		}
	}

	if r.Host != "" {
		addHost(r.Host)
		h, _, err := net.SplitHostPort(r.Host)
		if err != nil {
			h = r.Host
		}
		if h == "localhost" || h == "127.0.0.1" {
			patterns = append(patterns, "localhost:*", "127.0.0.1:*")
		}
	}

	if xfh := r.Header.Get("X-Forwarded-Host"); xfh != "" {
		for _, part := range strings.Split(xfh, ",") {
			addHost(part)
		}
	}

	for _, o := range allowedOrigins {
		addHost(o)
	}
	return patterns
}

func writeWSEvent(ctx context.Context, mu *sync.Mutex, wsConn *websocket.Conn, ev wsEventMsg) {
	b, err := json.Marshal(ev)
	if err != nil {
		return
	}
	wctx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	mu.Lock()
	_ = wsConn.Write(wctx, websocket.MessageText, b)
	mu.Unlock()
}

// ServeTerminalWSError upgrades the WebSocket and reports a pre-dial error (e.g. ResolveHops failure)
// so the frontend can display the exact failure reason and connection log instead of a silent HTTP 400.
func ServeTerminalWSError(
	w http.ResponseWriter,
	r *http.Request,
	allowedOrigins []string,
	err error,
) {
	wsConn, acceptErr := websocket.Accept(w, r, &websocket.AcceptOptions{
		OriginPatterns: buildOriginPatterns(r, allowedOrigins),
	})
	if acceptErr != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	defer wsConn.CloseNow()

	ctx := r.Context()
	var writeMu sync.Mutex
	msg := err.Error()
	now := time.Now().Format("15:04:05")

	writeWSEvent(ctx, &writeMu, wsConn, wsEventMsg{
		Type:    "conn_log",
		TS:      now,
		Level:   "error",
		Message: "Failed to resolve SSH route: " + msg,
	})
	writeWSEvent(ctx, &writeMu, wsConn, wsEventMsg{
		Type:    "conn_error",
		Message: msg,
	})
	_ = wsConn.Write(ctx, websocket.MessageBinary, []byte("\r\n\x1b[31mConnection setup failed: "+msg+"\x1b[0m\r\n"))
	_ = wsConn.Close(websocket.StatusNormalClosure, "setup failed")
}

func ServeTerminalWS(
	w http.ResponseWriter,
	r *http.Request,
	hops []Hop,
	hostKeyCallback gossh.HostKeyCallback,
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

	if registry != nil {
		regID := registry.register(cancel)
		defer registry.unregister(regID)
	}

	var writeMu sync.Mutex
	emitLog := func(level, message string) {
		writeWSEvent(ctx, &writeMu, wsConn, wsEventMsg{
			Type:    "conn_log",
			TS:      time.Now().Format("15:04:05"),
			Level:   level,
			Message: message,
		})
	}
	failAndClose := func(summary string) {
		writeWSEvent(ctx, &writeMu, wsConn, wsEventMsg{
			Type:    "conn_error",
			Message: summary,
		})
		wctx, wcancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer wcancel()
		_ = wsConn.Write(wctx, websocket.MessageBinary, []byte("\r\n\x1b[31mConnection failed: "+summary+"\x1b[0m\r\n"))
		_ = wsConn.Close(websocket.StatusNormalClosure, "connection failed")
	}

	client, cleanup, err := DialChainWithLog(ctx, hops, hostKeyCallback, emitLog)
	if err != nil {
		failAndClose(err.Error())
		return
	}
	defer cleanup()

	go func() {
		<-ctx.Done()
		cleanup()
	}()

	emitLog("info", "Opening SSH session channel on target host...")
	session, err := client.NewSession()
	if err != nil {
		emitLog("error", "Failed to open SSH session channel: "+err.Error())
		failAndClose("open SSH session: " + err.Error())
		return
	}
	defer session.Close()

	modes := gossh.TerminalModes{
		gossh.ECHO:          1,
		gossh.TTY_OP_ISPEED: 14400,
		gossh.TTY_OP_OSPEED: 14400,
	}

	if err := session.RequestPty("xterm-256color", 24, 80, modes); err != nil {
		emitLog("error", "Failed to allocate PTY (xterm-256color): "+err.Error())
		failAndClose("request PTY: " + err.Error())
		return
	}

	stdin, err := session.StdinPipe()
	if err != nil {
		emitLog("error", "Failed to attach stdin pipe: "+err.Error())
		failAndClose("stdin pipe: " + err.Error())
		return
	}
	stdout, err := session.StdoutPipe()
	if err != nil {
		emitLog("error", "Failed to attach stdout pipe: "+err.Error())
		failAndClose("stdout pipe: " + err.Error())
		return
	}
	stderr, err := session.StderrPipe()
	if err != nil {
		emitLog("error", "Failed to attach stderr pipe: "+err.Error())
		failAndClose("stderr pipe: " + err.Error())
		return
	}

	if len(hops) > 0 && hops[len(hops)-1].AgentForward {
		targetHop := hops[len(hops)-1]
		keyring := agent.NewKeyring()
		loadedKeys := 0
		for _, ak := range targetHop.AgentKeys {
			if len(ak.PrivateKey) == 0 {
				continue
			}
			var rawKey any
			var parseErr error
			if len(ak.Passphrase) > 0 {
				rawKey, parseErr = gossh.ParseRawPrivateKeyWithPassphrase(ak.PrivateKey, ak.Passphrase)
			} else {
				rawKey, parseErr = gossh.ParseRawPrivateKey(ak.PrivateKey)
			}
			if parseErr == nil && rawKey != nil {
				_ = keyring.Add(agent.AddedKey{
					PrivateKey: rawKey,
					Comment:    ak.Name,
				})
				loadedKeys++
			}
		}
		if fwdErr := agent.ForwardToAgent(client, keyring); fwdErr == nil {
			if reqErr := agent.RequestAgentForwarding(session); reqErr == nil {
				emitLog("info", fmt.Sprintf("SSH agent forwarding enabled (%d vault key(s))", loadedKeys))
			} else {
				emitLog("warn", "Agent forwarding request declined by remote host: "+reqErr.Error())
			}
		}
	}

	if err := session.Shell(); err != nil {
		emitLog("error", "Failed to start interactive shell: "+err.Error())
		failAndClose("start shell: " + err.Error())
		return
	}

	emitLog("ok", "Interactive shell started")
	writeWSEvent(ctx, &writeMu, wsConn, wsEventMsg{Type: "conn_ready"})

	go func() {
		ticker := time.NewTicker(30 * time.Second)
		defer ticker.Stop()
		missed := 0
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				_, _, err := client.SendRequest("keepalive@openssh.com", true, nil)
				if err != nil {
					missed++
					if missed >= 3 {
						emitLog("error", "Keepalive timeout: remote host unresponsive after 3 probes")
						writeWSEvent(ctx, &writeMu, wsConn, wsEventMsg{
							Type:    "conn_error",
							Message: "Keepalive timeout: remote host unresponsive",
						})
						_ = wsConn.Write(ctx, websocket.MessageBinary, []byte("\r\n\x1b[31m[Keepalive timeout: remote host unresponsive]\x1b[0m\r\n"))
						cancel()
						return
					}
				} else {
					missed = 0
				}
			}
		}
	}()

	pumpOutput := func(rd io.Reader) {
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

	waitErr := session.Wait()
	if waitErr != nil {
		emitLog("warn", "Remote shell exited: "+waitErr.Error())
	} else {
		emitLog("info", "Remote shell closed cleanly")
	}
	_ = wsConn.Close(websocket.StatusNormalClosure, "session ended")
}
