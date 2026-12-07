package cloudsync

import "time"

type ProviderType string

const (
	ProviderLocal  ProviderType = "local"
	ProviderGit    ProviderType = "git"
	ProviderS3     ProviderType = "s3"
	ProviderGDrive ProviderType = "gdrive"
)

// SyncConfig holds both non-secret settings and decrypted credentials in memory.
// When persisted to disk, secret fields are stripped from sync.json and encrypted
// inside sync.enc using the vault master key.
type SyncConfig struct {
	Provider ProviderType `json:"provider"`

	// Git (GitHub, GitLab, Gitea, Forgejo)
	GitAddress string `json:"git_address,omitempty"`
	GitBranch  string `json:"git_branch,omitempty"`
	GitToken   string `json:"git_token,omitempty"`

	// S3-Compatible (AWS S3, Hetzner, MinIO, Cloudflare R2, DigitalOcean Spaces)
	S3Endpoint  string `json:"s3_endpoint,omitempty"`
	S3Region    string `json:"s3_region,omitempty"`
	S3Bucket    string `json:"s3_bucket,omitempty"`
	S3Prefix    string `json:"s3_prefix,omitempty"`
	S3AccessKey string `json:"s3_access_key,omitempty"`
	S3SecretKey string `json:"s3_secret_key,omitempty"`
	S3PathStyle bool   `json:"s3_path_style,omitempty"`

	// Google Drive (Folder ID + Service Account JSON or OAuth2 Refresh Token)
	GDriveFolderID     string `json:"gdrive_folder_id,omitempty"`
	GDriveAuthType     string `json:"gdrive_auth_type,omitempty"` // "service_account" | "oauth2"
	GDriveServiceJSON  string `json:"gdrive_service_json,omitempty"`
	GDriveClientID     string `json:"gdrive_client_id,omitempty"`
	GDriveClientSecret string `json:"gdrive_client_secret,omitempty"`
	GDriveRefreshToken string `json:"gdrive_refresh_token,omitempty"`
}

// SyncPublicStatus is returned to the UI without exposing raw tokens or secret keys.
type SyncPublicStatus struct {
	Provider          ProviderType `json:"provider"`
	Enabled           bool         `json:"enabled"`
	FromEnv           bool         `json:"from_env"`
	LastSyncAt        *time.Time   `json:"last_sync_at,omitempty"`
	LastSyncDirection string       `json:"last_sync_direction,omitempty"`
	LastError         string       `json:"last_error,omitempty"`
	GitAddress        string       `json:"git_address"`
	GitBranch         string       `json:"git_branch"`
	HasGitToken       bool         `json:"has_git_token"`
	S3Endpoint        string       `json:"s3_endpoint"`
	S3Region          string       `json:"s3_region"`
	S3Bucket          string       `json:"s3_bucket"`
	S3Prefix          string       `json:"s3_prefix"`
	S3AccessKey       string       `json:"s3_access_key"`
	HasS3SecretKey    bool         `json:"has_s3_secret_key"`
	S3PathStyle       bool         `json:"s3_path_style"`
	GDriveFolderID    string       `json:"gdrive_folder_id"`
	GDriveAuthType    string       `json:"gdrive_auth_type"`
	GDriveClientID    string       `json:"gdrive_client_id"`
	HasGDriveSecret   bool         `json:"has_gdrive_secret"`
}

var syncManagedFiles = []string{
	"vault.enc",
	"sessions.json",
	"snippets.json",
	"tunnels.json",
	"known_hosts",
}
