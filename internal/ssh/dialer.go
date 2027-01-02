package ssh

import (
	"context"
	"errors"
	"fmt"
	"net"
	"strings"
	"time"

	gossh "golang.org/x/crypto/ssh"
)

const perHopTimeout = 20 * time.Second

type AgentKey struct {
	Name       string
	PrivateKey []byte
	Passphrase []byte
}

type Hop struct {
	Name         string
	Host         string
	Port         int
	Username     string
	Password     string
	PrivateKey   []byte
	Passphrase   []byte
	AgentForward bool
	AgentKeys    []AgentKey
}

type LogCallback func(level, message string)

func formatHopLabel(h Hop) string {
	port := h.Port
	if port <= 0 {
		port = 22
	}
	addr := net.JoinHostPort(h.Host, fmt.Sprintf("%d", port))
	if h.Name != "" && h.Name != h.Host {
		return fmt.Sprintf("%s (%s@%s)", h.Name, h.Username, addr)
	}
	if h.Username != "" {
		return fmt.Sprintf("%s@%s", h.Username, addr)
	}
	return addr
}

func describeAuthMethods(h Hop) string {
	var parts []string
	if len(h.PrivateKey) > 0 {
		parts = append(parts, "publickey")
	}
	if h.Password != "" {
		parts = append(parts, "password/keyboard-interactive")
	}
	if len(parts) == 0 {
		return "none"
	}
	return strings.Join(parts, "+")
}

func buildClientConfig(h Hop, hostKeyCallback gossh.HostKeyCallback) (*gossh.ClientConfig, error) {
	if hostKeyCallback == nil {
		return nil, errors.New("host key verification callback is required")
	}

	var authMethods []gossh.AuthMethod

	if len(h.PrivateKey) > 0 {
		var signer gossh.Signer
		var err error
		if len(h.Passphrase) > 0 {
			signer, err = gossh.ParsePrivateKeyWithPassphrase(h.PrivateKey, h.Passphrase)
		} else {
			signer, err = gossh.ParsePrivateKey(h.PrivateKey)
		}
		if err != nil {
			return nil, fmt.Errorf("parse private key for %s: %w", formatHopLabel(h), err)
		}
		authMethods = append(authMethods, gossh.PublicKeys(signer))
	}

	if h.Password != "" {
		pw := h.Password
		authMethods = append(authMethods,
			gossh.Password(pw),
			gossh.KeyboardInteractive(func(user, instruction string, questions []string, echos []bool) ([]string, error) {
				answers := make([]string, len(questions))
				for i := range questions {
					answers[i] = pw
				}
				return answers, nil
			}),
		)
	}

	if len(authMethods) == 0 {
		return nil, fmt.Errorf("no authentication credential configured for %s (assign a Vault key or password)", formatHopLabel(h))
	}

	return &gossh.ClientConfig{
		User:            h.Username,
		Auth:            authMethods,
		HostKeyCallback: hostKeyCallback,
		Timeout:         perHopTimeout,
	}, nil
}

func dialViaClient(ctx context.Context, prev *gossh.Client, addr string, timeout time.Duration) (net.Conn, error) {
	type res struct {
		conn net.Conn
		err  error
	}
	ch := make(chan res, 1)
	go func() {
		c, err := prev.Dial("tcp", addr)
		ch <- res{c, err}
	}()

	timer := time.NewTimer(timeout)
	defer timer.Stop()

	select {
	case r := <-ch:
		return r.conn, r.err
	case <-timer.C:
		go func() {
			if r := <-ch; r.conn != nil {
				_ = r.conn.Close()
			}
		}()
		return nil, fmt.Errorf("TCP tunnel dial to %s timed out after %s", addr, timeout)
	case <-ctx.Done():
		go func() {
			if r := <-ch; r.conn != nil {
				_ = r.conn.Close()
			}
		}()
		return nil, ctx.Err()
	}
}

func handshakeViaConn(ctx context.Context, conn net.Conn, addr string, cfg *gossh.ClientConfig, timeout time.Duration) (*gossh.Client, error) {
	type res struct {
		client *gossh.Client
		err    error
	}
	ch := make(chan res, 1)
	go func() {
		ncc, chans, reqs, err := gossh.NewClientConn(conn, addr, cfg)
		if err != nil {
			ch <- res{nil, err}
			return
		}
		ch <- res{gossh.NewClient(ncc, chans, reqs), nil}
	}()

	timer := time.NewTimer(timeout)
	defer timer.Stop()

	select {
	case r := <-ch:
		return r.client, r.err
	case <-timer.C:
		_ = conn.Close()
		return nil, fmt.Errorf("SSH handshake/authentication with %s timed out after %s", addr, timeout)
	case <-ctx.Done():
		_ = conn.Close()
		return nil, ctx.Err()
	}
}

func diagnoseSSHError(err error, hopIdx int) string {
	if err == nil {
		return ""
	}
	msg := strings.ToLower(err.Error())
	switch {
	case strings.Contains(msg, "administratively prohibited") || strings.Contains(msg, "prohibited"):
		return "Hint: Previous jump host rejected TCP forwarding. Check AllowTcpForwarding yes in /etc/ssh/sshd_config on that jump server."
	case strings.Contains(msg, "unable to authenticate") || strings.Contains(msg, "permission denied"):
		return "Hint: Authentication rejected on this hop. Verify username, SSH key, or password assigned to this hop in Vault."
	case strings.Contains(msg, "host key") || strings.Contains(msg, "knownhosts") || strings.Contains(msg, "key mismatch"):
		return "Hint: Host key verification failed. Check or reset this host's entry in Known Hosts."
	case strings.Contains(msg, "connection refused"):
		return "Hint: Remote port refused the connection. Verify sshd is running and listening on the configured port."
	case strings.Contains(msg, "no such host") || strings.Contains(msg, "lookup "):
		return "Hint: DNS lookup failed for this hop's hostname."
	case strings.Contains(msg, "timed out") || strings.Contains(msg, "timeout"):
		if hopIdx > 0 {
			return "Hint: Timed out tunneling from previous jump host. Verify network routing/firewall between the jump host and this hop."
		}
		return "Hint: Timed out reaching host. Verify IP/port, VPN/route, and firewall rules."
	case strings.Contains(msg, "eof") || strings.Contains(msg, "connection reset"):
		return "Hint: Remote sshd closed the connection during handshake (check firewall, fail2ban, MaxStartups, or legacy algorithms)."
	default:
		return ""
	}
}

// DialChain connects through 0..N jump hosts, verifying every hop's host key via hostKeyCallback.
func DialChain(hops []Hop, hostKeyCallback gossh.HostKeyCallback) (*gossh.Client, func(), error) {
	return DialChainWithLog(context.Background(), hops, hostKeyCallback, nil)
}

// DialChainWithLog connects through 0..N jump hosts while emitting per-hop diagnostics to onLog.
func DialChainWithLog(ctx context.Context, hops []Hop, hostKeyCallback gossh.HostKeyCallback, onLog LogCallback) (*gossh.Client, func(), error) {
	emit := func(level, format string, args ...any) {
		if onLog != nil {
			onLog(level, fmt.Sprintf(format, args...))
		}
	}

	if len(hops) == 0 {
		err := fmt.Errorf("at least one target host is required")
		emit("error", "%v", err)
		return nil, nil, err
	}

	total := len(hops)
	routeParts := make([]string, 0, total)
	for _, h := range hops {
		routeParts = append(routeParts, formatHopLabel(h))
	}
	if total > 1 {
		emit("info", "Resolved %d-hop route: %s", total, strings.Join(routeParts, " -> "))
	} else {
		emit("info", "Direct route: %s", routeParts[0])
	}

	var clients []*gossh.Client
	cleanup := func() {
		for i := len(clients) - 1; i >= 0; i-- {
			_ = clients[i].Close()
		}
	}

	for i, hop := range hops {
		if strings.TrimSpace(hop.Host) == "" {
			cleanup()
			err := fmt.Errorf("hop %d/%d (%s): host address is empty", i+1, total, hop.Name)
			emit("error", "%v", err)
			return nil, nil, err
		}
		if hop.Port <= 0 {
			hop.Port = 22
		}

		label := formatHopLabel(hop)
		role := "Jump"
		if i == total-1 {
			role = "Target"
		}

		cfg, err := buildClientConfig(hop, hostKeyCallback)
		if err != nil {
			cleanup()
			wrapped := fmt.Errorf("hop %d/%d [%s] %s: %w", i+1, total, role, label, err)
			emit("error", "%v", wrapped)
			return nil, nil, wrapped
		}

		addr := net.JoinHostPort(hop.Host, fmt.Sprintf("%d", hop.Port))
		authDesc := describeAuthMethods(hop)
		var conn net.Conn
		hopStart := time.Now()

		if i == 0 {
			emit("info", "[Hop 1/%d %s] Dialing TCP %s (timeout %s)...", total, role, addr, perHopTimeout)
			dialer := &net.Dialer{Timeout: perHopTimeout}
			conn, err = dialer.DialContext(ctx, "tcp", addr)
			if err != nil {
				cleanup()
				wrapped := fmt.Errorf("hop 1/%d (%s) TCP connect failed: %w", total, label, err)
				emit("error", "[Hop 1/%d %s] TCP connect failed after %s: %v", total, role, time.Since(hopStart).Round(time.Millisecond), err)
				if hint := diagnoseSSHError(err, i); hint != "" {
					emit("warn", "%s", hint)
				}
				return nil, nil, wrapped
			}
			emit("info", "[Hop 1/%d %s] TCP connected in %s; authenticating as %q (%s)...", total, role, time.Since(hopStart).Round(time.Millisecond), hop.Username, authDesc)
		} else {
			prevLabel := formatHopLabel(hops[i-1])
			emit("info", "[Hop %d/%d %s] Opening direct-tcpip tunnel to %s via %s...", i+1, total, role, addr, prevLabel)
			conn, err = dialViaClient(ctx, clients[i-1], addr, perHopTimeout)
			if err != nil {
				cleanup()
				wrapped := fmt.Errorf("hop %d/%d (%s) tunnel via %s failed: %w", i+1, total, label, prevLabel, err)
				emit("error", "[Hop %d/%d %s] Tunnel dial via %s failed after %s: %v", i+1, total, role, prevLabel, time.Since(hopStart).Round(time.Millisecond), err)
				if hint := diagnoseSSHError(err, i); hint != "" {
					emit("warn", "%s", hint)
				}
				return nil, nil, wrapped
			}
			emit("info", "[Hop %d/%d %s] Tunnel established in %s; starting SSH handshake as %q (%s)...", i+1, total, role, time.Since(hopStart).Round(time.Millisecond), hop.Username, authDesc)
		}

		hsStart := time.Now()
		client, err := handshakeViaConn(ctx, conn, addr, cfg, perHopTimeout)
		if err != nil {
			_ = conn.Close()
			cleanup()
			wrapped := fmt.Errorf("hop %d/%d (%s) SSH handshake failed: %w", i+1, total, label, err)
			emit("error", "[Hop %d/%d %s] SSH handshake/auth failed after %s: %v", i+1, total, role, time.Since(hsStart).Round(time.Millisecond), err)
			if hint := diagnoseSSHError(err, i); hint != "" {
				emit("warn", "%s", hint)
			}
			return nil, nil, wrapped
		}

		emit("ok", "[Hop %d/%d %s] Connected & authenticated (%s) in %s", i+1, total, role, label, time.Since(hopStart).Round(time.Millisecond))
		clients = append(clients, client)
	}

	return clients[len(clients)-1], cleanup, nil
}
