package ssh

import (
	"encoding/binary"
	"fmt"
	"io"
	"net"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/arashforoughi/NedShell/internal/model"
	gossh "golang.org/x/crypto/ssh"
)

type TunnelRuntime struct {
	Running   bool   `json:"running"`
	LastError string `json:"last_error,omitempty"`
}

type activeTunnel struct {
	rule      model.TunnelRule
	sshClient *gossh.Client
	listener  net.Listener
	cleanup   func()
	done      chan struct{}
}

type TunnelManager struct {
	mu              sync.Mutex
	dataDir         string
	active          map[string]*activeTunnel
	lastErr         map[string]string
	hostKeyCallback gossh.HostKeyCallback
}

func NewTunnelManager(dataDir string, hostKeyCallback gossh.HostKeyCallback) *TunnelManager {
	return &TunnelManager{
		dataDir:         dataDir,
		active:          make(map[string]*activeTunnel),
		lastErr:         make(map[string]string),
		hostKeyCallback: hostKeyCallback,
	}
}

func (m *TunnelManager) Status(id string) TunnelRuntime {
	m.mu.Lock()
	defer m.mu.Unlock()
	_, running := m.active[id]
	return TunnelRuntime{
		Running:   running,
		LastError: m.lastErr[id],
	}
}

func (m *TunnelManager) IsRunning(id string) bool {
	m.mu.Lock()
	defer m.mu.Unlock()
	_, ok := m.active[id]
	return ok
}

func (m *TunnelManager) setError(id string, err error) {
	if err == nil {
		return
	}
	m.mu.Lock()
	m.lastErr[id] = err.Error()
	m.mu.Unlock()
}

func (m *TunnelManager) Stop(id string) {
	m.mu.Lock()
	at, ok := m.active[id]
	if ok {
		delete(m.active, id)
	}
	m.mu.Unlock()

	if ok {
		close(at.done)
		if at.listener != nil {
			_ = at.listener.Close()
		}
		if at.cleanup != nil {
			at.cleanup()
		}
	}
}

func (m *TunnelManager) StopAll() {
	m.mu.Lock()
	ids := make([]string, 0, len(m.active))
	for id := range m.active {
		ids = append(ids, id)
	}
	m.mu.Unlock()

	for _, id := range ids {
		m.Stop(id)
	}
}

func (m *TunnelManager) Start(rule model.TunnelRule, hops []Hop) error {
	m.mu.Lock()
	if _, exists := m.active[rule.ID]; exists {
		m.mu.Unlock()
		return nil
	}
	delete(m.lastErr, rule.ID)
	m.mu.Unlock()

	sshClient, cleanup, err := DialChain(hops, m.hostKeyCallback)
	if err != nil {
		m.setError(rule.ID, err)
		return err
	}

	var listener net.Listener
	switch rule.Type {
	case "local", "socks5":
		localBind := strings.TrimSpace(rule.LocalHost)
		if localBind == "" {
			localBind = "127.0.0.1"
		}
		listener, err = net.Listen("tcp", net.JoinHostPort(localBind, strconv.Itoa(rule.LocalPort)))
		if err != nil {
			cleanup()
			wrapped := fmt.Errorf("local listen failed: %w", err)
			m.setError(rule.ID, wrapped)
			return wrapped
		}

	case "remote":
		remoteBind := strings.TrimSpace(rule.RemoteHost)
		if remoteBind == "" {
			remoteBind = "127.0.0.1"
		}
		listener, err = sshClient.Listen("tcp", net.JoinHostPort(remoteBind, strconv.Itoa(rule.RemotePort)))
		if err != nil {
			cleanup()
			wrapped := fmt.Errorf("remote listen failed on %s:%d: %w", remoteBind, rule.RemotePort, err)
			m.setError(rule.ID, wrapped)
			return wrapped
		}

	default:
		cleanup()
		wrapped := fmt.Errorf("unsupported tunnel type %q", rule.Type)
		m.setError(rule.ID, wrapped)
		return wrapped
	}

	at := &activeTunnel{
		rule:      rule,
		sshClient: sshClient,
		listener:  listener,
		cleanup:   cleanup,
		done:      make(chan struct{}),
	}

	m.mu.Lock()
	if _, exists := m.active[rule.ID]; exists {
		m.mu.Unlock()
		_ = listener.Close()
		cleanup()
		return nil
	}
	m.active[rule.ID] = at
	m.mu.Unlock()

	go m.keepaliveLoop(at)
	go m.acceptLoop(at)
	return nil
}

func (m *TunnelManager) keepaliveLoop(at *activeTunnel) {
	ticker := time.NewTicker(30 * time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-at.done:
			return
		case <-ticker.C:
			_, _, err := at.sshClient.SendRequest("keepalive@openssh.com", true, nil)
			if err != nil {
				m.setError(at.rule.ID, err)
				m.Stop(at.rule.ID)
				return
			}
		}
	}
}

func (m *TunnelManager) acceptLoop(at *activeTunnel) {
	defer m.Stop(at.rule.ID)
	for {
		conn, err := at.listener.Accept()
		if err != nil {
			return
		}
		switch at.rule.Type {
		case "local":
			go handleLocalForward(conn, at.sshClient, at.rule.RemoteHost, at.rule.RemotePort)
		case "socks5":
			go handleSocks5Forward(conn, at.sshClient)
		case "remote":
			localHost := strings.TrimSpace(at.rule.LocalHost)
			if localHost == "" {
				localHost = "127.0.0.1"
			}
			go handleRemoteForward(conn, localHost, at.rule.LocalPort)
		}
	}
}

func handleLocalForward(localConn net.Conn, client *gossh.Client, remoteHost string, remotePort int) {
	defer localConn.Close()
	remoteConn, err := client.Dial("tcp", net.JoinHostPort(remoteHost, strconv.Itoa(remotePort)))
	if err != nil {
		return
	}
	defer remoteConn.Close()
	bridgeConns(localConn, remoteConn)
}

func handleRemoteForward(remoteConn net.Conn, localHost string, localPort int) {
	defer remoteConn.Close()
	localConn, err := net.DialTimeout("tcp", net.JoinHostPort(localHost, strconv.Itoa(localPort)), 10*time.Second)
	if err != nil {
		return
	}
	defer localConn.Close()
	bridgeConns(remoteConn, localConn)
}

func handleSocks5Forward(clientConn net.Conn, sshClient *gossh.Client) {
	defer clientConn.Close()

	header := make([]byte, 2)
	if _, err := io.ReadFull(clientConn, header); err != nil || header[0] != 0x05 {
		return
	}
	methods := make([]byte, int(header[1]))
	if _, err := io.ReadFull(clientConn, methods); err != nil {
		return
	}
	if _, err := clientConn.Write([]byte{0x05, 0x00}); err != nil {
		return
	}

	req := make([]byte, 4)
	if _, err := io.ReadFull(clientConn, req); err != nil || req[0] != 0x05 || req[1] != 0x01 {
		_, _ = clientConn.Write([]byte{0x05, 0x07, 0x00, 0x01, 0, 0, 0, 0, 0, 0})
		return
	}

	var dstHost string
	switch req[3] {
	case 0x01:
		ip := make([]byte, 4)
		if _, err := io.ReadFull(clientConn, ip); err != nil {
			return
		}
		dstHost = net.IP(ip).String()
	case 0x03:
		lenBuf := make([]byte, 1)
		if _, err := io.ReadFull(clientConn, lenBuf); err != nil {
			return
		}
		domain := make([]byte, int(lenBuf[0]))
		if _, err := io.ReadFull(clientConn, domain); err != nil {
			return
		}
		dstHost = string(domain)
	case 0x04:
		ip := make([]byte, 16)
		if _, err := io.ReadFull(clientConn, ip); err != nil {
			return
		}
		dstHost = net.IP(ip).String()
	default:
		_, _ = clientConn.Write([]byte{0x05, 0x08, 0x00, 0x01, 0, 0, 0, 0, 0, 0})
		return
	}

	portBuf := make([]byte, 2)
	if _, err := io.ReadFull(clientConn, portBuf); err != nil {
		return
	}
	dstPort := binary.BigEndian.Uint16(portBuf)

	remoteConn, err := sshClient.Dial("tcp", net.JoinHostPort(dstHost, strconv.Itoa(int(dstPort))))
	if err != nil {
		_, _ = clientConn.Write([]byte{0x05, 0x05, 0x00, 0x01, 0, 0, 0, 0, 0, 0})
		return
	}
	defer remoteConn.Close()

	if _, err := clientConn.Write([]byte{0x05, 0x00, 0x00, 0x01, 0, 0, 0, 0, 0, 0}); err != nil {
		return
	}

	bridgeConns(clientConn, remoteConn)
}

func bridgeConns(a, b net.Conn) {
	done := make(chan struct{}, 2)
	go func() {
		_, _ = io.Copy(a, b)
		done <- struct{}{}
	}()
	go func() {
		_, _ = io.Copy(b, a)
		done <- struct{}{}
	}()
	<-done
}
