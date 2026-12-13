package ssh

import (
	"encoding/binary"
	"fmt"
	"io"
	"net"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/arashforoughi/NedShell/internal/model"
	gossh "golang.org/x/crypto/ssh"
)

type TunnelRuntime struct {
	Running        bool   `json:"running"`
	Reconnecting   bool   `json:"reconnecting,omitempty"`
	ReconnectCount int    `json:"reconnect_count,omitempty"`
	ActiveConns    int64  `json:"active_conns"`
	BytesTx        int64  `json:"bytes_tx"`
	BytesRx        int64  `json:"bytes_rx"`
	StartedAt      string `json:"started_at,omitempty"`
	LastError      string `json:"last_error,omitempty"`
	Error          string `json:"error,omitempty"`
}

type supervisedTunnel struct {
	mu             sync.Mutex
	rule           model.TunnelRule
	resolveHops    func() ([]Hop, error)
	stopCh         chan struct{}
	stopOnce       sync.Once
	sshClient      *gossh.Client
	listener       net.Listener
	cleanup        func()
	running        bool
	reconnecting   bool
	reconnectCount int
	startedAt      time.Time
	lastError      string
	activeConns    atomic.Int64
	bytesTx        atomic.Int64
	bytesRx        atomic.Int64
}

func (st *supervisedTunnel) requestStop() {
	st.stopOnce.Do(func() {
		close(st.stopCh)
	})
	st.mu.Lock()
	l := st.listener
	cl := st.cleanup
	st.listener = nil
	st.cleanup = nil
	st.sshClient = nil
	st.running = false
	st.reconnecting = false
	st.mu.Unlock()

	if l != nil {
		_ = l.Close()
	}
	if cl != nil {
		cl()
	}
}

func (st *supervisedTunnel) isStopped() bool {
	select {
	case <-st.stopCh:
		return true
	default:
		return false
	}
}

type TunnelManager struct {
	mu              sync.Mutex
	bindAddr        string
	tunnels         map[string]*supervisedTunnel
	lastErr         map[string]string
	hostKeyCallback gossh.HostKeyCallback
}

func NewTunnelManager(bindAddr string, hostKeyCallback gossh.HostKeyCallback) *TunnelManager {
	return &TunnelManager{
		bindAddr:        strings.TrimSpace(bindAddr),
		tunnels:         make(map[string]*supervisedTunnel),
		lastErr:         make(map[string]string),
		hostKeyCallback: hostKeyCallback,
	}
}

func (m *TunnelManager) Status(id string) TunnelRuntime {
	m.mu.Lock()
	st, ok := m.tunnels[id]
	fallbackErr := m.lastErr[id]
	m.mu.Unlock()

	if !ok {
		return TunnelRuntime{
			Running:   false,
			LastError: fallbackErr,
			Error:     fallbackErr,
		}
	}

	st.mu.Lock()
	rt := TunnelRuntime{
		Running:        st.running,
		Reconnecting:   st.reconnecting,
		ReconnectCount: st.reconnectCount,
		ActiveConns:    st.activeConns.Load(),
		BytesTx:        st.bytesTx.Load(),
		BytesRx:        st.bytesRx.Load(),
		LastError:      st.lastError,
		Error:          st.lastError,
	}
	if !st.startedAt.IsZero() && st.running {
		rt.StartedAt = st.startedAt.UTC().Format(time.RFC3339)
	}
	st.mu.Unlock()
	return rt
}

func (m *TunnelManager) IsRunning(id string) bool {
	m.mu.Lock()
	st, ok := m.tunnels[id]
	m.mu.Unlock()
	if !ok {
		return false
	}
	st.mu.Lock()
	active := st.running || st.reconnecting
	st.mu.Unlock()
	return active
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
	st, ok := m.tunnels[id]
	if ok {
		delete(m.tunnels, id)
	}
	m.mu.Unlock()

	if ok {
		st.requestStop()
	}
}

func (m *TunnelManager) StopAll() {
	m.mu.Lock()
	list := make([]*supervisedTunnel, 0, len(m.tunnels))
	for id, st := range m.tunnels {
		list = append(list, st)
		delete(m.tunnels, id)
	}
	m.mu.Unlock()

	for _, st := range list {
		st.requestStop()
	}
}

func (m *TunnelManager) Start(rule model.TunnelRule, hops []Hop) error {
	return m.StartSupervised(rule, func() ([]Hop, error) {
		return hops, nil
	})
}

func (m *TunnelManager) StartSupervised(rule model.TunnelRule, resolveHops func() ([]Hop, error)) error {
	m.mu.Lock()
	if existing, exists := m.tunnels[rule.ID]; exists {
		existing.mu.Lock()
		active := existing.running || existing.reconnecting
		existing.mu.Unlock()
		if active {
			m.mu.Unlock()
			return nil
		}
		delete(m.tunnels, rule.ID)
	}
	delete(m.lastErr, rule.ID)
	m.mu.Unlock()

	st := &supervisedTunnel{
		rule:        rule,
		resolveHops: resolveHops,
		stopCh:      make(chan struct{}),
	}

	if err := m.establish(st); err != nil {
		m.setError(rule.ID, err)
		return err
	}

	m.mu.Lock()
	if _, exists := m.tunnels[rule.ID]; exists {
		m.mu.Unlock()
		st.requestStop()
		return nil
	}
	m.tunnels[rule.ID] = st
	m.mu.Unlock()

	go m.superviseLoop(st)
	return nil
}

func (m *TunnelManager) establish(st *supervisedTunnel) error {
	hops, err := st.resolveHops()
	if err != nil {
		return err
	}

	sshClient, cleanup, err := DialChain(hops, m.hostKeyCallback)
	if err != nil {
		return err
	}

	var listener net.Listener
	switch st.rule.Type {
	case "local", "socks5":
		localBind := strings.TrimSpace(st.rule.LocalHost)
		if localBind == "" {
			localBind = "127.0.0.1"
		}
		if m.bindAddr != "" && (localBind == "127.0.0.1" || localBind == "localhost") {
			localBind = m.bindAddr
		}
		listener, err = net.Listen("tcp", net.JoinHostPort(localBind, strconv.Itoa(st.rule.LocalPort)))
		if err != nil {
			cleanup()
			return fmt.Errorf("local listen failed on %s:%d: %w", localBind, st.rule.LocalPort, err)
		}

	case "remote":
		remoteBind := strings.TrimSpace(st.rule.RemoteHost)
		if remoteBind == "" {
			remoteBind = "127.0.0.1"
		}
		listener, err = sshClient.Listen("tcp", net.JoinHostPort(remoteBind, strconv.Itoa(st.rule.RemotePort)))
		if err != nil {
			cleanup()
			return fmt.Errorf("remote listen failed on %s:%d: %w", remoteBind, st.rule.RemotePort, err)
		}

	default:
		cleanup()
		return fmt.Errorf("unsupported tunnel type %q", st.rule.Type)
	}

	if st.isStopped() {
		_ = listener.Close()
		cleanup()
		return fmt.Errorf("tunnel stopped")
	}

	st.mu.Lock()
	st.sshClient = sshClient
	st.listener = listener
	st.cleanup = cleanup
	st.running = true
	st.reconnecting = false
	st.startedAt = time.Now()
	st.lastError = ""
	st.mu.Unlock()

	m.mu.Lock()
	delete(m.lastErr, st.rule.ID)
	m.mu.Unlock()

	return nil
}

func (m *TunnelManager) superviseLoop(st *supervisedTunnel) {
	backoff := 2 * time.Second
	const maxBackoff = 30 * time.Second

	for {
		st.mu.Lock()
		sshClient := st.sshClient
		listener := st.listener
		cleanup := st.cleanup
		st.mu.Unlock()

		sessionDone := make(chan struct{})
		errCh := make(chan error, 3)

		// 1. Accept incoming forwarded connections
		go func() {
			for {
				conn, err := listener.Accept()
				if err != nil {
					select {
					case errCh <- err:
					default:
					}
					return
				}
				switch st.rule.Type {
				case "local":
					go handleLocalForward(st, conn, sshClient, st.rule.RemoteHost, st.rule.RemotePort)
				case "socks5":
					go handleSocks5Forward(st, conn, sshClient)
				case "remote":
					localHost := strings.TrimSpace(st.rule.LocalHost)
					if localHost == "" {
						localHost = "127.0.0.1"
					}
					go handleRemoteForward(st, conn, localHost, st.rule.LocalPort)
				}
			}
		}()

		// 2. Watch SSH transport EOF / network drop immediately
		go func() {
			err := sshClient.Wait()
			if err == nil {
				err = fmt.Errorf("upstream SSH connection closed")
			}
			select {
			case errCh <- err:
			default:
			}
		}()

		// 3. Periodic SSH keepalive probe
		go func() {
			ticker := time.NewTicker(20 * time.Second)
			defer ticker.Stop()
			for {
				select {
				case <-sessionDone:
					return
				case <-st.stopCh:
					return
				case <-ticker.C:
					_, _, err := sshClient.SendRequest("keepalive@openssh.com", true, nil)
					if err != nil {
						select {
						case errCh <- fmt.Errorf("keepalive failed: %w", err):
						default:
						}
						return
					}
				}
			}
		}()

		var disconnectErr error
		select {
		case <-st.stopCh:
			close(sessionDone)
			return
		case disconnectErr = <-errCh:
			close(sessionDone)
		}

		if listener != nil {
			_ = listener.Close()
		}
		if cleanup != nil {
			cleanup()
		}

		if st.isStopped() {
			return
		}

		errMsg := "connection lost"
		if disconnectErr != nil {
			errMsg = disconnectErr.Error()
		}

		if !st.rule.AutoReconnect {
			st.mu.Lock()
			st.running = false
			st.reconnecting = false
			st.lastError = errMsg
			st.sshClient = nil
			st.listener = nil
			st.cleanup = nil
			st.mu.Unlock()

			m.mu.Lock()
			m.lastErr[st.rule.ID] = errMsg
			if m.tunnels[st.rule.ID] == st {
				delete(m.tunnels, st.rule.ID)
			}
			m.mu.Unlock()
			return
		}

		st.mu.Lock()
		st.running = false
		st.reconnecting = true
		st.lastError = errMsg
		st.sshClient = nil
		st.listener = nil
		st.cleanup = nil
		st.mu.Unlock()

		m.mu.Lock()
		m.lastErr[st.rule.ID] = errMsg
		m.mu.Unlock()

		// Exponential backoff reconnect loop until Stop() is called or connection recovers
		for {
			select {
			case <-st.stopCh:
				return
			case <-time.After(backoff):
			}

			if err := m.establish(st); err != nil {
				st.mu.Lock()
				st.lastError = err.Error()
				st.mu.Unlock()
				m.setError(st.rule.ID, err)

				backoff *= 2
				if backoff > maxBackoff {
					backoff = maxBackoff
				}
				continue
			}

			st.mu.Lock()
			st.reconnectCount++
			st.mu.Unlock()
			backoff = 2 * time.Second
			break
		}
	}
}

func handleLocalForward(st *supervisedTunnel, localConn net.Conn, client *gossh.Client, remoteHost string, remotePort int) {
	defer localConn.Close()
	st.activeConns.Add(1)
	defer st.activeConns.Add(-1)

	remoteConn, err := client.Dial("tcp", net.JoinHostPort(remoteHost, strconv.Itoa(remotePort)))
	if err != nil {
		return
	}
	defer remoteConn.Close()
	bridgeConns(localConn, remoteConn, &st.bytesTx, &st.bytesRx)
}

func handleRemoteForward(st *supervisedTunnel, remoteConn net.Conn, localHost string, localPort int) {
	defer remoteConn.Close()
	st.activeConns.Add(1)
	defer st.activeConns.Add(-1)

	localConn, err := net.DialTimeout("tcp", net.JoinHostPort(localHost, strconv.Itoa(localPort)), 10*time.Second)
	if err != nil {
		return
	}
	defer localConn.Close()
	bridgeConns(remoteConn, localConn, &st.bytesRx, &st.bytesTx)
}

func handleSocks5Forward(st *supervisedTunnel, clientConn net.Conn, sshClient *gossh.Client) {
	defer clientConn.Close()
	st.activeConns.Add(1)
	defer st.activeConns.Add(-1)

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

	bridgeConns(clientConn, remoteConn, &st.bytesTx, &st.bytesRx)
}

type atomicCountWriter struct {
	w       io.Writer
	counter *atomic.Int64
}

func (c atomicCountWriter) Write(p []byte) (int, error) {
	n, err := c.w.Write(p)
	if n > 0 && c.counter != nil {
		c.counter.Add(int64(n))
	}
	return n, err
}

func bridgeConns(clientConn, remoteConn net.Conn, txCounter, rxCounter *atomic.Int64) {
	done := make(chan struct{}, 2)
	go func() {
		_, _ = io.Copy(atomicCountWriter{w: remoteConn, counter: txCounter}, clientConn)
		done <- struct{}{}
	}()
	go func() {
		_, _ = io.Copy(atomicCountWriter{w: clientConn, counter: rxCounter}, remoteConn)
		done <- struct{}{}
	}()
	<-done
}
