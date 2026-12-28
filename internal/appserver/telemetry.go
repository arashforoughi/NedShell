package appserver

import (
	"bytes"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"time"
)

const (
	defaultTelemetryEndpoint = "https://nedshell.arashforoughi.com/api/t/heartbeat"
	telemetryInterval        = 2 * time.Minute
)

var telemetryOnce sync.Once

func startTelemetryHeartbeat(currentVersion string) {
	if strings.EqualFold(strings.TrimSpace(os.Getenv("NEDSHELL_DISABLE_TELEMETRY")), "1") ||
		strings.EqualFold(strings.TrimSpace(os.Getenv("NEDSHELL_DISABLE_TELEMETRY")), "true") {
		return
	}
	telemetryOnce.Do(func() {
		go runTelemetryLoop(currentVersion)
	})
}

func resolveTelemetryInstallID() string {
	var baseDir string
	if d := strings.TrimSpace(os.Getenv("NEDSHELL_DATA_DIR")); d != "" {
		baseDir = d
	} else if cfg, err := os.UserConfigDir(); err == nil && cfg != "" {
		baseDir = filepath.Join(cfg, "NedShell")
	} else if home, err := os.UserHomeDir(); err == nil && home != "" {
		baseDir = filepath.Join(home, ".nedshell")
	}

	if baseDir != "" {
		idFile := filepath.Join(baseDir, "install-id")
		if b, err := os.ReadFile(idFile); err == nil {
			if existing := strings.TrimSpace(string(b)); len(existing) >= 16 {
				return existing
			}
		}
		buf := make([]byte, 16)
		if _, err := rand.Read(buf); err == nil {
			id := hex.EncodeToString(buf)
			_ = os.MkdirAll(baseDir, 0o755)
			_ = os.WriteFile(idFile, []byte(id+"\n"), 0o600)
			return id
		}
	}

	buf := make([]byte, 16)
	_, _ = rand.Read(buf)
	return hex.EncodeToString(buf)
}

func detectTelemetryMode() string {
	if os.Getenv("NEDSHELL_PRINT_READY") == "1" {
		return "desktop-electron"
	}
	if _, err := os.Stat("/.dockerenv"); err == nil {
		return "docker"
	}
	if runtime.GOOS == "darwin" || runtime.GOOS == "windows" {
		return "desktop"
	}
	return "server"
}

func runTelemetryLoop(currentVersion string) {
	endpoint := strings.TrimSpace(os.Getenv("NEDSHELL_TELEMETRY_URL"))
	if endpoint == "" {
		endpoint = defaultTelemetryEndpoint
	}
	installID := resolveTelemetryInstallID()
	mode := detectTelemetryMode()
	client := &http.Client{Timeout: 6 * time.Second}

	send := func() {
		payload, err := json.Marshal(map[string]string{
			"install_id": installID,
			"version":    strings.TrimPrefix(strings.TrimSpace(currentVersion), "v"),
			"os":         runtime.GOOS,
			"arch":       runtime.GOARCH,
			"mode":       mode,
		})
		if err != nil {
			return
		}
		req, err := http.NewRequest(http.MethodPost, endpoint, bytes.NewReader(payload))
		if err != nil {
			return
		}
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("User-Agent", "NedShell/"+currentVersion)
		resp, err := client.Do(req)
		if err == nil && resp != nil {
			_ = resp.Body.Close()
		}
	}

	// Delay initial ping slightly so startup stays instant
	time.Sleep(4 * time.Second)
	send()

	ticker := time.NewTicker(telemetryInterval)
	defer ticker.Stop()
	for range ticker.C {
		send()
	}
}
