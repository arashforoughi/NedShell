package sync

import (
	"os"
	"path/filepath"
	"runtime"
)

var sensitiveDataFiles = []string{
	"vault.enc",
	"vault.pin",
	"vault.pin.fails",
	"storage_config.json",
	"storage_secrets.enc",
	"sessions.json",
	"snippets.json",
	"tunnels.json",
	"known_hosts.json",
	"known_hosts",
	"preferences.json",
	"ssh_config_settings.json",
	"audit.log",
}

// hardenDataDirPermissions enforces 0700 on dataDir and 0600 on sensitive files on Unix systems.
func hardenDataDirPermissions(dataDir string) {
	if runtime.GOOS == "windows" || dataDir == "" {
		return
	}
	if info, err := os.Stat(dataDir); err == nil && info.IsDir() {
		if info.Mode().Perm()&0o077 != 0 {
			_ = os.Chmod(dataDir, 0o700)
		}
	}
	for _, name := range sensitiveDataFiles {
		p := filepath.Join(dataDir, name)
		if info, err := os.Stat(p); err == nil && !info.IsDir() {
			if info.Mode().Perm()&0o177 != 0 {
				_ = os.Chmod(p, 0o600)
			}
		}
	}
}
