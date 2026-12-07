package cloudsync

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

type backendDriver interface {
	Test(ctx context.Context) error
	PushDir(ctx context.Context, dataDir string) error
	PullDir(ctx context.Context, dataDir string) error
}

type Manager struct {
	mu        sync.RWMutex
	dataDir   string
	cfg       SyncConfig
	fromEnv   bool
	lastAt    *time.Time
	lastDir   string
	lastError string
}

func NewManager(dataDir string) *Manager {
	m := &Manager{
		dataDir: dataDir,
		cfg: SyncConfig{
			Provider:       ProviderLocal,
			GitBranch:      "main",
			S3Region:       "us-east-1",
			GDriveAuthType: "service_account",
		},
	}
	m.loadFromDiskOrEnv()
	return m
}

func (m *Manager) configFilePath() string {
	return filepath.Join(m.dataDir, "sync.json")
}

func (m *Manager) loadFromDiskOrEnv() {
	if raw, err := os.ReadFile(m.configFilePath()); err == nil {
		var diskCfg SyncConfig
		if json.Unmarshal(raw, &diskCfg) == nil && diskCfg.Provider != "" {
			if diskCfg.GitBranch == "" {
				diskCfg.GitBranch = "main"
			}
			if diskCfg.S3Region == "" {
				diskCfg.S3Region = "us-east-1"
			}
			if diskCfg.GDriveAuthType == "" {
				diskCfg.GDriveAuthType = "service_account"
			}
			m.cfg = diskCfg
			m.fromEnv = false
			return
		}
	}

	// Fallback to environment variables (GITHUB_ADDRESS or legacy GITHUB_REPO + GITHUB_TOKEN)
	envRepo := strings.TrimSpace(os.Getenv("GITHUB_ADDRESS"))
	if envRepo == "" {
		envRepo = strings.TrimSpace(os.Getenv("GITHUB_REPO"))
	}
	envToken := strings.TrimSpace(os.Getenv("GITHUB_TOKEN"))
	envBranch := strings.TrimSpace(os.Getenv("GITHUB_BRANCH"))
	if envBranch == "" {
		envBranch = "main"
	}
	if envRepo != "" {
		m.cfg.Provider = ProviderGit
		m.cfg.GitAddress = envRepo
		m.cfg.GitToken = envToken
		m.cfg.GitBranch = envBranch
		m.fromEnv = true
	}
}

func (m *Manager) IsEnabled() bool {
	m.mu.RLock()
	defer m.mu.RUnlock()
	return m.cfg.Provider != "" && m.cfg.Provider != ProviderLocal
}

func (m *Manager) Provider() ProviderType {
	m.mu.RLock()
	defer m.mu.RUnlock()
	if m.cfg.Provider == "" {
		return ProviderLocal
	}
	return m.cfg.Provider
}

func (m *Manager) Status() SyncPublicStatus {
	m.mu.RLock()
	defer m.mu.RUnlock()
	prov := m.cfg.Provider
	if prov == "" {
		prov = ProviderLocal
	}
	return SyncPublicStatus{
		Provider:          prov,
		Enabled:           prov != ProviderLocal,
		FromEnv:           m.fromEnv,
		LastSyncAt:        m.lastAt,
		LastSyncDirection: m.lastDir,
		LastError:         m.lastError,
		GitAddress:        m.cfg.GitAddress,
		GitBranch:         m.cfg.GitBranch,
		HasGitToken:       strings.TrimSpace(m.cfg.GitToken) != "",
		S3Endpoint:        m.cfg.S3Endpoint,
		S3Region:          m.cfg.S3Region,
		S3Bucket:          m.cfg.S3Bucket,
		S3Prefix:          m.cfg.S3Prefix,
		S3AccessKey:       m.cfg.S3AccessKey,
		HasS3SecretKey:    strings.TrimSpace(m.cfg.S3SecretKey) != "",
		S3PathStyle:       m.cfg.S3PathStyle,
		GDriveFolderID:    m.cfg.GDriveFolderID,
		GDriveAuthType:    m.cfg.GDriveAuthType,
		GDriveClientID:    m.cfg.GDriveClientID,
		HasGDriveSecret:   strings.TrimSpace(m.cfg.GDriveServiceJSON) != "" || strings.TrimSpace(m.cfg.GDriveRefreshToken) != "",
	}
}

// UpdateConfig merges new settings (preserving existing secrets if left blank) and saves to /data/sync.json.
func (m *Manager) UpdateConfig(incoming SyncConfig) error {
	m.mu.Lock()
	defer m.mu.Unlock()

	if incoming.Provider == "" {
		incoming.Provider = ProviderLocal
	}
	if incoming.GitBranch == "" {
		incoming.GitBranch = "main"
	}
	if incoming.S3Region == "" {
		incoming.S3Region = "us-east-1"
	}
	if incoming.GDriveAuthType == "" {
		incoming.GDriveAuthType = "service_account"
	}

	// Keep previously saved secrets if user left password/token fields empty on edit
	if strings.TrimSpace(incoming.GitToken) == "" {
		incoming.GitToken = m.cfg.GitToken
	}
	if strings.TrimSpace(incoming.S3SecretKey) == "" {
		incoming.S3SecretKey = m.cfg.S3SecretKey
	}
	if strings.TrimSpace(incoming.GDriveServiceJSON) == "" {
		incoming.GDriveServiceJSON = m.cfg.GDriveServiceJSON
	}
	if strings.TrimSpace(incoming.GDriveClientSecret) == "" {
		incoming.GDriveClientSecret = m.cfg.GDriveClientSecret
	}
	if strings.TrimSpace(incoming.GDriveRefreshToken) == "" {
		incoming.GDriveRefreshToken = m.cfg.GDriveRefreshToken
	}

	if err := os.MkdirAll(m.dataDir, 0700); err != nil {
		return err
	}
	raw, err := json.MarshalIndent(incoming, "", "  ")
	if err != nil {
		return err
	}
	if err := os.WriteFile(m.configFilePath(), raw, 0600); err != nil {
		return err
	}
	m.cfg = incoming
	m.fromEnv = false
	m.lastError = ""
	return nil
}

func (m *Manager) buildDriver(cfg SyncConfig) (backendDriver, error) {
	switch cfg.Provider {
	case ProviderLocal, "":
		return nil, fmt.Errorf("cloud sync is disabled (provider is set to local storage)")
	case ProviderGit:
		return newGitRepoClient(cfg)
	case ProviderS3:
		return newS3Client(cfg)
	case ProviderGDrive:
		return newGDriveClient(cfg)
	default:
		return nil, fmt.Errorf("unsupported storage provider %q", cfg.Provider)
	}
}

func (m *Manager) Test(ctx context.Context, candidate SyncConfig) error {
	m.mu.RLock()
	if strings.TrimSpace(candidate.GitToken) == "" {
		candidate.GitToken = m.cfg.GitToken
	}
	if strings.TrimSpace(candidate.S3SecretKey) == "" {
		candidate.S3SecretKey = m.cfg.S3SecretKey
	}
	if strings.TrimSpace(candidate.GDriveServiceJSON) == "" {
		candidate.GDriveServiceJSON = m.cfg.GDriveServiceJSON
	}
	if strings.TrimSpace(candidate.GDriveClientSecret) == "" {
		candidate.GDriveClientSecret = m.cfg.GDriveClientSecret
	}
	if strings.TrimSpace(candidate.GDriveRefreshToken) == "" {
		candidate.GDriveRefreshToken = m.cfg.GDriveRefreshToken
	}
	m.mu.RUnlock()

	if candidate.Provider == ProviderLocal {
		return nil
	}
	drv, err := m.buildDriver(candidate)
	if err != nil {
		return err
	}
	return drv.Test(ctx)
}

func (m *Manager) Push(ctx context.Context) error {
	m.mu.RLock()
	cfg := m.cfg
	m.mu.RUnlock()

	drv, err := m.buildDriver(cfg)
	if err != nil {
		return err
	}
	err = drv.PushDir(ctx, m.dataDir)
	m.mu.Lock()
	now := time.Now().UTC()
	m.lastAt = &now
	m.lastDir = "push"
	if err != nil {
		m.lastError = err.Error()
	} else {
		m.lastError = ""
	}
	m.mu.Unlock()
	return err
}

func (m *Manager) Pull(ctx context.Context) error {
	m.mu.RLock()
	cfg := m.cfg
	m.mu.RUnlock()

	drv, err := m.buildDriver(cfg)
	if err != nil {
		return err
	}
	err = drv.PullDir(ctx, m.dataDir)
	m.mu.Lock()
	now := time.Now().UTC()
	m.lastAt = &now
	m.lastDir = "pull"
	if err != nil {
		m.lastError = err.Error()
	} else {
		m.lastError = ""
	}
	m.mu.Unlock()
	return err
}
