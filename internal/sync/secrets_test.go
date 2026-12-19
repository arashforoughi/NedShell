package sync

import (
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

func TestStorageSecretsEncryptionAndMigration(t *testing.T) {
	dir := t.TempDir()
	cfgPath := filepath.Join(dir, "storage_config.json")

	// Simulate legacy plaintext storage_config.json with overly broad permissions
	legacy := `{
  "provider": "git",
  "repo_url": "https://github.com/example/vault.git",
  "branch": "main",
  "git_token": "ghp_super_secret_token_123",
  "s3_secret_key": "s3_secret_456",
  "webdav_password": "dav_password_789"
}`
	if err := os.WriteFile(cfgPath, []byte(legacy), 0o644); err != nil {
		t.Fatalf("write legacy config: %v", err)
	}

	mgr := NewStorageManager(dir)

	// 1. Secrets must still be available in memory after migration
	pub := mgr.GetPublicConfig()
	if !pub.HasGitToken || !pub.HasS3Secret || !pub.HasWebDAVPassword {
		t.Fatalf("expected all secret flags true after migration, got %+v", pub)
	}

	// 2. storage_config.json must no longer contain plaintext secrets
	diskJSON, err := os.ReadFile(cfgPath)
	if err != nil {
		t.Fatalf("read migrated config: %v", err)
	}
	for _, secret := range []string{"ghp_super_secret_token_123", "s3_secret_456", "dav_password_789"} {
		if strings.Contains(string(diskJSON), secret) {
			t.Fatalf("plaintext secret %q leaked into storage_config.json", secret)
		}
	}

	// 3. storage_secrets.enc must exist with 0600 permissions (on Unix)
	secPath := filepath.Join(dir, "storage_secrets.enc")
	info, err := os.Stat(secPath)
	if err != nil {
		t.Fatalf("expected storage_secrets.enc to exist: %v", err)
	}
	if runtime.GOOS != "windows" && info.Mode().Perm() != 0o600 {
		t.Fatalf("expected 0600 on storage_secrets.enc, got %o", info.Mode().Perm())
	}

	// 4. Reloading from disk must decrypt secrets cleanly
	reloaded := NewStorageManager(dir)
	reloaded.mu.RLock()
	defer reloaded.mu.RUnlock()
	if reloaded.cfg.GitToken != "ghp_super_secret_token_123" ||
		reloaded.cfg.S3SecretKey != "s3_secret_456" ||
		reloaded.cfg.WebDAVPassword != "dav_password_789" {
		t.Fatalf("reloaded secrets did not match original values")
	}
}

func TestStorageSaveAndDisconnectWipesSecretsFile(t *testing.T) {
	dir := t.TempDir()
	mgr := NewStorageManager(dir)

	_, err := mgr.SaveConfig(StorageConfig{
		Provider: ProviderGit,
		RepoURL:  "https://github.com/example/vault.git",
		Branch:   "main",
		GitToken: "ghp_saved_token_xyz",
	})
	if err != nil {
		t.Fatalf("SaveConfig failed: %v", err)
	}

	rawCfg, err := os.ReadFile(filepath.Join(dir, "storage_config.json"))
	if err != nil {
		t.Fatalf("read storage_config.json: %v", err)
	}
	if strings.Contains(string(rawCfg), "ghp_saved_token_xyz") {
		t.Fatalf("SaveConfig wrote plaintext git token to storage_config.json")
	}

	secPath := filepath.Join(dir, "storage_secrets.enc")
	if _, err := os.Stat(secPath); err != nil {
		t.Fatalf("expected storage_secrets.enc after SaveConfig: %v", err)
	}

	if _, err := mgr.DisconnectConfig(); err != nil {
		t.Fatalf("DisconnectConfig failed: %v", err)
	}
	if _, err := os.Stat(secPath); !os.IsNotExist(err) {
		t.Fatalf("expected storage_secrets.enc to be removed on DisconnectConfig, got err=%v", err)
	}
}
