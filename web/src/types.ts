export interface Folder {
  id: string;
  name: string;
  parent_id?: string;
}

export interface Session {
  id: string;
  name: string;
  folder_id?: string;
  host: string;
  port: number;
  username: string;
  credential_id: string;
  jump_host_ids?: string[];
  tags?: string[];
}

export interface SessionsResponse {
  folders: Folder[];
  sessions: Session[];
}

export interface CredentialMeta {
  id: string;
  name: string;
  type: 'password' | 'key';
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
  sync_enabled: boolean;
  auto_lock_minutes: number;
}

export interface OpenTab {
  tabId: string;
  session: Session;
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
  type: 'local' | 'socks5';
  local_port: number;
  remote_host?: string;
  remote_port?: number;
}

export interface TunnelItem extends TunnelRule {
  running: boolean;
  active_conns: number;
  bytes_tx: number;
  bytes_rx: number;
  started_at?: string;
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
  disk_used_bytes: number;
  disk_total_bytes: number;
  disk_percent: number;
  uptime_seconds: number;
  collected_at: string;
  error?: string;
}
