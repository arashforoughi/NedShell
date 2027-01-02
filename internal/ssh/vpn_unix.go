//go:build linux || darwin

package ssh

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"os/exec"
	"os/user"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
	"sync"
	"syscall"
	"time"

	gossh "golang.org/x/crypto/ssh"
	"golang.org/x/crypto/ssh/agent"
)

const maxVPNLogEntries = 250

type vpnRuntime struct {
	cmd             *exec.Cmd
	doneCh          chan struct{}
	cancelAgent     func()
	tempDir         string
	sudoAskpassPath string
	stopping        bool
}

// VPNManager supervises a local sshuttle VPN process on Linux and macOS.
type VPNManager struct {
	mu                sync.Mutex
	state             string
	activeProfileID   string
	activeProfileName string
	activeSessionID   string
	resolvedRoute     string
	subnets           []string
	excludeIPs        []string
	dns               bool
	compression       bool
	commandPreview    string
	startedAt         time.Time
	lastError         string
	logs              []VPNLogEntry
	rt                *vpnRuntime
}

func NewVPNManager() *VPNManager {
	return &VPNManager{
		state: "stopped",
		logs:  make([]VPNLogEntry, 0, 64),
	}
}

func currentUsername() string {
	if u, err := user.Current(); err == nil && u.Username != "" {
		return u.Username
	}
	if v := os.Getenv("USER"); v != "" {
		return v
	}
	return "user"
}

func checkPasswordlessSudo() bool {
	if os.Geteuid() == 0 {
		return true
	}
	sudoBin, err := exec.LookPath("sudo")
	if err != nil {
		return false
	}
	ctx, cancel := context.WithTimeout(context.Background(), 1200*time.Millisecond)
	defer cancel()
	return exec.CommandContext(ctx, sudoBin, "-n", "true").Run() == nil
}

func (m *VPNManager) appendLogLocked(level, msg string) {
	msg = strings.TrimSpace(msg)
	if msg == "" {
		return
	}
	entry := VPNLogEntry{
		TS:      time.Now().Format("15:04:05"),
		Level:   level,
		Message: msg,
	}
	m.logs = append(m.logs, entry)
	if len(m.logs) > maxVPNLogEntries {
		m.logs = m.logs[len(m.logs)-maxVPNLogEntries:]
	}
}

func (m *VPNManager) Status() VPNStatus {
	inContainer := vpnInContainer()
	binPath, err := exec.LookPath("sshuttle")
	installed := err == nil && binPath != ""
	uname := currentUsername()

	installHint := "sudo apt update && sudo apt install -y sshuttle"
	if runtime.GOOS == "darwin" {
		installHint = "brew install sshuttle"
	}
	sudoersHint := fmt.Sprintf("sshuttle --sudoers --sudoers-user %s", uname)

	m.mu.Lock()
	defer m.mu.Unlock()

	logsCopy := make([]VPNLogEntry, len(m.logs))
	copy(logsCopy, m.logs)

	started := ""
	if !m.startedAt.IsZero() && (m.state == "connecting" || m.state == "connected") {
		started = m.startedAt.UTC().Format(time.RFC3339)
	}

	return VPNStatus{
		Platform:          runtime.GOOS,
		Supported:         !inContainer,
		Installed:         installed,
		BinaryPath:        binPath,
		InContainer:       inContainer,
		CurrentUser:       uname,
		PasswordlessSudo:  checkPasswordlessSudo(),
		InstallHint:       installHint,
		SudoersHint:       sudoersHint,
		State:             m.state,
		ActiveProfileID:   m.activeProfileID,
		ActiveProfileName: m.activeProfileName,
		ActiveSessionID:   m.activeSessionID,
		ResolvedRoute:     m.resolvedRoute,
		Subnets:           append([]string(nil), m.subnets...),
		ExcludeIPs:        append([]string(nil), m.excludeIPs...),
		DNS:               m.dns,
		Compression:       m.compression,
		CommandPreview:    m.commandPreview,
		StartedAt:         started,
		Error:             m.lastError,
		Logs:              logsCopy,
	}
}

func formatSSHJumpTarget(h Hop) string {
	host := strings.TrimSpace(h.Host)
	if strings.Contains(host, ":") && !strings.HasPrefix(host, "[") {
		host = "[" + host + "]"
	}
	prefix := ""
	if strings.TrimSpace(h.Username) != "" {
		prefix = strings.TrimSpace(h.Username) + "@"
	}
	port := h.Port
	if port <= 0 || port == 22 {
		return prefix + host
	}
	return fmt.Sprintf("%s%s:%d", prefix, host, port)
}

func createVPNTempDir() (string, error) {
	base := os.Getenv("XDG_RUNTIME_DIR")
	if base != "" {
		if st, err := os.Stat(base); err != nil || !st.IsDir() {
			base = ""
		}
	}
	dir, err := os.MkdirTemp(base, "nedshell-vpn-*")
	if err != nil {
		return "", err
	}
	_ = os.Chmod(dir, 0700)
	return dir, nil
}

func startEphemeralAgent(tempDir string, hops []Hop) (string, func(), int, error) {
	keyring := agent.NewKeyring()
	loaded := 0
	seen := make(map[string]bool)

	for _, h := range hops {
		if len(h.PrivateKey) == 0 {
			continue
		}
		keySig := string(h.PrivateKey)
		if seen[keySig] {
			continue
		}
		seen[keySig] = true

		var rawKey any
		var err error
		if len(h.Passphrase) > 0 {
			rawKey, err = gossh.ParseRawPrivateKeyWithPassphrase(h.PrivateKey, h.Passphrase)
		} else {
			rawKey, err = gossh.ParseRawPrivateKey(h.PrivateKey)
		}
		if err != nil {
			return "", nil, 0, fmt.Errorf("parse private key for %s: %w", formatHopLabel(h), err)
		}
		if err := keyring.Add(agent.AddedKey{
			PrivateKey: rawKey,
			Comment:    formatHopLabel(h),
		}); err != nil {
			return "", nil, 0, fmt.Errorf("load key into ephemeral agent: %w", err)
		}
		loaded++
	}

	if loaded == 0 {
		return "", func() {}, 0, nil
	}

	sockPath := filepath.Join(tempDir, "agent.sock")
	ln, err := net.Listen("unix", sockPath)
	if err != nil {
		return "", nil, 0, fmt.Errorf("create ephemeral ssh-agent socket: %w", err)
	}
	_ = os.Chmod(sockPath, 0600)

	go func() {
		for {
			conn, err := ln.Accept()
			if err != nil {
				return
			}
			go func(c net.Conn) {
				defer c.Close()
				_ = agent.ServeAgent(keyring, c)
			}(conn)
		}
	}()

	stop := func() {
		_ = ln.Close()
		_ = os.Remove(sockPath)
	}
	return sockPath, stop, loaded, nil
}

func writeSSHAskpassScript(tempDir string, hops []Hop) (string, bool, error) {
	type hopPass struct {
		host string
		user string
		pass string
	}
	var entries []hopPass
	for _, h := range hops {
		if h.Password != "" {
			entries = append(entries, hopPass{
				host: strings.TrimSpace(h.Host),
				user: strings.TrimSpace(h.Username),
				pass: h.Password,
			})
		}
	}
	if len(entries) == 0 {
		return "", false, nil
	}

	// Match longer host strings first to avoid prefix collisions
	sort.SliceStable(entries, func(i, j int) bool {
		return len(entries[i].host) > len(entries[j].host)
	})

	var sb strings.Builder
	sb.WriteString("#!/bin/sh\n")
	sb.WriteString("PROMPT=\"$1\"\n")
	sb.WriteString("case \"$PROMPT\" in\n")
	for _, e := range entries {
		if e.host != "" {
			sb.WriteString(fmt.Sprintf("  *%s*)\n    printf '%%s\\n' %s\n    exit 0\n    ;;\n",
				e.host, vpnShellSingleQuote(e.pass)))
		}
	}
	sb.WriteString(fmt.Sprintf("  *)\n    printf '%%s\\n' %s\n    exit 0\n    ;;\n",
		vpnShellSingleQuote(entries[0].pass)))
	sb.WriteString("esac\n")

	scriptPath := filepath.Join(tempDir, "ssh-askpass.sh")
	if err := os.WriteFile(scriptPath, []byte(sb.String()), 0700); err != nil {
		return "", false, err
	}
	return scriptPath, true, nil
}

func setupSudoShim(tempDir, sudoPassword string) (sudoAskpassPath string, hasShim bool, err error) {
	if sudoPassword == "" {
		return "", false, nil
	}
	sudoBin, err := exec.LookPath("sudo")
	if err != nil {
		return "", false, errors.New("sudo binary not found in PATH")
	}

	askpassPath := filepath.Join(tempDir, "sudo-askpass.sh")
	askpassBody := fmt.Sprintf("#!/bin/sh\nprintf '%%s\\n' %s\n", vpnShellSingleQuote(sudoPassword))
	if err := os.WriteFile(askpassPath, []byte(askpassBody), 0700); err != nil {
		return "", false, err
	}

	// Validate sudo password upfront before launching sshuttle
	vctx, cancel := context.WithTimeout(context.Background(), 6*time.Second)
	defer cancel()
	vcmd := exec.CommandContext(vctx, sudoBin, "-A", "-v")
	vcmd.Env = append(os.Environ(), "SUDO_ASKPASS="+askpassPath)
	if out, verr := vcmd.CombinedOutput(); verr != nil {
		_ = os.Remove(askpassPath)
		detail := strings.TrimSpace(string(out))
		if detail == "" {
			detail = verr.Error()
		}
		return "", false, fmt.Errorf("local sudo authentication failed: %s", detail)
	}

	shimPath := filepath.Join(tempDir, "sudo")
	shimBody := fmt.Sprintf("#!/bin/sh\nexec %s -A \"$@\"\n", vpnShellSingleQuote(sudoBin))
	if err := os.WriteFile(shimPath, []byte(shimBody), 0700); err != nil {
		_ = os.Remove(askpassPath)
		return "", false, err
	}
	return askpassPath, true, nil
}

func (m *VPNManager) Start(opts VPNStartOptions, hops []Hop) error {
	if vpnInContainer() {
		return errors.New("sshuttle VPN is unavailable inside a container; run NedShell natively on Linux or macOS")
	}
	sshuttleBin, err := exec.LookPath("sshuttle")
	if err != nil {
		return errors.New("sshuttle is not installed on this machine")
	}
	if len(hops) == 0 {
		return errors.New("no SSH hops resolved for the selected session")
	}

	for _, h := range hops {
		if strings.TrimSpace(h.Host) == "" {
			return fmt.Errorf("hop %q has an empty host address", h.Name)
		}
		if err := validateVPNSafeToken("host", h.Host); err != nil {
			return err
		}
		if err := validateVPNSafeToken("username", h.Username); err != nil {
			return err
		}
	}

	subnets := make([]string, 0, len(opts.Subnets))
	for _, s := range opts.Subnets {
		s = strings.TrimSpace(s)
		if s == "" {
			continue
		}
		if err := validateVPNSafeToken("subnet", s); err != nil {
			return err
		}
		subnets = append(subnets, s)
	}
	if len(subnets) == 0 {
		subnets = []string{"0/0"}
	}

	// Always auto-exclude the first hop so sshuttle never loops its own outer SSH connection
	excludeSeen := make(map[string]bool)
	var excludes []string
	addExclude := func(raw string) error {
		raw = strings.TrimSpace(raw)
		if raw == "" || excludeSeen[raw] {
			return nil
		}
		if err := validateVPNSafeToken("exclude IP/subnet", raw); err != nil {
			return err
		}
		excludeSeen[raw] = true
		excludes = append(excludes, raw)
		return nil
	}
	if err := addExclude(hops[0].Host); err != nil {
		return err
	}
	for _, ex := range opts.ExcludeIPs {
		if err := addExclude(ex); err != nil {
			return err
		}
	}

	var extraTokens []string
	if strings.TrimSpace(opts.ExtraArgs) != "" {
		if err := validateVPNSafeToken("extra args", opts.ExtraArgs); err != nil {
			return err
		}
		extraTokens = strings.Fields(opts.ExtraArgs)
	}

	// Stop any existing VPN session cleanly first
	m.Stop()

	tempDir, err := createVPNTempDir()
	if err != nil {
		return fmt.Errorf("create temp workspace: %w", err)
	}
	cleanupOnErr := func() {
		_ = os.RemoveAll(tempDir)
	}

	sudoAskpassPath, hasSudoShim, err := setupSudoShim(tempDir, opts.SudoPassword)
	if err != nil {
		cleanupOnErr()
		return err
	}

	agentSock, stopAgent, loadedKeys, err := startEphemeralAgent(tempDir, hops)
	if err != nil {
		cleanupOnErr()
		return err
	}

	sshAskpassPath, hasSSHAskpass, err := writeSSHAskpassScript(tempDir, hops)
	if err != nil {
		stopAgent()
		cleanupOnErr()
		return fmt.Errorf("prepare ssh askpass helper: %w", err)
	}

	// Build ssh -e command string
	sshParts := []string{
		"ssh",
		"-o", "StrictHostKeyChecking=accept-new",
		"-o", "ServerAliveInterval=15",
		"-o", "ServerAliveCountMax=3",
	}
	if opts.Compression {
		sshParts = append(sshParts, "-C")
	}
	if len(hops) > 1 {
		jumpSpecs := make([]string, 0, len(hops)-1)
		for _, j := range hops[:len(hops)-1] {
			jumpSpecs = append(jumpSpecs, formatSSHJumpTarget(j))
		}
		sshParts = append(sshParts, "-J", strings.Join(jumpSpecs, ","))
	}
	sshCmdStr := strings.Join(sshParts, " ")

	targetSpec := formatSSHJumpTarget(hops[len(hops)-1])
	args := make([]string, 0, 16)
	if opts.DNS {
		args = append(args, "--dns")
	}
	args = append(args, "-r", targetSpec)
	for _, ex := range excludes {
		args = append(args, "-x", ex)
	}
	args = append(args, "-e", sshCmdStr)
	args = append(args, extraTokens...)
	args = append(args, subnets...)

	routeParts := make([]string, 0, len(hops))
	for _, h := range hops {
		routeParts = append(routeParts, formatHopLabel(h))
	}
	resolvedRoute := strings.Join(routeParts, " -> ")
	preview := "sshuttle " + strings.Join(args, " ")

	cmd := exec.Command(sshuttleBin, args...)
	env := make([]string, 0, len(os.Environ())+8)
	for _, kv := range os.Environ() {
		if strings.HasPrefix(kv, "SSH_AUTH_SOCK=") && agentSock != "" {
			continue
		}
		if strings.HasPrefix(kv, "SSH_ASKPASS=") || strings.HasPrefix(kv, "SSH_ASKPASS_REQUIRE=") {
			continue
		}
		if strings.HasPrefix(kv, "SUDO_ASKPASS=") && hasSudoShim {
			continue
		}
		if strings.HasPrefix(kv, "PATH=") && hasSudoShim {
			env = append(env, "PATH="+tempDir+":"+strings.TrimPrefix(kv, "PATH="))
			continue
		}
		env = append(env, kv)
	}
	env = append(env, "PYTHONUNBUFFERED=1")
	if agentSock != "" {
		env = append(env, "SSH_AUTH_SOCK="+agentSock)
	}
	if hasSSHAskpass {
		env = append(env, "SSH_ASKPASS="+sshAskpassPath, "SSH_ASKPASS_REQUIRE=force", "DISPLAY=:0")
	}
	if hasSudoShim {
		env = append(env, "SUDO_ASKPASS="+sudoAskpassPath)
	}
	cmd.Env = env

	stdoutPipe, err := cmd.StdoutPipe()
	if err != nil {
		stopAgent()
		cleanupOnErr()
		return err
	}
	stderrPipe, err := cmd.StderrPipe()
	if err != nil {
		stopAgent()
		cleanupOnErr()
		return err
	}

	if err := cmd.Start(); err != nil {
		stopAgent()
		cleanupOnErr()
		return fmt.Errorf("launch sshuttle: %w", err)
	}

	rt := &vpnRuntime{
		cmd:             cmd,
		doneCh:          make(chan struct{}),
		cancelAgent:     stopAgent,
		tempDir:         tempDir,
		sudoAskpassPath: sudoAskpassPath,
	}

	m.mu.Lock()
	m.rt = rt
	m.state = "connecting"
	m.activeProfileID = opts.ProfileID
	m.activeProfileName = opts.ProfileName
	m.activeSessionID = opts.SessionID
	m.resolvedRoute = resolvedRoute
	m.subnets = subnets
	m.excludeIPs = excludes
	m.dns = opts.DNS
	m.compression = opts.Compression
	m.commandPreview = preview
	m.startedAt = time.Now()
	m.lastError = ""
	m.logs = m.logs[:0]
	m.appendLogLocked("info", "Route: "+resolvedRoute)
	m.appendLogLocked("info", fmt.Sprintf("Subnets: %s | Excluded: %s | DNS: %v", strings.Join(subnets, ", "), strings.Join(excludes, ", "), opts.DNS))
	if loadedKeys > 0 {
		m.appendLogLocked("info", fmt.Sprintf("Loaded %d Vault SSH key(s) into ephemeral in-memory agent", loadedKeys))
	}
	if hasSSHAskpass {
		m.appendLogLocked("info", "Prepared ephemeral SSH askpass helper for password hop(s)")
	}
	m.appendLogLocked("info", "Starting sshuttle...")
	m.mu.Unlock()

	var wg sync.WaitGroup
	wg.Add(2)
	scanPipe := func(r io.Reader, isStderr bool) {
		defer wg.Done()
		scanner := bufio.NewScanner(r)
		scanner.Buffer(make([]byte, 0, 16*1024), 256*1024)
		for scanner.Scan() {
			line := strings.TrimSpace(scanner.Text())
			if line == "" {
				continue
			}
			low := strings.ToLower(line)
			level := "info"
			if strings.Contains(low, "connected to server") {
				level = "ok"
			} else if strings.Contains(low, "fatal") || strings.Contains(low, "error") || strings.Contains(low, "permission denied") || strings.Contains(low, "sudo: a terminal") || strings.Contains(low, "not allowed") {
				level = "error"
			} else if strings.Contains(low, "warning") || isStderr && strings.Contains(low, "warn") {
				level = "warn"
			}

			m.mu.Lock()
			if m.rt == rt {
				m.appendLogLocked(level, line)
				if strings.Contains(low, "connected to server") {
					m.state = "connected"
					m.lastError = ""
					// Erase sudo askpass file immediately once firewall is up
					if rt.sudoAskpassPath != "" {
						_ = os.Remove(rt.sudoAskpassPath)
						rt.sudoAskpassPath = ""
					}
				}
			}
			m.mu.Unlock()
		}
	}

	go scanPipe(stdoutPipe, false)
	go scanPipe(stderrPipe, true)

	go func() {
		wg.Wait()
		waitErr := cmd.Wait()

		stopAgent()
		_ = os.RemoveAll(tempDir)
		close(rt.doneCh)

		m.mu.Lock()
		defer m.mu.Unlock()
		if m.rt != rt {
			return
		}
		wasStopping := rt.stopping
		m.rt = nil
		if wasStopping {
			m.state = "stopped"
			m.lastError = ""
			m.appendLogLocked("info", "VPN disconnected and firewall rules restored")
			return
		}

		if waitErr != nil {
			errMsg := waitErr.Error()
			// Surface the most recent error line from sshuttle output if available
			for i := len(m.logs) - 1; i >= 0; i-- {
				if m.logs[i].Level == "error" {
					errMsg = m.logs[i].Message
					break
				}
			}
			if strings.Contains(strings.ToLower(errMsg), "a terminal is required") || strings.Contains(strings.ToLower(errMsg), "a password is required") {
				errMsg = "Local sudo password required — enter your laptop password when starting VPN (or run sshuttle --sudoers once)."
			}
			m.state = "error"
			m.lastError = errMsg
			m.appendLogLocked("error", "sshuttle exited: "+waitErr.Error())
		} else {
			m.state = "stopped"
			m.appendLogLocked("info", "sshuttle exited cleanly")
		}
	}()

	return nil
}

func (m *VPNManager) Stop() {
	m.mu.Lock()
	rt := m.rt
	if rt == nil {
		if m.state == "connecting" || m.state == "connected" {
			m.state = "stopped"
		}
		m.mu.Unlock()
		return
	}
	rt.stopping = true
	m.appendLogLocked("info", "Stopping sshuttle and restoring firewall rules...")
	m.mu.Unlock()

	if rt.cmd != nil && rt.cmd.Process != nil {
		_ = rt.cmd.Process.Signal(syscall.SIGTERM)
	}

	select {
	case <-rt.doneCh:
	case <-time.After(5 * time.Second):
		if rt.cmd != nil && rt.cmd.Process != nil {
			_ = rt.cmd.Process.Kill()
		}
		<-rt.doneCh
	}
}
