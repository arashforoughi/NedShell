export interface UpdateProgress {
  active: boolean;
  phase: 'idle' | 'checking' | 'downloading' | 'installing' | 'relaunching' | 'completed' | 'error';
  tag_name: string;
  latest_version: string;
  asset_name: string;
  html_url: string;
  pkg_kind: string;
  downloaded_bytes: number;
  total_bytes: number;
  percent: number;
  speed_bps: number;
  eta_seconds: number;
  installed: boolean;
  relaunching: boolean;
  download_path?: string;
  message: string;
  error?: string;
  updated_at: string;
}

interface NedShellDesktopBridge {
  getWindowFullscreen: () => Promise<{ supported: boolean; fullscreen: boolean }>;
  toggleWindowFullscreen: () => Promise<{ supported: boolean; fullscreen: boolean }>;
  getWindowInfo: () => Promise<{
    desktop: boolean;
    platform: string;
    frameless: boolean;
    maximized: boolean;
    fullscreen: boolean;
  }>;
  minimizeWindow: () => Promise<{ ok: boolean }>;
  toggleMaximizeWindow: () => Promise<{ ok: boolean; maximized: boolean }>;
  closeWindow: () => Promise<{ ok: boolean }>;
  getWindowPosition: () => Promise<{ supported: boolean; x: number; y: number }>;
  setWindowPosition: (x: number, y: number) => Promise<{ ok: boolean }>;
}

function getDesktopBridge(): NedShellDesktopBridge | null {
  if (typeof window === 'undefined') return null;
  const bridge = (window as unknown as { nedShellDesktop?: NedShellDesktopBridge }).nedShellDesktop;
  return bridge ?? null;
}

export interface SftpTransferProgress {
  file_name: string;
  sent: number;
  total: number;
  percent: number;
  files_done: number;
  files_total: number;
}

import type {StorageConfig, StorageConfigPayload, AuditEvent, TmuxSessionsResponse } from "./types";
import type {
  CredentialMeta,
  CredentialPayload,
  FileEntry,
  HostTelemetry,
  KnownHost,
  Session,
  SessionsResponse,
  Snippet,
  VaultStatus,
  TunnelItem,
  TunnelRule,
  SSHConfigPreview,
  SyncConfigPayload,
  SyncStatusResponse,
  VpnProfile,
  VpnStatus,
} from './types';

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data as T;
}

export interface WeatherDaily {
  date: string;
  weather_code: number;
  condition: string;
  temp_max_c: number;
  temp_min_c: number;
}

export interface WeatherResponse {
  provider: string;
  city: string;
  country?: string;
  latitude: number;
  longitude: number;
  timezone?: string;
  updated_at: string;
  current: {
    temp_c: number;
    feels_like_c: number;
    humidity: number;
    wind_kmh: number;
    weather_code: number;
    condition: string;
    is_day: boolean;
  };
  daily: WeatherDaily[];
}

export interface WeatherCity {
  name: string;
  admin1?: string;
  country: string;
  country_code?: string;
  latitude: number;
  longitude: number;
}

export interface LocalInterfaceInfo {
  name: string;
  ip: string;
  is_primary?: boolean;
}

export interface NetworkInfoResponse {
  public: {
    ip: string;
    country: string;
    country_code: string;
    region?: string;
    city?: string;
    isp?: string;
    asn?: number;
    provider: string;
    error?: string;
  };
  private_ip: string;
  private_interface?: string;
  interfaces: LocalInterfaceInfo[];
  updated_at: string;
}

export const api = {
  createTunnel: (rule: Omit<TunnelRule, 'id'>) =>
    request<TunnelRule>('/api/tunnels', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(rule),
    }),

  getStorageConfig: () =>
    request<StorageConfig>('/api/storage/config', { cache: 'no-store' }),

  saveStorageConfig: (payload: StorageConfigPayload) =>
    request<StorageConfig>('/api/storage/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  testStorageConfig: (payload: StorageConfigPayload) =>
    request<{ ok: boolean }>('/api/storage/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  disconnectStorageConfig: () =>
    request<StorageConfig>('/api/storage/config', { method: 'DELETE' }),

  getStatus: () => request<VaultStatus>('/api/status'),

  unlockVault: (master_password: string, pin?: string) =>
    request<{ unlocked: boolean }>('/api/vault/unlock', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(pin ? { master_password, pin } : { master_password }),
    }),

  changeMasterPassword: (current_password: string, new_password: string, pin?: string) =>
    request<{ ok: boolean; pin_enabled: boolean }>('/api/vault/password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ current_password, new_password, pin: pin || '' }),
    }),

  unlockVaultWithPin: (pin: string) =>
    request<{ unlocked: boolean }>('/api/vault/unlock', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin }),
    }),

  setVaultPin: (pin: string) =>
    request<{ pin_enabled: boolean }>('/api/vault/pin', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin }),
    }),

  lockVault: () => request<{ unlocked: boolean }>('/api/vault/lock', { method: 'POST' }),

  getTunnels: () => request<TunnelItem[]>('/api/tunnels'),

  saveTunnel: (rule: TunnelRule) =>
    request<TunnelRule>('/api/tunnels', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(rule),
    }),

  deleteTunnel: (id: string) =>
    request<{ deleted: string }>(`/api/tunnels/${id}`, { method: 'DELETE' }),

  startTunnel: (id: string) =>
    request<TunnelItem>(`/api/tunnels/${id}/start`, { method: 'POST' }),

  stopTunnel: (id: string) =>
    request<TunnelItem>(`/api/tunnels/${id}/stop`, { method: 'POST' }),

  getSnippets: () => request<Snippet[]>('/api/snippets'),

  saveSnippet: (snippet: Snippet) =>
    request<Snippet>('/api/snippets', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(snippet),
    }),

  deleteSnippet: (id: string) =>
    request<{ deleted: string }>(`/api/snippets/${id}`, { method: 'DELETE' }),

  login: (username: string, password: string) =>
    request<{ authenticated: boolean }>('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    }),

  logout: () => request<{ authenticated: boolean }>('/api/auth/logout', { method: 'POST' }),

  previewSSHConfig: (payload: {
    format?: 'ssh_config' | 'tabby' | 'mobaxterm' | 'putty' | 'termius';
    config_text: string;
    default_folder: string;
    default_user: string;
    default_credential_id: string;
  }) =>
    request<SSHConfigPreview>('/api/import/ssh-config/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  commitSSHConfig: (payload: {
    sessions: Session[];
    new_credentials: CredentialPayload[];
  }) =>
    request<{ imported: number }>('/api/import/ssh-config/commit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  getSessions: () => request<SessionsResponse>('/api/sessions'),

  readClipboard: () => request<{ text: string }>('/api/clipboard'),

  getClipboardHistory: () => request<{ items: { id: string; text: string; created_at: string }[] }>('/api/clipboard/history'),

  deleteClipboardHistory: (id?: string) =>
    request<{ ok?: boolean }>(id ? `/api/clipboard/history?id=${encodeURIComponent(id)}` : '/api/clipboard/history', {
      method: 'DELETE',
    }),

  writeClipboard: (text: string) =>
    request<{ ok?: boolean }>('/api/clipboard', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
    }),

  saveSSHConfigSettings: (payload: { hidden?: boolean; credential_id?: string }) =>
    request<{ hidden?: boolean; credential_id?: string }>('/api/ssh-config/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  updateSessionCredential: (sessionId: string, credentialId: string) =>
    request<{ ok?: boolean }>(`/api/sessions/${encodeURIComponent(sessionId)}/credential`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ credential_id: credentialId }),
    }),

  saveSession: (session: Session) =>
    request<Session>('/api/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(session),
    }),

  reorderSessions: (sessions: Session[]) =>
    request<{ ok: boolean }>('/api/sessions/reorder', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessions }),
    }),

  createFolder: (name: string) =>
    request<{ id: string; name: string }>('/api/folders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name }),
    }),

  renameFolder: (oldName: string, newName: string) =>
    request<{ ok: boolean }>('/api/folders/rename', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ old_name: oldName, new_name: newName }),
    }),

  dissolveFolder: (name: string) =>
    request<{ ok: boolean }>('/api/folders/dissolve', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name }),
    }),

  reorderFolders: (folders: string[]) =>
    request<{ ok: boolean }>('/api/folders/reorder', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ folders }),
    }),

  deployPublicKey: (
    sessionId: string,
    payload: { credential_id: string; switch_credential: boolean }
  ) =>
    request<{
      deployed: boolean;
      already_present: boolean;
      switched_credential: boolean;
      session?: Session;
    }>(`/api/sessions/${encodeURIComponent(sessionId)}/copy-id`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  deleteSession: (id: string) =>
    request<{ deleted: string }>(`/api/sessions/${id}`, { method: 'DELETE' }),

  getCredentials: () => request<CredentialMeta[]>('/api/credentials'),

  saveCredential: (cred: CredentialPayload) =>
    request<CredentialMeta>('/api/credentials', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(cred),
    }),

  generateCredential: (payload: {
    name: string;
    algorithm: 'ed25519' | 'rsa';
    passphrase?: string;
    comment?: string;
  }) =>
    request<CredentialMeta>('/api/credentials/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  deleteCredential: (id: string) =>
    request<{ deleted: string }>(`/api/credentials/${id}`, { method: 'DELETE' }),

  getKnownHosts: () => request<KnownHost[]>('/api/known-hosts'),

  deleteKnownHost: (id: string) =>
    request<{ deleted: string }>(`/api/known-hosts/${id}`, { method: 'DELETE' }),

  getWindowFullscreen: () => {
    const b = getDesktopBridge();
    if (b) return b.getWindowFullscreen();
    return request<{ supported: boolean; fullscreen: boolean }>('/api/window/fullscreen');
  },
  toggleWindowFullscreen: () => {
    const b = getDesktopBridge();
    if (b) return b.toggleWindowFullscreen();
    return request<{ supported: boolean; fullscreen: boolean }>('/api/window/fullscreen', {
      method: 'POST',
    });
  },
  getWindowInfo: () => {
    const b = getDesktopBridge();
    if (b) return b.getWindowInfo();
    return request<{
      desktop: boolean;
      platform: string;
      frameless: boolean;
      maximized: boolean;
      fullscreen: boolean;
    }>('/api/window/info');
  },
  minimizeWindow: () => {
    const b = getDesktopBridge();
    if (b) return b.minimizeWindow();
    return request<{ ok: boolean }>('/api/window/minimize', { method: 'POST' });
  },
  toggleMaximizeWindow: () => {
    const b = getDesktopBridge();
    if (b) return b.toggleMaximizeWindow();
    return request<{ ok: boolean; maximized: boolean }>('/api/window/maximize', { method: 'POST' });
  },
  closeWindow: () => {
    const b = getDesktopBridge();
    if (b) return b.closeWindow();
    return request<{ ok: boolean }>('/api/window/close', { method: 'POST' });
  },
  getWindowPosition: () => {
    const b = getDesktopBridge();
    if (b) return b.getWindowPosition();
    return request<{ supported: boolean; x: number; y: number }>('/api/window/position');
  },
  setWindowPosition: (x: number, y: number) => {
    const b = getDesktopBridge();
    if (b) return b.setWindowPosition(x, y);
    return request<{ ok: boolean }>('/api/window/position', {
      method: 'POST',
      body: JSON.stringify({ x, y }),
    });
  },
  openExternalURL: (url: string) =>
    request<{ ok: boolean }>('/api/system/open-url', {
      method: 'POST',
      body: JSON.stringify({ url }),
    }),
  syncPull: () =>
    request<{
      ok?: boolean;
      status?: string;
      files?: string[];
      branch?: string;
      changed?: boolean;
      sessions_count?: number;
      folders_count?: number;
      vault_locked?: boolean;
    }>('/api/sync/pull', { method: 'POST' }),
  syncPush: () =>
    request<{
      ok?: boolean;
      status?: string;
      files?: string[];
      branch?: string;
      changed?: boolean;
      sessions_count?: number;
      folders_count?: number;
    }>('/api/sync/push', { method: 'POST' }),

  sftpList: (sessionId: string, dir = '') =>
    request<{ cwd: string; entries: FileEntry[] }>(
      `/api/sftp/${encodeURIComponent(sessionId)}/list?path=${encodeURIComponent(dir)}`
    ),

  sftpDownloadUrl: (sessionId: string, remotePath: string) =>
    `/api/sftp/${encodeURIComponent(sessionId)}/download?path=${encodeURIComponent(remotePath)}`,

  sftpSaveToDownloads: (sessionId: string, remotePath: string) =>
    request<{ saved_path: string }>(
      `/api/sftp/${encodeURIComponent(sessionId)}/save-local`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: remotePath }),
      }
    ),

  sftpUpload: async (sessionId: string, targetDir: string, file: File) => {
    const form = new FormData();
    form.append('file', file);
    return request<{ uploaded: string }>(
      `/api/sftp/${encodeURIComponent(sessionId)}/upload?path=${encodeURIComponent(targetDir)}`,
      { method: 'POST', body: form }
    );
  },

  sftpRead: (sessionId: string, remotePath: string) =>
    request<{ path: string; content: string; mode: string }>(
      `/api/sftp/${encodeURIComponent(sessionId)}/read?path=${encodeURIComponent(remotePath)}`
    ),

  sftpWrite: (sessionId: string, remotePath: string, content: string) =>
    request<{ saved: string }>(`/api/sftp/${encodeURIComponent(sessionId)}/write`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: remotePath, content }),
    }),

  sftpMkdir: (sessionId: string, remotePath: string) =>
    request<{ created: string }>(`/api/sftp/${encodeURIComponent(sessionId)}/mkdir`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: remotePath }),
    }),

  sftpRename: (sessionId: string, oldPath: string, newPath: string) =>
    request<{ renamed: string }>(`/api/sftp/${encodeURIComponent(sessionId)}/rename`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ old_path: oldPath, new_path: newPath }),
    }),

  sftpChmod: (sessionId: string, remotePath: string, mode: string) =>
    request<{ path: string; mode: string }>(`/api/sftp/${encodeURIComponent(sessionId)}/chmod`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: remotePath, mode }),
    }),

  sftpDelete: (sessionId: string, remotePath: string) =>
    request<{ deleted: string }>(
      `/api/sftp/${encodeURIComponent(sessionId)}/entry?path=${encodeURIComponent(remotePath)}`,
      { method: 'DELETE' }
    ),
  getTelemetry: (sessionId: string, mount?: string) =>
    request<HostTelemetry>(`/api/telemetry/${encodeURIComponent(sessionId)}${mount ? `?mount=${encodeURIComponent(mount)}` : ''}`),
  quickConnect: (payload: {
    host: string;
    port: number;
    username: string;
    credential_id?: string;
    password?: string;
    private_key?: string;
    passphrase?: string;
    jump_host_ids?: string[]; agent_forward?: boolean;
  }) =>
    request<Session>('/api/sessions/quick', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  getSyncConfig: () => request<SyncStatusResponse>('/api/sync/config'),

  saveSyncConfig: (payload: SyncConfigPayload) =>
    request<SyncStatusResponse>('/api/sync/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  testSyncConfig: (payload: SyncConfigPayload) =>
    request<{ ok: boolean }>('/api/sync/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),


  async sftpBrowse(sessionId: string, dirPath: string): Promise<{
    cwd: string;
    entries: Array<{
      name: string;
      path: string;
      size: number;
      mode: string;
      octal_mode?: string;
      is_dir: boolean;
      mod_time?: string;
    }>;
  }> {
    const q = new URLSearchParams({ path: dirPath });
    const res = await fetch(`/api/sftp/${encodeURIComponent(sessionId)}/list?${q.toString()}`);
    if (!res.ok) throw new Error(await res.text());
    return res.json();
  },

  async sftpTransfer(
    srcSessionId: string,
    srcPath: string,
    dstSessionId: string,
    dstDir: string
  ): Promise<{ transferred: string }> {
    const res = await fetch("/api/sftp/transfer", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        src_session_id: srcSessionId,
        src_path: srcPath,
        dst_session_id: dstSessionId,
        dst_dir: dstDir,
      }),
    });
    if (!res.ok) throw new Error(await res.text());
    return res.json();
  },

  async sftpTransferWithProgress(
    srcSessionId: string,
    srcPath: string,
    dstSessionId: string,
    dstDir: string,
    onProgress: (p: SftpTransferProgress) => void,
    signal?: AbortSignal
  ): Promise<{ transferred: string }> {
    const res = await fetch("/api/sftp/transfer-stream", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        src_session_id: srcSessionId,
        src_path: srcPath,
        dst_session_id: dstSessionId,
        dst_dir: dstDir,
      }),
      signal,
    });
    if (!res.ok) {
      throw new Error((await res.text()) || `Transfer failed (${res.status})`);
    }
    if (!res.body) {
      return this.sftpTransfer(srcSessionId, srcPath, dstSessionId, dstDir);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let transferred = "";

    const handleLine = (rawLine: string) => {
      const line = rawLine.trim();
      if (!line) return;
      const evt = JSON.parse(line) as {
        type: "progress" | "done" | "error";
        file_name?: string;
        sent?: number;
        total?: number;
        percent?: number;
        files_done?: number;
        files_total?: number;
        transferred?: string;
        error?: string;
      };
      if (evt.type === "progress") {
        onProgress({
          file_name: evt.file_name || "",
          sent: evt.sent || 0,
          total: evt.total || 0,
          percent: evt.percent || 0,
          files_done: evt.files_done || 0,
          files_total: evt.files_total || 0,
        });
      } else if (evt.type === "done") {
        transferred = evt.transferred || "";
        onProgress({
          file_name: evt.file_name || "",
          sent: evt.sent || 0,
          total: evt.total || 0,
          percent: 100,
          files_done: evt.files_total || 1,
          files_total: evt.files_total || 1,
        });
      } else if (evt.type === "error") {
        throw new Error(evt.error || "Transfer failed");
      }
    };

    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let nlIdx = buffer.indexOf("\n");
        while (nlIdx !== -1) {
          const line = buffer.slice(0, nlIdx);
          buffer = buffer.slice(nlIdx + 1);
          handleLine(line);
          nlIdx = buffer.indexOf("\n");
        }
      }
      buffer += decoder.decode();
      if (buffer.trim()) {
        handleLine(buffer);
      }
    } finally {
      reader.releaseLock();
    }

    return { transferred };
  },

  async sftpCalcDirSize(sessionId: string, targetPath: string): Promise<{ path: string; size: number }> {
    const q = new URLSearchParams({ path: targetPath });
    const res = await fetch(`/api/sftp/${encodeURIComponent(sessionId)}/du?${q.toString()}`);
    if (!res.ok) throw new Error(await res.text());
    return res.json();
  },

  sftpFileDownloadUrl(sessionId: string, filePath: string): string {
    const q = new URLSearchParams({ path: filePath });
    return `/api/sftp/${encodeURIComponent(sessionId)}/download?${q.toString()}`;
  },

  async sftpSaveToDownloadsWithProgress(
    sessionId: string,
    remotePath: string,
    onProgress: (p: SftpTransferProgress) => void,
    signal?: AbortSignal
  ): Promise<{ saved_path: string }> {
    const res = await fetch(`/api/sftp/${encodeURIComponent(sessionId)}/save-local-stream`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: remotePath }),
      signal,
    });
    if (!res.ok) {
      throw new Error((await res.text()) || `Download failed (${res.status})`);
    }
    if (!res.body) {
      return this.sftpSaveToDownloads(sessionId, remotePath);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let savedPath = "";

    const handleLine = (rawLine: string) => {
      const line = rawLine.trim();
      if (!line) return;
      const evt = JSON.parse(line) as {
        type: "progress" | "done" | "error";
        file_name?: string;
        sent?: number;
        total?: number;
        percent?: number;
        files_done?: number;
        files_total?: number;
        saved_path?: string;
        error?: string;
      };
      if (evt.type === "progress") {
        onProgress({
          file_name: evt.file_name || "",
          sent: evt.sent || 0,
          total: evt.total || 0,
          percent: evt.percent || 0,
          files_done: evt.files_done || 0,
          files_total: evt.files_total || 0,
        });
      } else if (evt.type === "done") {
        savedPath = evt.saved_path || "";
        onProgress({
          file_name: evt.file_name || "",
          sent: evt.sent || 0,
          total: evt.total || 0,
          percent: 100,
          files_done: evt.files_total || 1,
          files_total: evt.files_total || 1,
        });
      } else if (evt.type === "error") {
        throw new Error(evt.error || "Download failed");
      }
    };

    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let nlIdx = buffer.indexOf("\n");
        while (nlIdx !== -1) {
          const line = buffer.slice(0, nlIdx);
          buffer = buffer.slice(nlIdx + 1);
          handleLine(line);
          nlIdx = buffer.indexOf("\n");
        }
      }
      buffer += decoder.decode();
      if (buffer.trim()) {
        handleLine(buffer);
      }
    } finally {
      reader.releaseLock();
    }

    return { saved_path: savedPath };
  },

  sftpUploadWithProgress(
    sessionId: string,
    dirPath: string,
    file: File,
    onProgress: (pct: number) => void,
    options?: { onBytes?: (loaded: number, total: number) => void; signal?: AbortSignal }
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      const q = new URLSearchParams({ path: dirPath });
      const form = new FormData();
      form.append("file", file);

      const xhr = new XMLHttpRequest();
      const onAbort = () => {
        xhr.abort();
      };
      if (options?.signal) {
        if (options.signal.aborted) {
          const abortErr = new Error("Upload cancelled");
          abortErr.name = "AbortError";
          reject(abortErr);
          return;
        }
        options.signal.addEventListener("abort", onAbort, { once: true });
      }
      const cleanup = () => {
        options?.signal?.removeEventListener("abort", onAbort);
      };

      xhr.open("POST", `/api/sftp/${encodeURIComponent(sessionId)}/upload?${q.toString()}`);
      xhr.upload.onprogress = (ev) => {
        const total = ev.lengthComputable && ev.total > 0 ? ev.total : file.size;
        if (total > 0) {
          const pct = Math.min(100, Math.round((ev.loaded / total) * 100));
          onProgress(pct);
          options?.onBytes?.(ev.loaded, total);
        }
      };
      xhr.onload = () => {
        cleanup();
        if (xhr.status >= 200 && xhr.status < 300) {
          onProgress(100);
          options?.onBytes?.(file.size, file.size);
          resolve();
        } else {
          reject(new Error(xhr.responseText || `Upload failed (${xhr.status})`));
        }
      };
      xhr.onabort = () => {
        cleanup();
        const abortErr = new Error("Upload cancelled");
        abortErr.name = "AbortError";
        reject(abortErr);
      };
      xhr.onerror = () => {
        cleanup();
        reject(new Error("Network error during SFTP upload"));
      };
      xhr.send(form);
    });
  },

  async getAuditLogs(category = "all", q = ""): Promise<{ events: AuditEvent[] }> {
    const params = new URLSearchParams();
    if (category && category !== "all") params.set("category", category);
    if (q.trim()) params.set("q", q.trim());
    const qs = params.toString();
    const res = await fetch(qs ? `/api/audit?${qs}` : "/api/audit");
    if (!res.ok) throw new Error(await res.text());
    return res.json();
  },

  async clearAuditLogs(): Promise<void> {
    const res = await fetch("/api/audit", { method: "DELETE" });
    if (!res.ok) throw new Error(await res.text());
  },

  async getTmuxSessions(sessionId: string): Promise<TmuxSessionsResponse> {
    const res = await fetch(`/api/tmux/${encodeURIComponent(sessionId)}/sessions`);
    if (!res.ok) throw new Error(await res.text());
    return res.json();
  },

  async killTmuxSessions(
    sessionId: string,
    names: string[],
    killServer = false
  ): Promise<void> {
    const res = await fetch(`/api/tmux/${encodeURIComponent(sessionId)}/kill`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ names, kill_server: killServer }),
    });
    if (!res.ok) throw new Error(await res.text());
  },

  getPreferences: () =>
    request<{
      terminal_settings?: Record<string, unknown>;
      ui_state?: Record<string, unknown>;
      recording_history_limit?: number;
    }>('/api/preferences'),

  savePreferences: (payload: {
    terminal_settings?: Record<string, unknown>;
    ui_state?: Record<string, unknown>;
    recording_history_limit?: number;
  }) =>
    request<{
      terminal_settings?: Record<string, unknown>;
      recording_history_limit?: number;
    }>('/api/preferences', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  getRecordings: () =>
    request<{
      limit: number;
      items: Array<{
        id: string;
        title: string;
        subtitle?: string;
        session_id?: string;
        created_at: string;
        duration_sec: number;
        event_count: number;
        size_bytes: number;
      }>;
    }>('/api/recordings'),

  saveRecording: (payload: {
    title: string;
    subtitle?: string;
    session_id?: string;
    cast_data: string;
    duration_sec: number;
    event_count: number;
  }) =>
    request<{
      id: string;
      title: string;
      subtitle?: string;
      session_id?: string;
      created_at: string;
      duration_sec: number;
      event_count: number;
      size_bytes: number;
    }>('/api/recordings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  getRecordingById: (id: string) =>
    request<{
      meta: {
        id: string;
        title: string;
        subtitle?: string;
        session_id?: string;
        created_at: string;
        duration_sec: number;
        event_count: number;
        size_bytes: number;
      };
      cast_data: string;
    }>(`/api/recordings/${encodeURIComponent(id)}`),

  deleteRecording: (id: string) =>
    request<{ deleted: string }>(`/api/recordings/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  updateRecordingSettings: (limit: number) =>
    request<{
      limit: number;
      items: Array<{
        id: string;
        title: string;
        subtitle?: string;
        session_id?: string;
        created_at: string;
        duration_sec: number;
        event_count: number;
        size_bytes: number;
      }>;
    }>('/api/recordings/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ limit }),
    }),

  saveRecordingToDownloads: (filename: string, content: string) =>
    request<{ saved_path: string }>('/api/recordings/save-local', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ filename, content }),
    }),

  getWeather: (params: {
    lat: number;
    lon: number;
    city: string;
    country?: string;
    refresh?: boolean;
  }) => {
    const q = new URLSearchParams({
      lat: String(params.lat),
      lon: String(params.lon),
      city: params.city,
    });
    if (params.country) q.set('country', params.country);
    if (params.refresh) q.set('refresh', '1');
    return request<WeatherResponse>(`/api/weather?${q.toString()}`);
  },

  searchWeatherCities: (q: string) =>
    request<{ results: WeatherCity[] }>(`/api/weather/cities?q=${encodeURIComponent(q)}`),

  getNetworkInfo: (refresh = false) =>
    request<NetworkInfoResponse>(`/api/network/info${refresh ? '?refresh=1' : ''}`),

    checkForUpdate: () =>
    request<{
      current_version: string;
      latest_version: string;
      tag_name: string;
      html_url: string;
      download_url?: string;
      release_notes?: string;
      published_at?: string;
      pkg_kind?: string;
      update_available: boolean;
      platform?: string;
      asset_name?: string;
    }>('/api/update/check'),

  getUpdateProgress: () => request<UpdateProgress>('/api/update/progress'),
  cancelUpdate: () =>
    request<{ ok: boolean; progress: UpdateProgress }>('/api/update/cancel', {
      method: 'POST',
    }),
  applyUpdate: () =>
    request<{
      ok: boolean;
      started?: boolean;
      already_running?: boolean;
      progress?: UpdateProgress;
      installed?: boolean;
      relaunching?: boolean;
      tag_name?: string;
      html_url?: string;
      asset_name?: string;
      download_path?: string;
      message?: string;
    }>('/api/update/apply', {
      method: 'POST',
    }),

  getRdpStatus: () => request<RdpStatus>('/api/rdp/status'),

  startLocalGuacd: () =>
    request<RdpStatus>('/api/rdp/guacd/start', { method: 'POST' }),

  launchNativeRdp: (sessionId: string, client?: string) =>
    request<{ ok: boolean; client: string }>(
      `/api/rdp/${encodeURIComponent(sessionId)}/launch-native`,
      {
        method: 'POST',
        body: JSON.stringify(client ? { client } : {}),
      }
    ),

  getVpnStatus: () => request<VpnStatus>('/api/vpn/status', { cache: 'no-store' }),

  getVpnProfiles: () => request<VpnProfile[]>('/api/vpn/profiles', { cache: 'no-store' }),

  saveVpnProfile: (profile: Omit<VpnProfile, 'id'> & { id?: string }) =>
    request<VpnProfile>('/api/vpn/profiles', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(profile),
    }),

  deleteVpnProfile: (id: string) =>
    request<{ deleted: string }>(`/api/vpn/profiles/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  startVpn: (payload: {
    profile_id?: string;
    profile_name?: string;
    session_id?: string;
    subnets?: string[];
    exclude_ips?: string[];
    dns?: boolean;
    compression?: boolean;
    extra_args?: string;
    sudo_password?: string;
  }) =>
    request<VpnStatus>('/api/vpn/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  stopVpn: () => request<VpnStatus>('/api/vpn/stop', { method: 'POST' }),

  getRdpFile: (sessionId: string) =>
    request<{ filename: string; content: string }>(
      `/api/rdp/${encodeURIComponent(sessionId)}/file`
    ),
};

export interface RdpStatus {
  guacd_reachable: boolean;
  guacd_address: string;
  guacd_installed: boolean;
  guacd_path?: string;
  guacd_managed_by_app: boolean;
  docker_available: boolean;
  platform: string;
  native_clients?: string[];
  preferred_native?: string;
  install_hint: string;
  docker_command: string;
  in_container: boolean;
}
