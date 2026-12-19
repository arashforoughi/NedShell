package sync

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"

	"github.com/arashforoughi/NedShell/internal/vault"
)

type storageSecretsPayload struct {
	GitToken       string `json:"git_token,omitempty"`
	S3SecretKey    string `json:"s3_secret_key,omitempty"`
	WebDAVPassword string `json:"webdav_password,omitempty"`
}

func (m *StorageManager) secretsFilePath() string {
	return filepath.Join(m.dataDir, "storage_secrets.enc")
}

func hasStorageSecrets(cfg StorageConfig) bool {
	return strings.TrimSpace(cfg.GitToken) != "" ||
		strings.TrimSpace(cfg.S3SecretKey) != "" ||
		strings.TrimSpace(cfg.WebDAVPassword) != ""
}

func sanitizeStorageConfigForDisk(cfg StorageConfig) StorageConfig {
	clean := cfg
	clean.GitToken = ""
	clean.S3SecretKey = ""
	clean.WebDAVPassword = ""
	return clean
}

func (m *StorageManager) saveSecretsEncrypted(cfg StorageConfig) error {
	secPath := m.secretsFilePath()
	if !hasStorageSecrets(cfg) {
		if err := os.Remove(secPath); err != nil && !os.IsNotExist(err) {
			return err
		}
		return nil
	}

	payload := storageSecretsPayload{
		GitToken:       cfg.GitToken,
		S3SecretKey:    cfg.S3SecretKey,
		WebDAVPassword: cfg.WebDAVPassword,
	}
	raw, err := json.Marshal(payload)
	if err != nil {
		return err
	}

	blob, err := vault.Encrypt(raw, m.deriveStorageSecretKey())
	if err != nil {
		return err
	}
	if err := os.MkdirAll(m.dataDir, 0o700); err != nil {
		return err
	}
	return os.WriteFile(secPath, blob, 0o600)
}

func (m *StorageManager) loadSecretsEncrypted(cfg *StorageConfig) {
	blob, err := os.ReadFile(m.secretsFilePath())
	if err != nil {
		return
	}
	raw, err := vault.Decrypt(blob, m.deriveStorageSecretKey())
	if err != nil {
		return
	}
	var payload storageSecretsPayload
	if json.Unmarshal(raw, &payload) != nil {
		return
	}
	if strings.TrimSpace(cfg.GitToken) == "" && payload.GitToken != "" {
		cfg.GitToken = payload.GitToken
	}
	if strings.TrimSpace(cfg.S3SecretKey) == "" && payload.S3SecretKey != "" {
		cfg.S3SecretKey = payload.S3SecretKey
	}
	if strings.TrimSpace(cfg.WebDAVPassword) == "" && payload.WebDAVPassword != "" {
		cfg.WebDAVPassword = payload.WebDAVPassword
	}
}

func (m *StorageManager) deriveStorageSecretKey() string {
	h := sha256.Sum256([]byte("nedshell-storage-secrets-v1|" + machineStableID() + "|" + filepath.Clean(m.dataDir)))
	return hex.EncodeToString(h[:])
}

func machineStableID() string {
	switch runtime.GOOS {
	case "linux":
		for _, p := range []string{"/etc/machine-id", "/var/lib/dbus/machine-id"} {
			if raw, err := os.ReadFile(p); err == nil {
				if id := strings.TrimSpace(string(raw)); id != "" {
					return id
				}
			}
		}
	case "darwin":
		if out, err := exec.Command("ioreg", "-rd1", "-c", "IOPlatformExpertDevice").Output(); err == nil {
			for _, line := range strings.Split(string(out), "\n") {
				if strings.Contains(line, "IOPlatformUUID") {
					parts := strings.Split(line, `"`)
					if len(parts) >= 4 && strings.TrimSpace(parts[3]) != "" {
						return strings.TrimSpace(parts[3])
					}
				}
			}
		}
	}
	if host, err := os.Hostname(); err == nil && host != "" {
		return host
	}
	return "nedshell-local"
}
