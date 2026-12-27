package ssh

import (
	"bytes"
	"fmt"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"time"
)

type RDPStatus struct {
	GuacdReachable    bool     `json:"guacd_reachable"`
	GuacdAddress      string   `json:"guacd_address"`
	GuacdInstalled    bool     `json:"guacd_installed"`
	GuacdPath         string   `json:"guacd_path,omitempty"`
	GuacdManagedByApp bool     `json:"guacd_managed_by_app"`
	DockerAvailable   bool     `json:"docker_available"`
	Platform          string   `json:"platform"`
	NativeClients     []string `json:"native_clients"`
	PreferredNative   string   `json:"preferred_native,omitempty"`
	InstallHint       string   `json:"install_hint"`
	DockerCommand     string   `json:"docker_command"`
	InContainer       bool     `json:"in_container"`
}

var (
	managedGuacdMu  sync.Mutex
	managedGuacdCmd *exec.Cmd
)

// GuacdAddresses returns candidate guacd TCP addresses, preferring NEDSHELL_GUACD_ADDR
// or falling back across both IPv4 and IPv6 loopback (Linux guacd often binds ::1).
func GuacdAddresses() []string {
	if addr := strings.TrimSpace(os.Getenv("NEDSHELL_GUACD_ADDR")); addr != "" {
		return []string{addr}
	}
	return []string{"127.0.0.1:4822", "[::1]:4822"}
}

// DialGuacd tries all candidate guacd addresses and returns the first live connection.
func DialGuacd(timeout time.Duration) (net.Conn, string, error) {
	addrs := GuacdAddresses()
	var lastErr error
	for _, addr := range addrs {
		conn, err := net.DialTimeout("tcp", addr, timeout)
		if err == nil {
			return conn, addr, nil
		}
		lastErr = err
	}
	return nil, addrs[0], lastErr
}

func findGuacdBinary() string {
	if p, err := exec.LookPath("guacd"); err == nil && p != "" {
		return p
	}
	if runtime.GOOS != "windows" {
		for _, candidate := range []string{
			"/usr/sbin/guacd",
			"/usr/local/sbin/guacd",
			"/opt/homebrew/sbin/guacd",
		} {
			if info, err := os.Stat(candidate); err == nil && !info.IsDir() {
				return candidate
			}
		}
	}
	return ""
}

func detectLinuxGuacdInstallHint() string {
	data, err := os.ReadFile("/etc/os-release")
	if err == nil {
		lower := strings.ToLower(string(data))
		switch {
		case strings.Contains(lower, "ubuntu") || strings.Contains(lower, "debian") || strings.Contains(lower, "pop") || strings.Contains(lower, "mint"):
			return "sudo apt update && sudo apt install -y guacd && sudo systemctl enable --now guacd"
		case strings.Contains(lower, "fedora") || strings.Contains(lower, "rhel") || strings.Contains(lower, "centos") || strings.Contains(lower, "rocky") || strings.Contains(lower, "alma"):
			return "sudo dnf install -y guacd && sudo systemctl enable --now guacd"
		case strings.Contains(lower, "arch") || strings.Contains(lower, "manjaro") || strings.Contains(lower, "endeavour"):
			return "sudo pacman -S --needed guacamole-server && sudo systemctl enable --now guacd"
		case strings.Contains(lower, "opensuse") || strings.Contains(lower, "suse"):
			return "sudo zypper install -y guacd && sudo systemctl enable --now guacd"
		}
	}
	return "Install guacd (guacamole-server) via your distro package manager or run the Docker command below."
}

// DetectNativeRDPClients lists installed native RDP desktop clients on the local host.
func DetectNativeRDPClients() []string {
	if IsRunningInContainer() {
		return nil
	}
	var found []string
	switch runtime.GOOS {
	case "linux":
		for _, bin := range []string{"remmina", "xfreerdp3", "xfreerdp", "wlfreerdp", "krdc", "rdesktop"} {
			if _, err := exec.LookPath(bin); err == nil {
				found = append(found, bin)
			}
		}
	case "darwin":
		if _, err := os.Stat("/Applications/Windows App.app"); err == nil {
			found = append(found, "Windows App")
		}
		if _, err := os.Stat("/Applications/Microsoft Remote Desktop.app"); err == nil {
			found = append(found, "Microsoft Remote Desktop")
		}
		for _, bin := range []string{"xfreerdp3", "xfreerdp"} {
			if _, err := exec.LookPath(bin); err == nil {
				found = append(found, bin)
			}
		}
	case "windows":
		if _, err := exec.LookPath("mstsc.exe"); err == nil {
			found = append(found, "mstsc.exe")
		} else {
			found = append(found, "mstsc.exe")
		}
	}
	return found
}

// GetRDPStatus inspects guacd reachability, local install availability, Docker, and native clients.
func GetRDPStatus() RDPStatus {
	conn, addr, err := DialGuacd(800 * time.Millisecond)
	reachable := err == nil
	if conn != nil {
		_ = conn.Close()
	}

	guacdPath := findGuacdBinary()
	_, dockerErr := exec.LookPath("docker")
	nativeClients := DetectNativeRDPClients()
	preferred := ""
	if len(nativeClients) > 0 {
		preferred = nativeClients[0]
	}

	managedGuacdMu.Lock()
	managed := managedGuacdCmd != nil
	managedGuacdMu.Unlock()

	var installHint string
	switch runtime.GOOS {
	case "linux":
		installHint = detectLinuxGuacdInstallHint()
	case "darwin":
		installHint = "brew install guacamole-server"
	case "windows":
		installHint = "Run guacd via Docker Desktop below, or launch directly with mstsc.exe."
	default:
		installHint = "Install guacamole-server (guacd) or run the Docker container below."
	}

	return RDPStatus{
		GuacdReachable:    reachable,
		GuacdAddress:      addr,
		GuacdInstalled:    guacdPath != "",
		GuacdPath:         guacdPath,
		GuacdManagedByApp: managed,
		DockerAvailable:   dockerErr == nil,
		Platform:          runtime.GOOS,
		NativeClients:     nativeClients,
		PreferredNative:   preferred,
		InstallHint:       installHint,
		DockerCommand:     "docker run -d --name nedshell-guacd --restart unless-stopped -p 127.0.0.1:4822:4822 guacamole/guacd",
		InContainer:       IsRunningInContainer(),
	}
}

// StartLocalGuacd starts a local guacd process on 127.0.0.1:4822 if installed and not already running.
func StartLocalGuacd() (RDPStatus, error) {
	status := GetRDPStatus()
	if status.GuacdReachable {
		return status, nil
	}

	binPath := findGuacdBinary()
	if binPath == "" {
		return status, fmt.Errorf("guacd binary not found on this machine; install guacd or start it with Docker")
	}

	managedGuacdMu.Lock()
	if managedGuacdCmd != nil {
		managedGuacdMu.Unlock()
		for i := 0; i < 12; i++ {
			time.Sleep(250 * time.Millisecond)
			if s := GetRDPStatus(); s.GuacdReachable {
				return s, nil
			}
		}
		return GetRDPStatus(), fmt.Errorf("guacd is starting but not yet accepting connections on 127.0.0.1:4822")
	}

	cmd := exec.Command(binPath, "-b", "127.0.0.1", "-l", "4822", "-f")
	var stderrBuf bytes.Buffer
	cmd.Stderr = &stderrBuf
	if err := cmd.Start(); err != nil {
		managedGuacdMu.Unlock()
		return status, fmt.Errorf("failed to start %s: %w", binPath, err)
	}
	managedGuacdCmd = cmd
	managedGuacdMu.Unlock()

	go func(c *exec.Cmd) {
		_ = c.Wait()
		managedGuacdMu.Lock()
		if managedGuacdCmd == c {
			managedGuacdCmd = nil
		}
		managedGuacdMu.Unlock()
	}(cmd)

	for i := 0; i < 20; i++ {
		time.Sleep(250 * time.Millisecond)
		if s := GetRDPStatus(); s.GuacdReachable {
			return s, nil
		}
	}

	errDetail := strings.TrimSpace(stderrBuf.String())
	if errDetail != "" {
		return GetRDPStatus(), fmt.Errorf("guacd did not become reachable on 127.0.0.1:4822: %s", errDetail)
	}
	return GetRDPStatus(), fmt.Errorf("guacd started (%s) but 127.0.0.1:4822 did not respond in time", binPath)
}

func sanitizeRDPFilename(name string) string {
	var b strings.Builder
	for _, r := range name {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '-' || r == '_' || r == '.' {
			b.WriteRune(r)
		} else if r == ' ' || r == ':' {
			b.WriteByte('_')
		}
	}
	out := strings.Trim(b.String(), "._-")
	if out == "" {
		out = "session"
	}
	return out + ".rdp"
}

// BuildRDPFile generates a standard .rdp connection file for native RDP clients.
func BuildRDPFile(params RDPConnectParams, label string) (string, string) {
	port := params.Port
	if port <= 0 || port > 65535 {
		port = 3389
	}
	address := params.Host
	if port != 3389 {
		address = fmt.Sprintf("%s:%d", params.Host, port)
	}
	user := strings.TrimSpace(params.Username)
	domain := strings.TrimSpace(params.Domain)
	if domain != "" && user != "" && !strings.Contains(user, `\`) && !strings.Contains(user, "@") {
		user = domain + `\` + user
	}
	authLevel := 2
	if params.IgnoreCert {
		authLevel = 0
	}

	lines := []string{
		fmt.Sprintf("full address:s:%s", address),
		"screen mode id:i:2",
		"smart sizing:i:1",
		"dynamic resolution:i:1",
		"redirectclipboard:i:1",
		"prompt for credentials:i:1",
		fmt.Sprintf("authentication level:i:%d", authLevel),
	}
	if user != "" {
		lines = append(lines, fmt.Sprintf("username:s:%s", user))
	}

	filename := sanitizeRDPFilename(label)
	if filename == "session.rdp" && params.Host != "" {
		filename = sanitizeRDPFilename(params.Host)
	}
	return filename, strings.Join(lines, "\r\n") + "\r\n"
}

// LaunchNativeRDP opens the RDP session in a detected local desktop RDP client.
func LaunchNativeRDP(params RDPConnectParams, label string, requestedClient string) (string, error) {
	if IsRunningInContainer() {
		return "", fmt.Errorf("native RDP launch is unavailable inside Docker; download the .rdp file instead")
	}
	if len(params.JumpHops) > 0 {
		return "", fmt.Errorf("this session uses an SSH jump host; start guacd for tunneled Web RDP or create an SSH port forward to use a native client")
	}

	port := params.Port
	if port <= 0 || port > 65535 {
		port = 3389
	}
	clients := DetectNativeRDPClients()
	if len(clients) == 0 {
		return "", fmt.Errorf("no native RDP client found (install remmina or freerdp on Linux, Windows App on macOS, or use mstsc.exe on Windows)")
	}

	chosen := clients[0]
	if req := strings.TrimSpace(requestedClient); req != "" {
		for _, c := range clients {
			if c == req {
				chosen = c
				break
			}
		}
	}

	writeTempRDP := func() (string, error) {
		_, content := BuildRDPFile(params, label)
		tmpPath := filepath.Join(os.TempDir(), fmt.Sprintf("nedshell-rdp-%d.rdp", time.Now().UnixNano()))
		if err := os.WriteFile(tmpPath, []byte(content), 0o600); err != nil {
			return "", err
		}
		time.AfterFunc(45*time.Second, func() {
			_ = os.Remove(tmpPath)
		})
		return tmpPath, nil
	}

	var cmd *exec.Cmd
	switch chosen {
	case "remmina":
		tmpPath, err := writeTempRDP()
		if err != nil {
			return chosen, err
		}
		cmd = exec.Command("remmina", "-c", tmpPath)

	case "xfreerdp3", "xfreerdp", "wlfreerdp":
		args := []string{
			fmt.Sprintf("/v:%s:%d", params.Host, port),
			"+clipboard",
			"/dynamic-resolution",
		}
		if params.IgnoreCert {
			args = append(args, "/cert:ignore")
		}
		if u := strings.TrimSpace(params.Username); u != "" {
			args = append(args, "/u:"+u)
		}
		if d := strings.TrimSpace(params.Domain); d != "" {
			args = append(args, "/d:"+d)
		}
		if params.Password != "" {
			args = append(args, "/p:"+params.Password)
		}
		cmd = exec.Command(chosen, args...)

	case "krdc":
		target := fmt.Sprintf("rdp://%s:%d", params.Host, port)
		if u := strings.TrimSpace(params.Username); u != "" {
			target = fmt.Sprintf("rdp://%s@%s:%d", u, params.Host, port)
		}
		cmd = exec.Command("krdc", target)

	case "rdesktop":
		args := []string{}
		if u := strings.TrimSpace(params.Username); u != "" {
			args = append(args, "-u", u)
		}
		if d := strings.TrimSpace(params.Domain); d != "" {
			args = append(args, "-d", d)
		}
		if params.Password != "" {
			args = append(args, "-p", params.Password)
		}
		args = append(args, fmt.Sprintf("%s:%d", params.Host, port))
		cmd = exec.Command("rdesktop", args...)

	case "Windows App", "Microsoft Remote Desktop":
		tmpPath, err := writeTempRDP()
		if err != nil {
			return chosen, err
		}
		cmd = exec.Command("open", "-a", chosen, tmpPath)

	case "mstsc.exe":
		tmpPath, err := writeTempRDP()
		if err != nil {
			return chosen, err
		}
		cmd = exec.Command("mstsc.exe", tmpPath)

	default:
		return chosen, fmt.Errorf("unsupported native RDP client: %s", chosen)
	}

	if err := cmd.Start(); err != nil {
		return chosen, fmt.Errorf("failed to launch %s: %w", chosen, err)
	}
	go func(c *exec.Cmd) {
		_ = c.Wait()
	}(cmd)

	return chosen, nil
}
