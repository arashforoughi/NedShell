package ssh

import (
	"bufio"
	"context"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/coder/websocket"
	gossh "golang.org/x/crypto/ssh"
)

type RDPConnectParams struct {
	Host       string
	Port       int
	Username   string
	Password   string
	Domain     string
	IgnoreCert bool
	Width      int
	Height     int
	DPI        int
	JumpHops   []Hop
}

func guacdAddress() string {
	if addr := strings.TrimSpace(os.Getenv("NEDSHELL_GUACD_ADDR")); addr != "" {
		return addr
	}
	return "127.0.0.1:4822"
}

func encodeGuacInstruction(opcode string, args ...string) string {
	var b strings.Builder
	b.WriteString(strconv.Itoa(utf8.RuneCountInString(opcode)))
	b.WriteByte('.')
	b.WriteString(opcode)
	for _, arg := range args {
		b.WriteByte(',')
		b.WriteString(strconv.Itoa(utf8.RuneCountInString(arg)))
		b.WriteByte('.')
		b.WriteString(arg)
	}
	b.WriteByte(';')
	return b.String()
}

func parseGuacArgs(rawInstruction string) []string {
	trimmed := strings.TrimSuffix(rawInstruction, ";")
	parts := strings.Split(trimmed, ",")
	out := make([]string, 0, len(parts))
	for _, p := range parts {
		dotIdx := strings.IndexByte(p, '.')
		if dotIdx == -1 {
			out = append(out, p)
		} else {
			out = append(out, p[dotIdx+1:])
		}
	}
	return out
}

func sendGuacErrorAndClose(ctx context.Context, wsConn *websocket.Conn, message string) {
	errInstr := encodeGuacInstruction("error", message, "519")
	_ = wsConn.Write(ctx, websocket.MessageText, []byte(errInstr))
	_ = wsConn.Close(websocket.StatusInternalError, message)
}

// ServeVNCWS proxies binary RFB (VNC) frames between the browser (noVNC) and the target VNC host,
// dialing either directly or through an ordered SSH jump host chain.
func ServeVNCWS(
	w http.ResponseWriter,
	r *http.Request,
	targetHost string,
	targetPort int,
	jumpHops []Hop,
	hostKeyCallback gossh.HostKeyCallback,
	allowedOrigins []string,
	registry *TerminalRegistry,
	onActivity func(),
) {
	if targetPort <= 0 || targetPort > 65535 {
		targetPort = 5900
	}

	opts := &websocket.AcceptOptions{
		Subprotocols: []string{"binary"},
	}
	if len(allowedOrigins) > 0 {
		opts.OriginPatterns = allowedOrigins
	} else {
		opts.InsecureSkipVerify = true
	}

	wsConn, err := websocket.Accept(w, r, opts)
	if err != nil {
		return
	}
	wsConn.SetReadLimit(16 * 1024 * 1024)

	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()

	if registry != nil {
		regID := registry.register(cancel)
		defer registry.unregister(regID)
	}

	targetAddr := net.JoinHostPort(targetHost, strconv.Itoa(targetPort))
	var rfbConn net.Conn
	var cleanup func()

	if len(jumpHops) > 0 {
		sshClient, chainCleanup, dialErr := DialChain(jumpHops, hostKeyCallback)
		if dialErr != nil {
			_ = wsConn.Close(websocket.StatusInternalError, fmt.Sprintf("jump host dial failed: %v", dialErr))
			return
		}
		cleanup = chainCleanup
		rfbConn, err = sshClient.Dial("tcp", targetAddr)
		if err != nil {
			cleanup()
			_ = wsConn.Close(websocket.StatusInternalError, fmt.Sprintf("VNC tunnel dial failed: %v", err))
			return
		}
	} else {
		rfbConn, err = net.DialTimeout("tcp", targetAddr, 15*time.Second)
		if err != nil {
			_ = wsConn.Close(websocket.StatusInternalError, fmt.Sprintf("VNC dial failed: %v", err))
			return
		}
	}

	defer func() {
		if rfbConn != nil {
			_ = rfbConn.Close()
		}
		if cleanup != nil {
			cleanup()
		}
	}()

	errCh := make(chan error, 2)

	// TCP (RFB server) -> Browser WebSocket (binary frames)
	go func() {
		buf := make([]byte, 32*1024)
		for {
			n, readErr := rfbConn.Read(buf)
			if n > 0 {
				if onActivity != nil {
					onActivity()
				}
				if writeErr := wsConn.Write(ctx, websocket.MessageBinary, buf[:n]); writeErr != nil {
					errCh <- writeErr
					return
				}
			}
			if readErr != nil {
				errCh <- readErr
				return
			}
		}
	}()

	// Browser WebSocket -> TCP (RFB server)
	go func() {
		for {
			_, data, readErr := wsConn.Read(ctx)
			if readErr != nil {
				errCh <- readErr
				return
			}
			if len(data) > 0 {
				if onActivity != nil {
					onActivity()
				}
				if _, writeErr := rfbConn.Write(data); writeErr != nil {
					errCh <- writeErr
					return
				}
			}
		}
	}()

	select {
	case <-ctx.Done():
	case <-errCh:
	}

	_ = wsConn.Close(websocket.StatusNormalClosure, "vnc session ended")
}

// ServeRDPWS bridges Guacamole WebSocket frames to guacd for native browser RDP sessions,
// optionally tunneling the target RDP port through an SSH jump host chain.
func ServeRDPWS(
	w http.ResponseWriter,
	r *http.Request,
	params RDPConnectParams,
	hostKeyCallback gossh.HostKeyCallback,
	allowedOrigins []string,
	registry *TerminalRegistry,
	onActivity func(),
) {
	if params.Port <= 0 || params.Port > 65535 {
		params.Port = 3389
	}
	if params.Width < 320 || params.Width > 7680 {
		params.Width = 1280
	}
	if params.Height < 240 || params.Height > 4320 {
		params.Height = 800
	}
	if params.DPI < 72 || params.DPI > 300 {
		params.DPI = 96
	}

	opts := &websocket.AcceptOptions{
		Subprotocols: []string{"guacamole"},
	}
	if len(allowedOrigins) > 0 {
		opts.OriginPatterns = allowedOrigins
	} else {
		opts.InsecureSkipVerify = true
	}

	wsConn, err := websocket.Accept(w, r, opts)
	if err != nil {
		return
	}
	wsConn.SetReadLimit(16 * 1024 * 1024)

	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()

	if registry != nil {
		regID := registry.register(cancel)
		defer registry.unregister(regID)
	}

	effectiveHost := params.Host
	effectivePort := params.Port

	var jumpCleanup func()
	var localBridgeListener net.Listener

	// If Jump Hosts are configured, expose a temporary 127.0.0.1 TCP port tunneled via SSH so guacd can reach the RDP host
	if len(params.JumpHops) > 0 {
		sshClient, chainCleanup, dialErr := DialChain(params.JumpHops, hostKeyCallback)
		if dialErr != nil {
			sendGuacErrorAndClose(ctx, wsConn, fmt.Sprintf("Jump host connection failed: %v", dialErr))
			return
		}
		jumpCleanup = chainCleanup

		ln, lnErr := net.Listen("tcp", "127.0.0.1:0")
		if lnErr != nil {
			jumpCleanup()
			sendGuacErrorAndClose(ctx, wsConn, fmt.Sprintf("Local RDP bridge listen failed: %v", lnErr))
			return
		}
		localBridgeListener = ln
		tcpAddr := ln.Addr().(*net.TCPAddr)
		effectiveHost = "127.0.0.1"
		effectivePort = tcpAddr.Port

		targetAddr := net.JoinHostPort(params.Host, strconv.Itoa(params.Port))
		go func() {
			for {
				c, acceptErr := ln.Accept()
				if acceptErr != nil {
					return
				}
				go func(localConn net.Conn) {
					defer localConn.Close()
					remoteConn, rErr := sshClient.Dial("tcp", targetAddr)
					if rErr != nil {
						return
					}
					defer remoteConn.Close()
					done := make(chan struct{}, 2)
					go func() {
						_, _ = io.Copy(remoteConn, localConn)
						done <- struct{}{}
					}()
					go func() {
						_, _ = io.Copy(localConn, remoteConn)
						done <- struct{}{}
					}()
					<-done
				}(c)
			}
		}()
	}

	defer func() {
		if localBridgeListener != nil {
			_ = localBridgeListener.Close()
		}
		if jumpCleanup != nil {
			jumpCleanup()
		}
	}()

	guacdConn, err := net.DialTimeout("tcp", guacdAddress(), 10*time.Second)
	if err != nil {
		sendGuacErrorAndClose(
			ctx,
			wsConn,
			fmt.Sprintf("guacd proxy unreachable at %s (%v). Ensure guacamole-server is running.", guacdAddress(), err),
		)
		return
	}
	defer guacdConn.Close()

	reader := bufio.NewReaderSize(guacdConn, 64*1024)

	// 1. Select RDP protocol on guacd
	if _, err := io.WriteString(guacdConn, encodeGuacInstruction("select", "rdp")); err != nil {
		sendGuacErrorAndClose(ctx, wsConn, fmt.Sprintf("guacd select write failed: %v", err))
		return
	}

	// 2. Read guacd "args" handshake instruction
	_ = guacdConn.SetReadDeadline(time.Now().Add(10 * time.Second))
	argsLine, err := reader.ReadString(';')
	_ = guacdConn.SetReadDeadline(time.Time{})
	if err != nil {
		sendGuacErrorAndClose(ctx, wsConn, fmt.Sprintf("guacd args handshake failed: %v", err))
		return
	}

	parsed := parseGuacArgs(argsLine)
	if len(parsed) == 0 || parsed[0] != "args" {
		sendGuacErrorAndClose(ctx, wsConn, fmt.Sprintf("unexpected guacd handshake: %s", argsLine))
		return
	}

	ignoreCertVal := "true"
	if !params.IgnoreCert {
		ignoreCertVal = "false"
	}

	argValues := map[string]string{
		"hostname":              effectiveHost,
		"port":                  strconv.Itoa(effectivePort),
		"domain":                params.Domain,
		"username":              params.Username,
		"password":              params.Password,
		"width":                 strconv.Itoa(params.Width),
		"height":                strconv.Itoa(params.Height),
		"dpi":                   strconv.Itoa(params.DPI),
		"security":              "any",
		"ignore-cert":           ignoreCertVal,
		"enable-wallpaper":      "true",
		"enable-theming":        "true",
		"enable-font-smoothing": "true",
		"resize-method":         "display-update",
	}

	connectArgs := make([]string, 0, len(parsed)-1)
	for i, argName := range parsed[1:] {
		if i == 0 && strings.HasPrefix(argName, "VERSION_") {
			connectArgs = append(connectArgs, argName)
			continue
		}
		connectArgs = append(connectArgs, argValues[argName])
	}

	// 3. Send client capabilities + connect instruction
	handshakePayload :=
		encodeGuacInstruction("size", strconv.Itoa(params.Width), strconv.Itoa(params.Height), strconv.Itoa(params.DPI)) +
			encodeGuacInstruction("audio") +
			encodeGuacInstruction("video") +
			encodeGuacInstruction("image", "image/png", "image/jpeg", "image/webp") +
			encodeGuacInstruction("timezone", "UTC") +
			encodeGuacInstruction("connect", connectArgs...)

	if _, err := io.WriteString(guacdConn, handshakePayload); err != nil {
		sendGuacErrorAndClose(ctx, wsConn, fmt.Sprintf("guacd connect write failed: %v", err))
		return
	}

	errCh := make(chan error, 2)

	// guacd -> Browser WebSocket (Guacamole text instructions)
	go func() {
		for {
			instr, readErr := reader.ReadString(';')
			if len(instr) > 0 {
				if onActivity != nil {
					onActivity()
				}
				if writeErr := wsConn.Write(ctx, websocket.MessageText, []byte(instr)); writeErr != nil {
					errCh <- writeErr
					return
				}
			}
			if readErr != nil {
				errCh <- readErr
				return
			}
		}
	}()

	// Browser WebSocket -> guacd
	go func() {
		for {
			_, data, readErr := wsConn.Read(ctx)
			if readErr != nil {
				errCh <- readErr
				return
			}
			if len(data) > 0 {
				if onActivity != nil {
					onActivity()
				}
				if _, writeErr := guacdConn.Write(data); writeErr != nil {
					errCh <- writeErr
					return
				}
			}
		}
	}()

	select {
	case <-ctx.Done():
	case <-errCh:
	}

	_ = wsConn.Close(websocket.StatusNormalClosure, "rdp session ended")
}
