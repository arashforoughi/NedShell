import type {
  CredentialMeta,
  CredentialPayload,
  FileEntry,
  KnownHost,
  Session,
  SessionsResponse,
  VaultStatus,
} from './types';

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data as T;
}

export const api = {
  getStatus: () => request<VaultStatus>('/api/status'),

  unlockVault: (masterPassword: string) =>
    request<{ unlocked: boolean }>('/api/vault/unlock', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ master_password: masterPassword }),
    }),

  lockVault: () => request<{ unlocked: boolean }>('/api/vault/lock', { method: 'POST' }),

  getSessions: () => request<SessionsResponse>('/api/sessions'),

  saveSession: (session: Session) =>
    request<Session>('/api/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(session),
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

  deleteCredential: (id: string) =>
    request<{ deleted: string }>(`/api/credentials/${id}`, { method: 'DELETE' }),

  getKnownHosts: () => request<KnownHost[]>('/api/known-hosts'),

  deleteKnownHost: (id: string) =>
    request<{ deleted: string }>(`/api/known-hosts/${id}`, { method: 'DELETE' }),

  syncPull: () => request<{ status: string }>('/api/sync/pull', { method: 'POST' }),
  syncPush: () => request<{ status: string }>('/api/sync/push', { method: 'POST' }),

  sftpList: (sessionId: string, dir = '') =>
    request<{ cwd: string; entries: FileEntry[] }>(
      `/api/sftp/${sessionId}/list?path=${encodeURIComponent(dir)}`
    ),

  sftpDownloadUrl: (sessionId: string, remotePath: string) =>
    `/api/sftp/${sessionId}/download?path=${encodeURIComponent(remotePath)}`,

  sftpUpload: async (sessionId: string, targetDir: string, file: File) => {
    const form = new FormData();
    form.append('file', file);
    return request<{ uploaded: string }>(
      `/api/sftp/${sessionId}/upload?path=${encodeURIComponent(targetDir)}`,
      { method: 'POST', body: form }
    );
  },
};
