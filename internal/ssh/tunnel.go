package ssh

import (
	"context"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"net"
	"strconv"
	"sync"
	"sync/atomic"
	"time"

	"github.com/arashforoughi/NedShell/internal/model"
	gossh "golang.org/x/crypto/ssh"
)

type TunnelRuntime struct {
	Running     bool      `json:"running"`
	ActiveConns int64     `json:"active_conns"`
	BytesTx     int64     `json:"bytes_tx"`
	BytesRx     int64     `json:"bytes_rx"`
	StartedAt   time.Time `json:"started_at,omitempty"`
	Error       string    `json:"error,omitempty"`
}

type activeTunnel struct {
	rule        model.TunnelRule
	listener    net.Listener
	sshClient   *gossh.Client
	cleanup     func()
	cancel      context.CancelFunc
	startedAt   time.Time
	activeConns atomic.Int64
	bytesTx     atomic.Int64
	bytesRx     atomic.Int64
}

type TunnelManager struct {
	mu              sync.RWMutex
	bindAddr        string
	hostKeyCallback gossh.HostKeyCallback
	active          map[string]*activeTunnel
	lastErrors      map[string]string
}

func NewTunnelManager(bindAddr string, hostKeyCallback gossh.HostKeyCallback) *TunnelManager {
	if bindAddr == "" {
		bindAddr = "0.0.0.0"
	}
	return &TunnelManager{
		bindAddr:        bindAddr,
		hostKeyCallback: hostKeyCallback,
		active:          make(map[string]*activeTunnel),
		lastErrors:      make(map[string]string),
	}
}

func (m *TunnelManager) Status(id string) TunnelRuntime {
	m.mu.RLock()
	defer m.mu.RUnlock()

	if t, ok := m.active[id]; ok {
		return TunnelRuntime{
			Running:     true,
			ActiveConns: t.activeConns.Load(),
			BytesTx:     t.bytesTx.Load(),
			BytesRx:     t.bytesRx.Load(),
			StartedAt:   t.startedAt,
		}
	}
	return TunnelRuntime{
		Running: false,
		Error:   m.lastErrors[id],
	}
}

func (m *TunnelManager) Start(rule model.TunnelRule, hops []Hop) error {
	m.mu.Lock()
	if _, exists := m.active[rule.ID]; exists {
		m.mu.Unlock()
		return errors.New("tunnel is already running")
	}
	delete(m.lastErrors, rule.ID)
	m.mu.Unlock()

	if rule.LocalPort < 1 || rule.LocalPort > 65535 {
		return errors.New("local_port must be between 1 and 65535")
	}
	if rule.Type != "local" && rule.Type != "socks5" {
		return errors.New("tunnel type must be 'local' or 'socks5'")
	}
	if rule.Type == "local" && (rule.RemoteHost == "" || rule.RemotePort < 1 || rule.RemotePort > 65535) {
		return errors.New("remote_host and valid remote_port are required for local port forwarding")
	}

	listenAddr := net.JoinHostPort(m.bindAddr, strconv.Itoa(rule.LocalPort))
	ln, err := net.Listen("tcp", listenAddr)
	if err != nil {
		m.setError(rule.ID, err.Error())
		return fmt.Errorf("bind %s: %w", listenAddr, err)
	}

	sshClient, cleanup, err := DialChain(hops, m.hostKeyCallback)
	if err != nil {
		_ = ln.Close()
		m.setError(rule.ID, err.Error())
		return err
	}

	ctx, cancel := context.WithCancel(context.Background())
	t := &activeTunnel{
		rule:      rule,
		listener:  ln,
		sshClient: sshClient,
		cleanup:   cleanup,
		cancel:    cancel,
		startedAt: time.Now().UTC(),
	}

	m.mu.Lock()
	m.active[rule.ID] = t
	m.mu.Unlock()

	// Keep the underlying SSH tunnel alive across NAT/firewalls
	go func() {
		ticker := time.NewTicker(30 * time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				if _, _, err := sshClient.SendRequest("keepalive@openssh.com", true, nil); err != nil {
					m.setError(rule.ID, "SSH tunnel disconnected: "+err.Error())
					m.Stop(rule.ID)
					return
				}
			}
		}
	}()

	// Accept incoming local TCP connections
	go func() {
		for {
			conn, err := ln.Accept()
			if err != nil {
				select {
				case <-ctx.Done():
					return
				default:
					m.setError(rule.ID, err.Error())
					m.Stop(rule.ID)
					return
				}
			}
			go m.handleClient(ctx, t, conn)
		}
	}()

	return nil
}

func (m *TunnelManager) setError(id, msg string) {
	m.mu.Lock()
	m.lastErrors[id] = msg
	m.mu.Unlock()
}

func (m *TunnelManager) Stop(id string) {
	m.mu.Lock()
	t, ok := m.active[id]
	if ok {
		delete(m.active, id)
	}
	m.mu.Unlock()

	if !ok {
		return
	}
	t.cancel()
	_ = t.listener.Close()
	t.cleanup()
}

func (m *TunnelManager) StopAll() {
	m.mu.Lock()
	list := make([]*activeTunnel, 0, len(m.active))
	for id, t := range m.active {
		list = append(list, t)
		delete(m.active, id)
	}
	m.mu.Unlock()

	for _, t := range list {
		t.cancel()
		_ = t.listener.Close()
		t.cleanup()
	}
}

func (m *TunnelManager) handleClient(ctx context.Context, t *activeTunnel, clientConn net.Conn) {
	t.activeConns.Add(1)
	defer func() {
		t.activeConns.Add(-1)
		_ = clientConn.Close()
	}()

	done := make(chan struct{})
	defer close(done)
	go func() {
		select {
		case <-ctx.Done():
			_ = clientConn.Close()
		case <-done:
		}
	}()

	var remoteConn net.Conn
	var err error

	if t.rule.Type == "local" {
		target := net.JoinHostPort(t.rule.RemoteHost, strconv.Itoa(t.rule.RemotePort))
		remoteConn, err = t.sshClient.Dial("tcp", target)
		if err != nil {
			return
		}
	} else {
		remoteConn, err = handleSOCKS5Connect(clientConn, t.sshClient)
		if err != nil {
			return
		}
	}
	defer remoteConn.Close()

	var wg sync.WaitGroup
	wg.Add(2)

	// Local client -> Remote SSH target
	go func() {
		defer wg.Done()
		n, _ := io.Copy(remoteConn, clientConn)
		t.bytesTx.Add(n)
		if cw, ok := remoteConn.(interface{ CloseWrite() error }); ok {
			_ = cw.CloseWrite()
		}
	}()

	// Remote SSH target -> Local client
	go func() {
		defer wg.Done()
		n, _ := io.Copy(clientConn, remoteConn)
		t.bytesRx.Add(n)
		if cw, ok := clientConn.(interface{ CloseWrite() error }); ok {
			_ = cw.CloseWrite()
		}
	}()

	wg.Wait()
}

// handleSOCKS5Connect implements RFC 1928 SOCKS5 NO-AUTH + CONNECT over sshClient.
func handleSOCKS5Connect(clientConn net.Conn, sshClient *gossh.Client) (net.Conn, error) {
	_ = clientConn.SetDeadline(time.Now().Add(15 * time.Second))
	defer func() { _ = clientConn.SetDeadline(time.Time{}) }()

	// 1. Greeting: [VER, NMETHODS]
	var greet [2]byte
	if _, err := io.ReadFull(clientConn, greet[:]); err != nil {
		return nil, err
	}
	if greet[0] != 0x05 {
		return nil, errors.New("unsupported SOCKS version")
	}
	methods := make([]byte, greet[1])
	if _, err := io.ReadFull(clientConn, methods); err != nil {
		return nil, err
	}
	// Select 0x00 (No Authentication Required)
	if _, err := clientConn.Write([]byte{0x05, 0x00}); err != nil {
		return nil, err
	}

	// 2. Request: [VER, CMD, RSV, ATYP]
	var req [4]byte
	if _, err := io.ReadFull(clientConn, req[:]); err != nil {
		return nil, err
	}
	if req[0] != 0x05 {
		return nil, errors.New("invalid SOCKS5 request header")
	}
	if req[1] != 0x01 {
		// 0x07 = Command not supported
		_, _ = clientConn.Write([]byte{0x05, 0x07, 0x00, 0x01, 0, 0, 0, 0, 0, 0})
		return nil, errors.New("only SOCKS5 CONNECT is supported")
	}

	var host string
	switch req[3] {
	case 0x01: // IPv4
		var ip4 [4]byte
		if _, err := io.ReadFull(clientConn, ip4[:]); err != nil {
			return nil, err
		}
		host = net.IP(ip4[:]).String()
	case 0x03: // Domain name (resolved remotely over SSH)
		var lenBuf [1]byte
		if _, err := io.ReadFull(clientConn, lenBuf[:]); err != nil {
			return nil, err
		}
		domain := make([]byte, lenBuf[0])
		if _, err := io.ReadFull(clientConn, domain); err != nil {
			return nil, err
		}
		host = string(domain)
	case 0x04: // IPv6
		var ip6 [16]byte
		if _, err := io.ReadFull(clientConn, ip6[:]); err != nil {
			return nil, err
		}
		host = net.IP(ip6[:]).String()
	default:
		// 0x08 = Address type not supported
		_, _ = clientConn.Write([]byte{0x05, 0x08, 0x00, 0x01, 0, 0, 0, 0, 0, 0})
		return nil, errors.New("unsupported SOCKS5 address type")
	}

	var portBuf [2]byte
	if _, err := io.ReadFull(clientConn, portBuf[:]); err != nil {
		return nil, err
	}
	port := binary.BigEndian.Uint16(portBuf[:])
	target := net.JoinHostPort(host, strconv.Itoa(int(port)))

	remoteConn, err := sshClient.Dial("tcp", target)
	if err != nil {
		// 0x05 = Connection refused
		_, _ = clientConn.Write([]byte{0x05, 0x05, 0x00, 0x01, 0, 0, 0, 0, 0, 0})
		return nil, err
	}

	// 0x00 = Succeeded
	if _, err := clientConn.Write([]byte{0x05, 0x00, 0x00, 0x01, 0, 0, 0, 0, 0, 0}); err != nil {
		_ = remoteConn.Close()
		return nil, err
	}

	return remoteConn, nil
}
