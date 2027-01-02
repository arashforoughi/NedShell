export type EnvironmentTag = string;

export interface Folder {
  id: string;
  name: string;
  parent_id?: string;
}

export interface Session {
  id: string;
  type?: 'ssh' | 'local';
  name: string;
  folder_id?: string;
  source?: 'vault' | 'ssh_config';
  environment?: EnvironmentTag;
  agent_forward?: boolean;
  host: string;
  port: number;
  username: string;
  credential_id: string;
  jump_host_ids?: string[];
  tags?: string[];
  favorite?: boolean;
  protocol?: 'ssh' | 'vnc' | 'rdp';
  domain?: string;
  ignore_cert?: boolean;
  disk_mount?: string;
}

export interface SSHConfigSettings {
  hidden?: boolean;
  credential_id?: string;
}

export interface SessionsResponse {
  folders: Folder[];
  sessions: Session[];
  ssh_config_settings?: SSHConfigSettings;
}

export interface CredentialMeta {
  id: string;
  name: string;
  type: 'password' | 'key';
  public_key?: string;
  fingerprint?: string;
  read_only?: boolean;
  source?: string;
}

export interface CredentialPayload extends CredentialMeta {
  password?: string;
  private_key?: string;
  passphrase?: string;
}

export interface FileEntry {
  name: string;
  path: string;
  size: number;
  mode: string;
  mod_time: string;
  is_dir: boolean;
}

export interface KnownHost {
  id: string;
  host: string;
  key_type: string;
  public_key: string;
  fingerprint: string;
  first_seen: string;
  last_seen: string;
}

export interface VaultStatus {
  auth_enabled: boolean;
  authenticated: boolean;
  initialized: boolean;
  unlocked: boolean;
  pin_enabled?: boolean;
  sync_enabled: boolean;
  sync_provider?: 'local' | 'git' | 's3' | 'gdrive';
  auto_lock_minutes: number;
  auth_mode?: 'password' | 'proxy';
  auth_user?: string;
  proxy_logout_url?: string;
}

export interface OpenTab {
  tabId: string;
  session: Session;
  customTitle?: string;
  initialCommand?: string;
}

export interface ImportedSessionDraft extends Session {
  identity_file?: string;
}

export interface SSHConfigPreview {
  sessions: ImportedSessionDraft[];
  identity_files: string[];
  warnings?: string[];
}

export interface Snippet {
  id: string;
  name: string;
  category?: string;
  command: string;
  auto_enter: boolean;
}

export interface TunnelRule {
  id: string;
  name: string;
  session_id: string;
  direct_host?: string;
  direct_port?: number;
  direct_user?: string;
  direct_credential_id?: string;
  type: 'local' | 'socks5' | 'remote' | 'remote';
  local_host?: string;
  local_port: number;
  remote_host?: string;
  remote_port?: number;
  auto_start?: boolean;
  auto_reconnect?: boolean;
}

export interface TunnelItem extends TunnelRule {
  running: boolean;
  reconnecting?: boolean;
  reconnect_count?: number;
  active_conns: number;
  bytes_tx: number;
  bytes_rx: number;
  started_at?: string;
  last_error?: string;
  error?: string;
}

export interface FileEntry {
  name: string;
  path: string;
  size: number;
  mode: string;
  octal_mode?: string;
  mod_time: string;
  is_dir: boolean;
}

export interface HostTelemetry {
  supported: boolean;
  load_1: number;
  load_5: number;
  load_15: number;
  cpu_cores: number;
  cpu_percent: number;
  mem_used_bytes: number;
  mem_total_bytes: number;
  mem_percent: number;
  disk_mount?: string;
  disk_mounts?: string[];
  disk_used_bytes: number;
  disk_total_bytes: number;
  disk_percent: number;
  net_rx_bytes_per_sec?: number;
  net_tx_bytes_per_sec?: number;
  net_supported?: boolean;
  uptime_seconds: number;
  collected_at: string;
  error?: string;
}

export type SyncProviderType = 'local' | 'git' | 's3' | 'gdrive';

export interface SyncStatusResponse {
  provider: SyncProviderType;
  enabled: boolean;
  from_env: boolean;
  last_sync_at?: string;
  last_sync_direction?: string;
  last_error?: string;
  git_address: string;
  git_branch: string;
  has_git_token: boolean;
  s3_endpoint: string;
  s3_region: string;
  s3_bucket: string;
  s3_prefix: string;
  s3_access_key: string;
  has_s3_secret_key: boolean;
  s3_path_style: boolean;
  gdrive_folder_id: string;
  gdrive_auth_type: 'service_account' | 'oauth2';
  gdrive_client_id: string;
  has_gdrive_secret: boolean;
}

export interface SyncConfigPayload {
  provider: SyncProviderType;
  git_address?: string;
  git_branch?: string;
  git_token?: string;
  s3_endpoint?: string;
  s3_region?: string;
  s3_bucket?: string;
  s3_prefix?: string;
  s3_access_key?: string;
  s3_secret_key?: string;
  s3_path_style?: boolean;
  gdrive_folder_id?: string;
  gdrive_auth_type?: 'service_account' | 'oauth2';
  gdrive_service_json?: string;
  gdrive_client_id?: string;
  gdrive_client_secret?: string;
  gdrive_refresh_token?: string;
}

export type StorageProviderType = 'local' | 'git' | 's3' | 'webdav';

export interface StorageConfig {
  provider: StorageProviderType;
  enabled: boolean;
  repo_url: string;
  branch: string;
  has_git_token: boolean;
  s3_endpoint: string;
  s3_bucket: string;
  s3_region: string;
  s3_prefix: string;
  s3_access_key: string;
  has_s3_secret: boolean;
  webdav_url: string;
  webdav_username: string;
  has_webdav_password: boolean;
}

export interface StorageConfigPayload {
  provider: StorageProviderType;
  repo_url?: string;
  branch?: string;
  git_token?: string;
  s3_endpoint?: string;
  s3_bucket?: string;
  s3_region?: string;
  s3_prefix?: string;
  s3_access_key?: string;
  s3_secret_key?: string;
  webdav_url?: string;
  webdav_username?: string;
  webdav_password?: string;
}

export interface AuditEvent {
  id: string;
  timestamp: string;
  category: string;
  action: string;
  target: string;
  detail?: string;
  status: string;
}

export interface TmuxSession {
  name: string;
  windows: number;
  attached: boolean;
  created_unix: number;
}

export interface TmuxSessionsResponse {
  installed: boolean;
  sessions: TmuxSession[];
  error?: string;
}


export interface VpnProfile {
  id: string;
  name: string;
  session_id: string;
  subnets: string[];
  exclude_ips?: string[];
  dns: boolean;
  compression: boolean;
  extra_args?: string;
}

export interface VpnLogEntry {
  ts: string;
  level: 'info' | 'ok' | 'warn' | 'error';
  message: string;
}

export interface VpnStatus {
  platform: string;
  supported: boolean;
  installed: boolean;
  binary_path?: string;
  in_container: boolean;
  current_user?: string;
  passwordless_sudo: boolean;
  install_hint?: string;
  sudoers_hint?: string;
  state: 'stopped' | 'connecting' | 'connected' | 'error';
  active_profile_id?: string;
  active_profile_name?: string;
  active_session_id?: string;
  resolved_route?: string;
  subnets?: string[];
  exclude_ips?: string[];
  dns: boolean;
  compression: boolean;
  command_preview?: string;
  started_at?: string;
  error?: string;
  logs: VpnLogEntry[];
}
