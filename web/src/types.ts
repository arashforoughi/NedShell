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
  initialized: boolean;
  unlocked: boolean;
  sync_enabled: boolean;
}

export interface OpenTab {
  tabId: string;
  session: Session;
}
