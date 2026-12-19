package sync

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/go-git/go-git/v5"
	"github.com/go-git/go-git/v5/config"
	"github.com/go-git/go-git/v5/plumbing"
	"github.com/go-git/go-git/v5/plumbing/object"
	githttp "github.com/go-git/go-git/v5/plumbing/transport/http"
)

const (
	ProviderLocal  = "local"
	ProviderGit    = "git"
	ProviderS3     = "s3"
	ProviderWebDAV = "webdav"
)

type StorageConfig struct {
	Provider       string `json:"provider"` // "local" | "git" | "s3" | "webdav"
	RepoURL        string `json:"repo_url"`
	Branch         string `json:"branch"`
	GitToken       string `json:"git_token,omitempty"`
	S3Endpoint     string `json:"s3_endpoint"`
	S3Bucket       string `json:"s3_bucket"`
	S3Region       string `json:"s3_region"`
	S3Prefix       string `json:"s3_prefix"`
	S3AccessKey    string `json:"s3_access_key"`
	S3SecretKey    string `json:"s3_secret_key,omitempty"`
	WebDAVURL      string `json:"webdav_url"`
	WebDAVUsername string `json:"webdav_username"`
	WebDAVPassword string `json:"webdav_password,omitempty"`
}

type PublicStorageConfig struct {
	Provider          string `json:"provider"`
	Enabled           bool   `json:"enabled"`
	RepoURL           string `json:"repo_url"`
	Branch            string `json:"branch"`
	HasGitToken       bool   `json:"has_git_token"`
	S3Endpoint        string `json:"s3_endpoint"`
	S3Bucket          string `json:"s3_bucket"`
	S3Region          string `json:"s3_region"`
	S3Prefix          string `json:"s3_prefix"`
	S3AccessKey       string `json:"s3_access_key"`
	HasS3Secret       bool   `json:"has_s3_secret"`
	WebDAVURL         string `json:"webdav_url"`
	WebDAVUsername    string `json:"webdav_username"`
	HasWebDAVPassword bool   `json:"has_webdav_password"`
}

type SyncResult struct {
	Files         []string `json:"files"`
	Branch        string   `json:"branch,omitempty"`
	Changed       bool     `json:"changed"`
	SessionsCount int      `json:"sessions_count"`
	FoldersCount  int      `json:"folders_count"`
}

type StorageManager struct {
	mu      sync.RWMutex
	dataDir string
	cfgPath string
	cfg     StorageConfig
}

func NewStorageManager(dataDir string) *StorageManager {
	m := &StorageManager{
		dataDir: dataDir,
		cfgPath: filepath.Join(dataDir, "storage_config.json"),
		cfg: StorageConfig{
			Provider: ProviderLocal,
			Branch:   "main",
			S3Region: "us-east-1",
			S3Prefix: "nedshell",
		},
	}
	m.load()
	return m
}

func (m *StorageManager) load() {
	hardenDataDirPermissions(m.dataDir)
	if raw, err := os.ReadFile(m.cfgPath); err == nil {
		var saved StorageConfig
		if json.Unmarshal(raw, &saved) == nil {
			if saved.Provider == "" {
				saved.Provider = ProviderLocal
			}
			if saved.Branch == "" {
				saved.Branch = "main"
			}
			if saved.S3Region == "" {
				saved.S3Region = "us-east-1"
			}
			hadPlaintext := hasStorageSecrets(saved)
			m.loadSecretsEncrypted(&saved)
			if hadPlaintext {
				if m.saveSecretsEncrypted(saved) == nil {
					if cleanRaw, mErr := json.MarshalIndent(sanitizeStorageConfigForDisk(saved), "", "  "); mErr == nil {
						_ = os.WriteFile(m.cfgPath, cleanRaw, 0o600)
					}
				}
			}
			m.cfg = saved
			return
		}
	}

	// Fallback to optional environment variables if no UI config exists yet
	envRepo := strings.TrimSpace(os.Getenv("GITHUB_ADDRESS"))
	if envRepo == "" {
		envRepo = strings.TrimSpace(os.Getenv("GITHUB_REPO"))
	}
	envToken := strings.TrimSpace(os.Getenv("GITHUB_TOKEN"))
	if envRepo != "" {
		m.cfg.Provider = ProviderGit
		m.cfg.RepoURL = envRepo
		m.cfg.GitToken = envToken
		if b := strings.TrimSpace(os.Getenv("GITHUB_BRANCH")); b != "" {
			m.cfg.Branch = b
		}
	}
}

func (m *StorageManager) IsSyncEnabled() bool {
	m.mu.RLock()
	defer m.mu.RUnlock()
	switch m.cfg.Provider {
	case ProviderGit:
		return strings.TrimSpace(m.cfg.RepoURL) != ""
	case ProviderS3:
		return strings.TrimSpace(m.cfg.S3Endpoint) != "" && strings.TrimSpace(m.cfg.S3Bucket) != ""
	case ProviderWebDAV:
		return strings.TrimSpace(m.cfg.WebDAVURL) != ""
	default:
		return false
	}
}

func (m *StorageManager) GetPublicConfig() PublicStorageConfig {
	m.mu.RLock()
	defer m.mu.RUnlock()
	enabled := false
	switch m.cfg.Provider {
	case ProviderGit:
		enabled = strings.TrimSpace(m.cfg.RepoURL) != ""
	case ProviderS3:
		enabled = strings.TrimSpace(m.cfg.S3Endpoint) != "" && strings.TrimSpace(m.cfg.S3Bucket) != ""
	case ProviderWebDAV:
		enabled = strings.TrimSpace(m.cfg.WebDAVURL) != ""
	}
	return PublicStorageConfig{
		Provider:          m.cfg.Provider,
		Enabled:           enabled,
		RepoURL:           m.cfg.RepoURL,
		Branch:            m.cfg.Branch,
		HasGitToken:       m.cfg.GitToken != "",
		S3Endpoint:        m.cfg.S3Endpoint,
		S3Bucket:          m.cfg.S3Bucket,
		S3Region:          m.cfg.S3Region,
		S3Prefix:          m.cfg.S3Prefix,
		S3AccessKey:       m.cfg.S3AccessKey,
		HasS3Secret:       m.cfg.S3SecretKey != "",
		WebDAVURL:         m.cfg.WebDAVURL,
		WebDAVUsername:    m.cfg.WebDAVUsername,
		HasWebDAVPassword: m.cfg.WebDAVPassword != "",
	}
}

func (m *StorageManager) mergeIncoming(in StorageConfig) StorageConfig {
	m.mu.RLock()
	cur := m.cfg
	m.mu.RUnlock()

	provider := strings.TrimSpace(in.Provider)
	if provider == "" {
		provider = ProviderLocal
	}
	branch := strings.TrimSpace(in.Branch)
	if branch == "" {
		branch = "main"
	}
	region := strings.TrimSpace(in.S3Region)
	if region == "" {
		region = "us-east-1"
	}

	next := StorageConfig{
		Provider:       provider,
		RepoURL:        strings.TrimSpace(in.RepoURL),
		Branch:         branch,
		GitToken:       strings.TrimSpace(in.GitToken),
		S3Endpoint:     strings.TrimSpace(in.S3Endpoint),
		S3Bucket:       strings.TrimSpace(in.S3Bucket),
		S3Region:       region,
		S3Prefix:       strings.Trim(strings.TrimSpace(in.S3Prefix), "/"),
		S3AccessKey:    strings.TrimSpace(in.S3AccessKey),
		S3SecretKey:    strings.TrimSpace(in.S3SecretKey),
		WebDAVURL:      strings.TrimRight(strings.TrimSpace(in.WebDAVURL), "/"),
		WebDAVUsername: strings.TrimSpace(in.WebDAVUsername),
		WebDAVPassword: strings.TrimSpace(in.WebDAVPassword),
	}

	// Preserve existing secrets only if staying on the same remote provider
	if next.Provider == ProviderGit && next.GitToken == "" {
		next.GitToken = cur.GitToken
	}
	if next.Provider == ProviderS3 && next.S3SecretKey == "" {
		next.S3SecretKey = cur.S3SecretKey
	}
	if next.Provider == ProviderWebDAV && next.WebDAVPassword == "" {
		next.WebDAVPassword = cur.WebDAVPassword
	}
	return next
}

func (m *StorageManager) SaveConfig(in StorageConfig) (PublicStorageConfig, error) {
	next := m.mergeIncoming(in)
	if err := validateConfig(next); err != nil {
		return PublicStorageConfig{}, err
	}

	if err := os.MkdirAll(m.dataDir, 0o700); err != nil {
		return PublicStorageConfig{}, err
	}
	if err := m.saveSecretsEncrypted(next); err != nil {
		return PublicStorageConfig{}, err
	}
	diskRaw, err := json.MarshalIndent(sanitizeStorageConfigForDisk(next), "", "  ")
	if err != nil {
		return PublicStorageConfig{}, err
	}
	if err := os.WriteFile(m.cfgPath, diskRaw, 0o600); err != nil {
		return PublicStorageConfig{}, err
	}

	m.mu.Lock()
	m.cfg = next
	m.mu.Unlock()

	return m.GetPublicConfig(), nil
}

func (m *StorageManager) DisconnectConfig() (PublicStorageConfig, error) {
	clean := StorageConfig{
		Provider: ProviderLocal,
		Branch:   "main",
		S3Region: "us-east-1",
		S3Prefix: "nedshell",
	}
	raw, err := json.MarshalIndent(clean, "", "  ")
	if err != nil {
		return PublicStorageConfig{}, err
	}
	if err := os.MkdirAll(m.dataDir, 0o700); err != nil {
		return PublicStorageConfig{}, err
	}
	if err := m.saveSecretsEncrypted(clean); err != nil {
		return PublicStorageConfig{}, err
	}
	if err := os.WriteFile(m.cfgPath, raw, 0o600); err != nil {
		return PublicStorageConfig{}, err
	}
	m.mu.Lock()
	m.cfg = clean
	m.mu.Unlock()
	return m.GetPublicConfig(), nil
}

func (m *StorageManager) SessionCounts() (int, int) {
	raw, err := os.ReadFile(filepath.Join(m.dataDir, "sessions.json"))
	if err != nil {
		return 0, 0
	}
	var sf struct {
		Folders  []any `json:"folders"`
		Sessions []any `json:"sessions"`
	}
	if err := json.Unmarshal(raw, &sf); err != nil {
		return 0, 0
	}
	return len(sf.Sessions), len(sf.Folders)
}

func (m *StorageManager) TestConfig(in StorageConfig) error {
	cfg := m.mergeIncoming(in)
	if err := validateConfig(cfg); err != nil {
		return err
	}
	switch cfg.Provider {
	case ProviderLocal:
		return os.MkdirAll(m.dataDir, 0700)
	case ProviderGit:
		return testGit(cfg)
	case ProviderS3:
		return testS3(cfg)
	case ProviderWebDAV:
		return testWebDAV(cfg)
	default:
		return fmt.Errorf("unsupported storage provider %q", cfg.Provider)
	}
}

func validateConfig(cfg StorageConfig) error {
	switch cfg.Provider {
	case ProviderLocal:
		return nil
	case ProviderGit:
		if cfg.RepoURL == "" {
			return errors.New("git repository URL is required")
		}
		return nil
	case ProviderS3:
		if cfg.S3Endpoint == "" || cfg.S3Bucket == "" || cfg.S3AccessKey == "" || cfg.S3SecretKey == "" {
			return errors.New("S3 endpoint, bucket, access key, and secret key are required")
		}
		return nil
	case ProviderWebDAV:
		if cfg.WebDAVURL == "" {
			return errors.New("WebDAV URL is required")
		}
		return nil
	default:
		return fmt.Errorf("unknown storage provider %q", cfg.Provider)
	}
}

var syncedFilenames = []string{
	"sessions.json",
	"vault.enc",
	"preferences.json",
	"snippets.json",
	"tunnels.json",
	"known_hosts.json",
	"ssh_config_settings.json",
}

func (m *StorageManager) Pull() error {
	_, err := m.PullWithResult()
	return err
}

func (m *StorageManager) Push() error {
	_, err := m.PushWithResult()
	return err
}

func (m *StorageManager) PullWithResult() (SyncResult, error) {
	m.mu.RLock()
	cfg := m.cfg
	m.mu.RUnlock()

	var (
		res SyncResult
		err error
	)
	switch cfg.Provider {
	case ProviderLocal:
		return res, errors.New("remote sync is set to Local Volume Only; configure Git, S3, or WebDAV first")
	case ProviderGit:
		res, err = m.pullGit(cfg)
	case ProviderS3:
		res, err = m.pullS3(cfg)
	case ProviderWebDAV:
		res, err = m.pullWebDAV(cfg)
	default:
		return res, fmt.Errorf("unsupported provider %q", cfg.Provider)
	}
	if err != nil {
		return res, err
	}
	res.SessionsCount, res.FoldersCount = m.SessionCounts()
	return res, nil
}

func (m *StorageManager) PushWithResult() (SyncResult, error) {
	m.mu.RLock()
	cfg := m.cfg
	m.mu.RUnlock()

	var (
		res SyncResult
		err error
	)
	switch cfg.Provider {
	case ProviderLocal:
		return res, errors.New("remote sync is set to Local Volume Only; configure Git, S3, or WebDAV first")
	case ProviderGit:
		res, err = m.pushGit(cfg)
	case ProviderS3:
		res, err = m.pushS3(cfg)
	case ProviderWebDAV:
		res, err = m.pushWebDAV(cfg)
	default:
		return res, fmt.Errorf("unsupported provider %q", cfg.Provider)
	}
	if err != nil {
		return res, err
	}
	res.SessionsCount, res.FoldersCount = m.SessionCounts()
	return res, nil
}

// --- Git Backend ---

func gitAuth(cfg StorageConfig) *githttp.BasicAuth {
	if cfg.GitToken == "" {
		return nil
	}
	return &githttp.BasicAuth{
		Username: "x-access-token",
		Password: cfg.GitToken,
	}
}

func listRemoteRefs(cfg StorageConfig) ([]*plumbing.Reference, error) {
	rem := git.NewRemote(nil, &config.RemoteConfig{
		Name: "origin",
		URLs: []string{cfg.RepoURL},
	})
	return rem.List(&git.ListOptions{Auth: gitAuth(cfg)})
}

func testGit(cfg StorageConfig) error {
	if _, err := listRemoteRefs(cfg); err != nil {
		return fmt.Errorf("git connection failed: %w", err)
	}
	return nil
}

func resolveRemoteBranch(refs []*plumbing.Reference, preferred string) (string, bool) {
	targetRef := plumbing.NewBranchReferenceName(preferred)
	for _, r := range refs {
		if r.Name() == targetRef {
			return preferred, true
		}
	}
	for _, r := range refs {
		if r.Name() == plumbing.HEAD && r.Type() == plumbing.SymbolicReference && r.Target().IsBranch() {
			return r.Target().Short(), true
		}
	}
	for _, r := range refs {
		if r.Name().IsBranch() {
			return r.Name().Short(), true
		}
	}
	return preferred, false
}

func (m *StorageManager) pullGit(cfg StorageConfig) (SyncResult, error) {
	refs, err := listRemoteRefs(cfg)
	if err != nil {
		return SyncResult{}, fmt.Errorf("git connection failed: %w", err)
	}
	branchName, hasBranch := resolveRemoteBranch(refs, cfg.Branch)
	if !hasBranch {
		return SyncResult{}, errors.New("remote git repository is empty (push from another device first)")
	}

	tmpDir, err := os.MkdirTemp("", "nedshell-git-*")
	if err != nil {
		return SyncResult{}, err
	}
	defer os.RemoveAll(tmpDir)

	_, err = git.PlainClone(tmpDir, false, &git.CloneOptions{
		URL:           cfg.RepoURL,
		Auth:          gitAuth(cfg),
		ReferenceName: plumbing.NewBranchReferenceName(branchName),
		SingleBranch:  true,
	})
	if err != nil {
		return SyncResult{}, fmt.Errorf("git clone branch %q failed: %w", branchName, err)
	}

	if err := os.MkdirAll(m.dataDir, 0700); err != nil {
		return SyncResult{}, err
	}

	var pulled []string
	for _, name := range syncedFilenames {
		src := filepath.Join(tmpDir, name)
		data, readErr := os.ReadFile(src)
		if readErr != nil {
			if os.IsNotExist(readErr) {
				continue
			}
			return SyncResult{}, readErr
		}
		if writeErr := os.WriteFile(filepath.Join(m.dataDir, name), data, 0600); writeErr != nil {
			return SyncResult{}, writeErr
		}
		pulled = append(pulled, name)
	}
	if len(pulled) == 0 {
		return SyncResult{}, fmt.Errorf("branch %q has no NedShell files (sessions.json, vault.enc, or preferences.json)", branchName)
	}
	return SyncResult{
		Files:   pulled,
		Branch:  branchName,
		Changed: true,
	}, nil
}

func (m *StorageManager) pushGit(cfg StorageConfig) (SyncResult, error) {
	refs, err := listRemoteRefs(cfg)
	if err != nil {
		return SyncResult{}, fmt.Errorf("git connection failed: %w", err)
	}

	tmpDir, err := os.MkdirTemp("", "nedshell-git-*")
	if err != nil {
		return SyncResult{}, err
	}
	defer os.RemoveAll(tmpDir)

	targetBranch := strings.TrimSpace(cfg.Branch)
	if targetBranch == "" {
		targetBranch = "main"
	}
	targetRef := plumbing.NewBranchReferenceName(targetBranch)

	remoteHasTarget := false
	for _, r := range refs {
		if r.Name() == targetRef {
			remoteHasTarget = true
			break
		}
	}

	var repo *git.Repository
	if remoteHasTarget {
		repo, err = git.PlainClone(tmpDir, false, &git.CloneOptions{
			URL:           cfg.RepoURL,
			Auth:          gitAuth(cfg),
			ReferenceName: targetRef,
			SingleBranch:  true,
		})
		if err != nil {
			return SyncResult{}, fmt.Errorf("git clone branch %q failed: %w", targetBranch, err)
		}
	} else if fallbackBranch, hasAny := resolveRemoteBranch(refs, targetBranch); hasAny {
		repo, err = git.PlainClone(tmpDir, false, &git.CloneOptions{
			URL:           cfg.RepoURL,
			Auth:          gitAuth(cfg),
			ReferenceName: plumbing.NewBranchReferenceName(fallbackBranch),
			SingleBranch:  true,
		})
		if err != nil {
			return SyncResult{}, fmt.Errorf("git clone branch %q failed: %w", fallbackBranch, err)
		}
	} else {
		repo, err = git.PlainInit(tmpDir, false)
		if err != nil {
			return SyncResult{}, err
		}
		if _, err = repo.CreateRemote(&config.RemoteConfig{
			Name: "origin",
			URLs: []string{cfg.RepoURL},
		}); err != nil {
			return SyncResult{}, err
		}
		if err = repo.Storer.SetReference(plumbing.NewSymbolicReference(plumbing.HEAD, targetRef)); err != nil {
			return SyncResult{}, err
		}
	}

	wt, err := repo.Worktree()
	if err != nil {
		return SyncResult{}, err
	}

	var staged []string
	for _, name := range syncedFilenames {
		src := filepath.Join(m.dataDir, name)
		data, readErr := os.ReadFile(src)
		if readErr != nil {
			if os.IsNotExist(readErr) {
				continue
			}
			return SyncResult{}, readErr
		}
		dst := filepath.Join(tmpDir, name)
		if writeErr := os.WriteFile(dst, data, 0600); writeErr != nil {
			return SyncResult{}, writeErr
		}
		if _, addErr := wt.Add(name); addErr != nil {
			return SyncResult{}, fmt.Errorf("git add %s failed: %w", name, addErr)
		}
		staged = append(staged, name)
	}

	if len(staged) == 0 {
		return SyncResult{}, fmt.Errorf("no local NedShell files found in %s to push", m.dataDir)
	}

	status, err := wt.Status()
	if err != nil {
		return SyncResult{}, err
	}
	if status.IsClean() && remoteHasTarget {
		return SyncResult{
			Files:   staged,
			Branch:  targetBranch,
			Changed: false,
		}, nil
	}

	if !status.IsClean() {
		_, err = wt.Commit("chore(nedshell): sync encrypted vault, sessions and preferences", &git.CommitOptions{
			Author: &object.Signature{
				Name:  "NedShell Sync",
				Email: "sync@nedshell.local",
				When:  time.Now().UTC(),
			},
		})
		if err != nil {
			return SyncResult{}, fmt.Errorf("git commit failed: %w", err)
		}
	}

	headRefName := targetRef
	if head, headErr := repo.Head(); headErr == nil && head.Name().IsBranch() {
		headRefName = head.Name()
	}
	refSpec := config.RefSpec(fmt.Sprintf("%s:refs/heads/%s", headRefName, targetBranch))

	if err := repo.Push(&git.PushOptions{
		RemoteName: "origin",
		Auth:       gitAuth(cfg),
		RefSpecs:   []config.RefSpec{refSpec},
	}); err != nil && !errors.Is(err, git.NoErrAlreadyUpToDate) {
		return SyncResult{}, fmt.Errorf("git push to %s failed: %w", targetBranch, err)
	}

	return SyncResult{
		Files:   staged,
		Branch:  targetBranch,
		Changed: true,
	}, nil
}

// --- S3-Compatible Storage (AWS S3, Hetzner, MinIO, R2, SeaweedFS) ---

func s3ObjectURL(cfg StorageConfig, key string) (*url.URL, error) {
	ep := cfg.S3Endpoint
	if !strings.HasPrefix(ep, "http://") && !strings.HasPrefix(ep, "https://") {
		ep = "https://" + ep
	}
	u, err := url.Parse(strings.TrimRight(ep, "/"))
	if err != nil {
		return nil, err
	}
	fullKey := strings.TrimLeft(key, "/")
	if cfg.S3Prefix != "" {
		fullKey = cfg.S3Prefix + "/" + fullKey
	}
	u.Path = "/" + cfg.S3Bucket + "/" + fullKey
	return u, nil
}

func doS3Request(ctx context.Context, cfg StorageConfig, method, key string, body []byte) (*http.Response, error) {
	u, err := s3ObjectURL(cfg, key)
	if err != nil {
		return nil, err
	}

	payloadHash := sha256Hex(body)
	now := time.Now().UTC()
	amzDate := now.Format("20060102T150405Z")
	dateStamp := now.Format("20060102")

	req, err := http.NewRequestWithContext(ctx, method, u.String(), bytes.NewReader(body))
	if err != nil {
		return nil, err
	}

	host := u.Host
	req.Host = host
	req.Header.Set("x-amz-date", amzDate)
	req.Header.Set("x-amz-content-sha256", payloadHash)
	if len(body) > 0 {
		req.Header.Set("Content-Type", "application/octet-stream")
	}

	canonicalURI := u.EscapedPath()
	canonicalHeaders := fmt.Sprintf("host:%s\nx-amz-content-sha256:%s\nx-amz-date:%s\n", host, payloadHash, amzDate)
	signedHeaders := "host;x-amz-content-sha256;x-amz-date"
	canonicalRequest := strings.Join([]string{
		method,
		canonicalURI,
		"",
		canonicalHeaders,
		signedHeaders,
		payloadHash,
	}, "\n")

	credentialScope := fmt.Sprintf("%s/%s/s3/aws4_request", dateStamp, cfg.S3Region)
	stringToSign := strings.Join([]string{
		"AWS4-HMAC-SHA256",
		amzDate,
		credentialScope,
		sha256Hex([]byte(canonicalRequest)),
	}, "\n")

	signingKey := getSignatureKey(cfg.S3SecretKey, dateStamp, cfg.S3Region, "s3")
	signature := hex.EncodeToString(hmacSHA256(signingKey, stringToSign))

	authHeader := fmt.Sprintf(
		"AWS4-HMAC-SHA256 Credential=%s/%s, SignedHeaders=%s, Signature=%s",
		cfg.S3AccessKey,
		credentialScope,
		signedHeaders,
		signature,
	)
	req.Header.Set("Authorization", authHeader)

	client := &http.Client{Timeout: 15 * time.Second}
	return client.Do(req)
}

func testS3(cfg StorageConfig) error {
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	resp, err := doS3Request(ctx, cfg, http.MethodHead, "sessions.json", nil)
	if err != nil {
		return fmt.Errorf("S3 connection failed: %w", err)
	}
	defer resp.Body.Close()

	// 200 OK or 404 Not Found both confirm valid endpoint + bucket + credentials
	if resp.StatusCode == http.StatusOK || resp.StatusCode == http.StatusNotFound {
		return nil
	}
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 512))
	return fmt.Errorf("S3 returned HTTP %d: %s", resp.StatusCode, strings.TrimSpace(string(body)))
}

func (m *StorageManager) pullS3(cfg StorageConfig) (SyncResult, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()

	var pulled []string
	for _, name := range syncedFilenames {
		resp, err := doS3Request(ctx, cfg, http.MethodGet, name, nil)
		if err != nil {
			return SyncResult{}, err
		}
		data, readErr := io.ReadAll(resp.Body)
		resp.Body.Close()

		if resp.StatusCode == http.StatusNotFound {
			continue
		}
		if resp.StatusCode != http.StatusOK {
			return SyncResult{}, fmt.Errorf("S3 GET %s failed (HTTP %d)", name, resp.StatusCode)
		}
		if readErr != nil {
			return SyncResult{}, readErr
		}
		if err := os.WriteFile(filepath.Join(m.dataDir, name), data, 0600); err != nil {
			return SyncResult{}, err
		}
		pulled = append(pulled, name)
	}
	if len(pulled) == 0 {
		return SyncResult{}, errors.New("no synced files found in S3 bucket yet")
	}
	return SyncResult{Files: pulled, Changed: true}, nil
}

func (m *StorageManager) pushS3(cfg StorageConfig) (SyncResult, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()

	var pushed []string
	for _, name := range syncedFilenames {
		data, err := os.ReadFile(filepath.Join(m.dataDir, name))
		if err != nil {
			if os.IsNotExist(err) {
				continue
			}
			return SyncResult{}, err
		}
		resp, err := doS3Request(ctx, cfg, http.MethodPut, name, data)
		if err != nil {
			return SyncResult{}, err
		}
		respBody, _ := io.ReadAll(io.LimitReader(resp.Body, 512))
		resp.Body.Close()
		if resp.StatusCode < 200 || resp.StatusCode >= 300 {
			return SyncResult{}, fmt.Errorf("S3 PUT %s failed (HTTP %d): %s", name, resp.StatusCode, strings.TrimSpace(string(respBody)))
		}
		pushed = append(pushed, name)
	}
	return SyncResult{Files: pushed, Changed: len(pushed) > 0}, nil
}

// --- WebDAV Backend (Nextcloud / OwnCloud / Google Drive via rclone WebDAV) ---

func doWebDAVRequest(ctx context.Context, cfg StorageConfig, method, filename string, body []byte) (*http.Response, error) {
	target := cfg.WebDAVURL
	if filename != "" {
		target = target + "/" + filename
	}
	req, err := http.NewRequestWithContext(ctx, method, target, bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	if cfg.WebDAVUsername != "" || cfg.WebDAVPassword != "" {
		req.SetBasicAuth(cfg.WebDAVUsername, cfg.WebDAVPassword)
	}
	client := &http.Client{Timeout: 15 * time.Second}
	return client.Do(req)
}

func testWebDAV(cfg StorageConfig) error {
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	resp, err := doWebDAVRequest(ctx, cfg, http.MethodHead, "sessions.json", nil)
	if err != nil {
		return fmt.Errorf("WebDAV connection failed: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode == http.StatusOK || resp.StatusCode == http.StatusNotFound || resp.StatusCode == http.StatusNoContent {
		return nil
	}
	return fmt.Errorf("WebDAV returned HTTP %d", resp.StatusCode)
}

func (m *StorageManager) pullWebDAV(cfg StorageConfig) (SyncResult, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()

	var pulled []string
	for _, name := range syncedFilenames {
		resp, err := doWebDAVRequest(ctx, cfg, http.MethodGet, name, nil)
		if err != nil {
			return SyncResult{}, err
		}
		data, readErr := io.ReadAll(resp.Body)
		resp.Body.Close()

		if resp.StatusCode == http.StatusNotFound {
			continue
		}
		if resp.StatusCode != http.StatusOK {
			return SyncResult{}, fmt.Errorf("WebDAV GET %s failed (HTTP %d)", name, resp.StatusCode)
		}
		if readErr != nil {
			return SyncResult{}, readErr
		}
		if err := os.WriteFile(filepath.Join(m.dataDir, name), data, 0600); err != nil {
			return SyncResult{}, err
		}
		pulled = append(pulled, name)
	}
	if len(pulled) == 0 {
		return SyncResult{}, errors.New("no synced files found at WebDAV URL yet")
	}
	return SyncResult{Files: pulled, Changed: true}, nil
}

func (m *StorageManager) pushWebDAV(cfg StorageConfig) (SyncResult, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()

	var pushed []string
	for _, name := range syncedFilenames {
		data, err := os.ReadFile(filepath.Join(m.dataDir, name))
		if err != nil {
			if os.IsNotExist(err) {
				continue
			}
			return SyncResult{}, err
		}
		resp, err := doWebDAVRequest(ctx, cfg, http.MethodPut, name, data)
		if err != nil {
			return SyncResult{}, err
		}
		resp.Body.Close()
		if resp.StatusCode < 200 || resp.StatusCode >= 300 {
			return SyncResult{}, fmt.Errorf("WebDAV PUT %s failed (HTTP %d)", name, resp.StatusCode)
		}
		pushed = append(pushed, name)
	}
	return SyncResult{Files: pushed, Changed: len(pushed) > 0}, nil
}

func sha256Hex(data []byte) string {
	sum := sha256.Sum256(data)
	return hex.EncodeToString(sum[:])
}

func hmacSHA256(key []byte, data string) []byte {
	h := hmac.New(sha256.New, key)
	h.Write([]byte(data))
	return h.Sum(nil)
}

func getSignatureKey(secret, dateStamp, region, service string) []byte {
	kDate := hmacSHA256([]byte("AWS4"+secret), dateStamp)
	kRegion := hmacSHA256(kDate, region)
	kService := hmacSHA256(kRegion, service)
	return hmacSHA256(kService, "aws4_request")
}

// SortedProviders lists supported backend keys for diagnostics.
func SortedProviders() []string {
	list := []string{ProviderLocal, ProviderGit, ProviderS3, ProviderWebDAV}
	sort.Strings(list)
	return list
}
