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
	"runtime"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/coder/websocket"
	gossh "golang.org/x/crypto/ssh"
)

var (
	vmHostOnce sync.Once
	vmHostFlag bool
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

// IsContainerVMHost returns true when running inside a Linux hypervisor VM wrapper
// (Docker Desktop on macOS/Windows, OrbStack, Colima, Rancher Desktop, Lima, or WSL2)
// rather than directly on a native Linux host kernel.
func IsContainerVMHost() bool {
	vmHostOnce.Do(func() {
		if !IsRunningInContainer() {
			return
		}
		// Check for macOS / Windows host mounts exposed by Docker Desktop, OrbStack, Colima, or WSL2
		hostMounts := []string{
			"/proc/1/root/host_mnt/Users",
			"/proc/1/root/host_mnt/c",
			"/proc/1/root/Users",
			"/host_mnt/Users",
			"/host_mnt/c",
		}
		for _, m := range hostMounts {
			if st, err := os.Stat(m); err == nil && st.IsDir() {
				vmHostFlag = true
				return
			}
		}

		// Inspect kernel version, OS release, and PID 1 hostname for VM signatures
		probes := []string{
			readTrimmedFile("/proc/version"),
			readTrimmedFile("/proc/1/root/etc/hostname"),
			readTrimmedFile("/proc/1/root/etc/os-release"),
			readTrimmedFile("/etc/hostname"),
		}
		combined := strings.ToLower(strings.Join(probes, " "))
		for _, sig := range []string{
			"linuxkit",
			"docker-desktop",
			"orbstack",
			"colima",
			"rancher-desktop",
			"microsoft",
			"wsl",
		} {
			if strings.Contains(combined, sig) {
				vmHostFlag = true
				return
			}
		}
	})
	return vmHostFlag
}

// DetectContainerHostOS returns "darwin", "windows", or "linux" for the underlying host OS.
func DetectContainerHostOS() string {
	if !IsRunningInContainer() {
		return runtime.GOOS
	}
	if !IsContainerVMHost() {
		return "linux"
	}
	for _, p := range []string{"/proc/1/root/host_mnt/Users", "/proc/1/root/Users", "/host_mnt/Users"} {
		if st, err := os.Stat(p); err == nil && st.IsDir() {
			return "darwin"
		}
	}
	for _, p := range []string{"/proc/1/root/host_mnt/c", "/proc/1/root/mnt/c", "/host_mnt/c"} {
		if st, err := os.Stat(p); err == nil && st.IsDir() {
			return "windows"
		}
	}
	v := strings.ToLower(readTrimmedFile("/proc/version"))
	if strings.Contains(v, "microsoft") || strings.Contains(v, "wsl") {
		return "windows"
	}
	return "darwin"
}

func readTrimmedFile(p string) string {
	b, err := os.ReadFile(p)
	if err != nil {
		return ""
	}
	return strings.TrimSpace(string(b))
}

func resolveDesktopHostUserFromMounts() string {
	userDirs := []string{
		"/proc/1/root/host_mnt/Users",
		"/proc/1/root/Users",
		"/proc/1/root/host_mnt/c/Users",
		"/proc/1/root/mnt/c/Users",
		"/host_mnt/Users",
		"/host_mnt/c/Users",
	}
	ignored := map[string]bool{
		"shared":         true,
		"guest":          true,
		"default":        true,
		"default user":   true,
		"public":         true,
		"all users":      true,
		"defaultapppool": true,
	}
	for _, dir := range userDirs {
		entries, err := os.ReadDir(dir)
		if err != nil {
			continue
		}
		for _, e := range entries {
			if !e.IsDir() {
				continue
			}
			name := e.Name()
			if strings.HasPrefix(name, ".") || ignored[strings.ToLower(name)] {
				continue
			}
			return name
		}
	}
	return ""
}

// ResolvePrimaryHostUser auto-detects the primary non-root human user across Linux, macOS, and Windows.
func ResolvePrimaryHostUser() string {
	if envUser := strings.TrimSpace(os.Getenv("HOST_SSH_USER")); envUser != "" {
		return envUser
	}

	if IsRunningInContainer() {
		if IsContainerVMHost() {
			if u := resolveDesktopHostUserFromMounts(); u != "" {
				return u
			}
		}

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
	if u := strings.TrimSpace(os.Getenv("USERNAME")); u != "" && u != "root" {
		return u
	}
	if cur, err := user.Current(); err == nil && cur.Username != "" && cur.Username != "root" {
		if idx := strings.LastIndex(cur.Username, "\\"); idx != -1 {
			return cur.Username[idx+1:]
		}
		return cur.Username
	}
	return "root"
}

// ResolveHostUserHome returns the home directory (accessible via /proc/1/root when containerized), UID, and GID.
func ResolveHostUserHome(username string) (string, int, int) {
	if username == "" {
		username = ResolvePrimaryHostUser()
	}

	if IsContainerVMHost() {
		candidates := []string{
			"/host_mnt/Users/" + username,
			"/Users/" + username,
			"/host_mnt/c/Users/" + username,
			"/mnt/c/Users/" + username,
		}
		for _, c := range candidates {
			if st, err := os.Stat(filepath.Join("/proc/1/root", filepath.FromSlash(c))); err == nil && st.IsDir() {
				return c, 0, 0
			}
			if st, err := os.Stat(filepath.FromSlash(c)); err == nil && st.IsDir() {
				return c, 0, 0
			}
		}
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

// ServeHostTerminalWS opens an interactive shell on the host laptop/workstation across Linux, macOS, and Windows.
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
	// Native binary OR native Linux Docker (e.g. Ubuntu with pid: "host") uses direct local/host PTY
	if !IsRunningInContainer() || !IsContainerVMHost() {
		ServeLocalTerminalWS(w, r, allowedOrigins, registry, onActivity)
		return
	}

	// macOS / Windows Docker Desktop, OrbStack, Colima, or WSL2 bridges via SSH to host.docker.internal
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

	host, port, username := HostTargetConfig()
	hostOS := DetectContainerHostOS()

	setupChecklist := func(reason string) string {
		if hostOS == "windows" {
			return fmt.Sprintf(
				"\r\n\x1b[31mCannot connect to Windows host (%s@%s:%d): %s\x1b[0m\r\n\r\n"+
					"\x1b[33mQuick Windows Docker Desktop checklist:\x1b[0m\r\n"+
					"  1. Enable \x1b[1mOpenSSH Server\x1b[0m in Windows Optional Features and start \x1b[36msshd\x1b[0m\r\n"+
					"  2. Add your Windows SSH key or password to the \x1b[1mNedShell Vault\x1b[0m\r\n"+
					"  3. Press \x1b[1mEnter\x1b[0m to retry\r\n",
				username, host, port, reason,
			)
		}
		return fmt.Sprintf(
			"\r\n\x1b[31mCannot connect to macOS host (%s@%s:%d): %s\x1b[0m\r\n\r\n"+
				"\x1b[33mQuick macOS Docker Desktop checklist:\x1b[0m\r\n"+
				"  1. Enable \x1b[1mSystem Settings -> General -> Sharing -> Remote Login\x1b[0m\r\n"+
				"  2. Add your Mac SSH key or password to the \x1b[1mNedShell Vault\x1b[0m (and authorize its \x1b[36m.pub\x1b[0m key in \x1b[36m~/.ssh/authorized_keys\x1b[0m)\r\n"+
				"  3. Press \x1b[1mEnter\x1b[0m to retry\r\n",
			username, host, port, reason,
		)
	}

	if buildErr != nil || len(candidateHops) == 0 {
		_ = wsConn.Write(ctx, websocket.MessageBinary, []byte(setupChecklist(fmt.Sprintf("%v", buildErr))))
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
		_ = wsConn.Write(ctx, websocket.MessageBinary, []byte(setupChecklist(fmt.Sprintf("%v", lastErr))))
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
