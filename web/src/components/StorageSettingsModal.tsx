import { useEffect, useState } from 'react';
import { useEscapeKey } from '../hooks/usePanelDismiss';
import {
  CheckCircle2,
  Cloud,
  CloudUpload,
  Database,
  FolderGit2,
  HardDrive,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../api';
import type { StorageConfig, StorageProviderType } from '../types';

interface StorageSettingsModalProps {
  onSaved: () => void;
  onClose: () => void;
}

export function StorageSettingsModal({ onSaved, onClose }: StorageSettingsModalProps) {
  useEscapeKey(onClose);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [pushing, setPushing] = useState(false);
  const [testing, setTesting] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [error, setError] = useState('');
  const [testSuccess, setTestSuccess] = useState('');

  const [provider, setProvider] = useState<StorageProviderType>('local');
  const [existing, setExisting] = useState<StorageConfig | null>(null);

  // Git fields
  const [repoURL, setRepoURL] = useState('');
  const [branch, setBranch] = useState('main');
  const [gitToken, setGitToken] = useState('');

  // S3 fields
  const [s3Endpoint, setS3Endpoint] = useState('');
  const [s3Bucket, setS3Bucket] = useState('');
  const [s3Region, setS3Region] = useState('us-east-1');
  const [s3Prefix, setS3Prefix] = useState('nedshell');
  const [s3AccessKey, setS3AccessKey] = useState('');
  const [s3SecretKey, setS3SecretKey] = useState('');

  // WebDAV / Drive bridge fields
  const [webdavURL, setWebdavURL] = useState('');
  const [webdavUsername, setWebdavUsername] = useState('');
  const [webdavPassword, setWebdavPassword] = useState('');

  useEffect(() => {
    api
      .getStorageConfig()
      .then((cfg) => {
        setExisting(cfg);
        setProvider(cfg.provider || 'local');
        setRepoURL(cfg.repo_url || '');
        setBranch(cfg.branch || 'main');
        setS3Endpoint(cfg.s3_endpoint || '');
        setS3Bucket(cfg.s3_bucket || '');
        setS3Region(cfg.s3_region || 'us-east-1');
        setS3Prefix(cfg.s3_prefix || 'nedshell');
        setS3AccessKey(cfg.s3_access_key || '');
        setWebdavURL(cfg.webdav_url || '');
        setWebdavUsername(cfg.webdav_username || '');
      })
      .catch((err) => setError((err as Error).message))
      .finally(() => setLoading(false));
  }, []);

  const buildPayload = () => ({
    provider,
    repo_url: repoURL,
    branch,
    git_token: gitToken,
    s3_endpoint: s3Endpoint,
    s3_bucket: s3Bucket,
    s3_region: s3Region,
    s3_prefix: s3Prefix,
    s3_access_key: s3AccessKey,
    s3_secret_key: s3SecretKey,
    webdav_url: webdavURL,
    webdav_username: webdavUsername,
    webdav_password: webdavPassword,
  });

  const handleTest = async () => {
    setError('');
    setTestSuccess('');
    setTesting(true);
    try {
      await api.testStorageConfig(buildPayload());
      setTestSuccess('Connection verified successfully');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setTesting(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setTestSuccess('');
    setSaving(true);
    try {
      const saved = await api.saveStorageConfig(buildPayload());
      setExisting(saved);
      setGitToken('');
      setS3SecretKey('');
      setWebdavPassword('');
      onSaved();
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const handleDisconnect = async () => {
    setError('');
    setTestSuccess('');
    setDisconnecting(true);
    try {
      const reset = await api.disconnectStorageConfig();
      setExisting(reset);
      setProvider('local');
      setRepoURL('');
      setBranch('main');
      setGitToken('');
      setS3Endpoint('');
      setS3Bucket('');
      setS3Region('us-east-1');
      setS3Prefix('nedshell');
      setS3AccessKey('');
      setS3SecretKey('');
      setWebdavURL('');
      setWebdavUsername('');
      setWebdavPassword('');
      setConfirmDisconnect(false);
      onSaved();
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setDisconnecting(false);
    }
  };

  const handleSaveAndPush = async () => {
    setError('');
    setTestSuccess('');
    setPushing(true);
    try {
      const saved = await api.saveStorageConfig(buildPayload());
      setExisting(saved);
      await api.syncPush();
      onSaved();
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setPushing(false);
    }
  };

  const providers: { id: StorageProviderType; label: string; sub: string }[] = [
    { id: 'local', label: 'Local Volume', sub: 'Container /data only' },
    { id: 'git', label: 'Git Repository', sub: 'GitHub / GitLab / Gitea' },
    { id: 's3', label: 'S3 Object Storage', sub: 'AWS / Hetzner / MinIO' },
    { id: 'webdav', label: 'WebDAV / Drive', sub: 'Nextcloud / rclone Drive' },
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4" data-modal-backdrop="true" onMouseDown={onClose}>
      <form
        onSubmit={handleSave}
        className="w-full max-w-xl rounded-xl border border-slate-800 bg-slate-900 shadow-2xl overflow-hidden"
       onMouseDown={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <Database className="h-4 w-4 text-cyan-400" />
            <div>
              <h2 className="text-sm font-semibold text-white">
                Vault &amp; Sessions Storage Location
              </h2>
              <p className="text-[11px] text-slate-400">
                Choose where to back up and sync encrypted vault.enc &amp; sessions.json.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {loading ? (
          <div className="p-8 text-center text-xs text-slate-400">
            Loading storage configuration...
          </div>
        ) : (
          <div className="p-5 space-y-4">
            {existing?.enabled && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2 text-xs text-emerald-300">
                <span className="flex items-center gap-1.5 font-medium min-w-0">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">
                    Active backend: <strong className="uppercase">{existing.provider}</strong>
                    {existing.provider === 'git' && existing.repo_url
                      ? ` (${existing.repo_url})`
                      : existing.provider === 's3' && existing.s3_bucket
                      ? ` (${existing.s3_bucket})`
                      : existing.provider === 'webdav' && existing.webdav_url
                      ? ` (${existing.webdav_url})`
                      : ''}
                  </span>
                </span>
                {!confirmDisconnect ? (
                  <button
                    type="button"
                    disabled={disconnecting || saving || pushing || testing}
                    onClick={() => setConfirmDisconnect(true)}
                    className="inline-flex shrink-0 items-center gap-1 rounded-md border border-rose-500/40 bg-rose-500/15 px-2.5 py-1 text-[11px] font-medium text-rose-200 hover:bg-rose-500/25 disabled:opacity-50"
                    title="Disconnect and remove saved sync credentials"
                  >
                    <Trash2 className="h-3 w-3" />
                    Remove Sync
                  </button>
                ) : (
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      disabled={disconnecting}
                      onClick={() => void handleDisconnect()}
                      className="rounded-md bg-rose-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-rose-500 disabled:opacity-50"
                    >
                      {disconnecting ? 'Removing...' : 'Confirm Remove'}
                    </button>
                    <button
                      type="button"
                      disabled={disconnecting}
                      onClick={() => setConfirmDisconnect(false)}
                      className="rounded-md border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] text-slate-300 hover:text-white"
                    >
                      Cancel
                    </button>
                  </div>
                )}
              </div>
            )}

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {providers.map((p) => {
                const active = provider === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      setProvider(p.id);
                      setError('');
                      setTestSuccess('');
                    }}
                    className={`rounded-lg border p-2.5 text-left transition-colors ${
                      active
                        ? 'border-indigo-500 bg-indigo-500/15 text-white'
                        : 'border-slate-800 bg-slate-950/70 text-slate-400 hover:border-slate-700 hover:text-slate-200'
                    }`}
                  >
                    <div className="text-xs font-semibold">{p.label}</div>
                    <div className="mt-0.5 text-[10px] text-slate-500">{p.sub}</div>
                  </button>
                );
              })}
            </div>

            {provider === 'local' && (
              <div className="flex items-start gap-3 rounded-lg border border-slate-800 bg-slate-950/70 p-3.5 text-xs text-slate-300">
                <HardDrive className="h-4 w-4 text-slate-400 shrink-0 mt-0.5" />
                <div>
                  <p className="font-medium text-white">Local Volume Storage Active</p>
                  <p className="mt-1 text-slate-400">
                    Your encrypted vault and sessions are stored locally inside the mounted{' '}
                    <code className="font-mono text-cyan-300">/data</code> volume without external
                    cloud synchronization.
                  </p>
                </div>
              </div>
            )}

            {provider === 'git' && (
              <div className="space-y-3 rounded-lg border border-slate-800 bg-slate-950/60 p-3.5">
                <div className="flex items-center gap-2 text-xs font-medium text-indigo-300">
                  <FolderGit2 className="h-4 w-4" /> Git Repository Configuration
                </div>

                <div className="grid grid-cols-12 gap-2.5">
                  <div className="col-span-8">
                    <label className="block text-xs text-slate-400 mb-1">
                      Git Repository Address (HTTPS)
                    </label>
                    <input
                      required
                      placeholder="https://github.com/username/my-nedshell-vault.git"
                      value={repoURL}
                      onChange={(e) => setRepoURL(e.target.value)}
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-white focus:border-indigo-500 focus:outline-none"
                    />
                  </div>
                  <div className="col-span-4">
                    <label className="block text-xs text-slate-400 mb-1">Branch</label>
                    <input
                      required
                      placeholder="main"
                      value={branch}
                      onChange={(e) => setBranch(e.target.value)}
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-white focus:border-indigo-500 focus:outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs text-slate-400 mb-1">
                    Personal Access Token (PAT)
                  </label>
                  <input
                    type="password"
                    placeholder={
                      existing?.has_git_token
                        ? '•••••••••••••••• (saved — leave blank to keep)'
                        : 'ghp_... or glpat-...'
                    }
                    value={gitToken}
                    onChange={(e) => setGitToken(e.target.value)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-white focus:border-indigo-500 focus:outline-none"
                  />
                </div>
              </div>
            )}

            {provider === 's3' && (
              <div className="space-y-3 rounded-lg border border-slate-800 bg-slate-950/60 p-3.5">
                <div className="flex items-center gap-2 text-xs font-medium text-cyan-300">
                  <Cloud className="h-4 w-4" /> S3-Compatible Object Storage
                </div>

                <div className="grid grid-cols-12 gap-2.5">
                  <div className="col-span-7">
                    <label className="block text-xs text-slate-400 mb-1">Endpoint URL</label>
                    <input
                      required
                      placeholder="https://s3.us-west-2.amazonaws.com"
                      value={s3Endpoint}
                      onChange={(e) => setS3Endpoint(e.target.value)}
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-white focus:border-indigo-500 focus:outline-none"
                    />
                  </div>
                  <div className="col-span-5">
                    <label className="block text-xs text-slate-400 mb-1">Bucket Name</label>
                    <input
                      required
                      placeholder="my-nedshell-backups"
                      value={s3Bucket}
                      onChange={(e) => setS3Bucket(e.target.value)}
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-white focus:border-indigo-500 focus:outline-none"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-xs text-slate-400 mb-1">Region</label>
                    <input
                      required
                      placeholder="us-west-2"
                      value={s3Region}
                      onChange={(e) => setS3Region(e.target.value)}
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-white focus:border-indigo-500 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-400 mb-1">Folder Prefix</label>
                    <input
                      placeholder="nedshell"
                      value={s3Prefix}
                      onChange={(e) => setS3Prefix(e.target.value)}
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-white focus:border-indigo-500 focus:outline-none"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-xs text-slate-400 mb-1">Access Key ID</label>
                    <input
                      required
                      placeholder="AKIA..."
                      value={s3AccessKey}
                      onChange={(e) => setS3AccessKey(e.target.value)}
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-white focus:border-indigo-500 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-400 mb-1">Secret Access Key</label>
                    <input
                      type="password"
                      required={!existing?.has_s3_secret}
                      placeholder={
                        existing?.has_s3_secret
                          ? '•••••••••••• (saved — leave blank to keep)'
                          : 'Secret key'
                      }
                      value={s3SecretKey}
                      onChange={(e) => setS3SecretKey(e.target.value)}
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-white focus:border-indigo-500 focus:outline-none"
                    />
                  </div>
                </div>
              </div>
            )}

            {provider === 'webdav' && (
              <div className="space-y-3 rounded-lg border border-slate-800 bg-slate-950/60 p-3.5">
                <div className="text-xs font-medium text-emerald-300">
                  WebDAV Endpoint (Nextcloud, OwnCloud, or Google Drive via rclone WebDAV)
                </div>

                <div>
                  <label className="block text-xs text-slate-400 mb-1">WebDAV Folder URL</label>
                  <input
                    required
                    placeholder="https://cloud.example.com/remote.php/dav/files/user/NedShell"
                    value={webdavURL}
                    onChange={(e) => setWebdavURL(e.target.value)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-white focus:border-indigo-500 focus:outline-none"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-xs text-slate-400 mb-1">Username</label>
                    <input
                      placeholder="user"
                      value={webdavUsername}
                      onChange={(e) => setWebdavUsername(e.target.value)}
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-indigo-500 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-400 mb-1">
                      Password / App Token
                    </label>
                    <input
                      type="password"
                      placeholder={
                        existing?.has_webdav_password
                          ? '•••••••••••• (saved — leave blank to keep)'
                          : 'App password'
                      }
                      value={webdavPassword}
                      onChange={(e) => setWebdavPassword(e.target.value)}
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-indigo-500 focus:outline-none"
                    />
                  </div>
                </div>
              </div>
            )}

            {error && <p className="text-xs text-rose-400">{error}</p>}
            {testSuccess && (
              <p className="flex items-center gap-1.5 text-xs text-emerald-400">
                <CheckCircle2 className="h-3.5 w-3.5" /> {testSuccess}
              </p>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 bg-slate-950/60 px-5 py-3">
          <div>
            {provider !== 'local' && (
              <button
                type="button"
                disabled={testing || saving || pushing || loading}
                onClick={handleTest}
                className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${testing ? 'animate-spin' : ''}`} />
                {testing ? 'Testing...' : 'Test Connection'}
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg px-3 py-1.5 text-xs text-slate-400 hover:text-white"
            >
              Cancel
            </button>
            {provider !== 'local' && (
              <button
                type="button"
                disabled={saving || pushing || testing || loading}
                onClick={handleSaveAndPush}
                className="flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-xs font-medium text-emerald-300 hover:bg-emerald-500/25 disabled:opacity-50"
              >
                <CloudUpload className="h-3.5 w-3.5" />
                {pushing ? 'Pushing...' : 'Save & Push Now'}
              </button>
            )}
            <button
              type="submit"
              disabled={saving || pushing || loading}
              className="rounded-lg bg-indigo-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
            >
              {saving ? 'Saving...' : 'Save Settings'}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
