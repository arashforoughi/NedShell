import { useEffect, useMemo, useRef, useState } from 'react';
import { useEscapeKey, useOutsideClick } from '../hooks/usePanelDismiss';
import {
  ArrowLeftRight,
  Check,
  Edit2,
  KeyRound,
  Loader2,
  Network,
  Play,
  Plus,
  RefreshCw,
  Server,
  Square,
  Trash2,
  Wifi,
  X,
} from 'lucide-react';
import { api } from '../api';
import { SearchableSelect } from './SearchableSelect';
import type { CredentialMeta, Session, TunnelItem } from '../types';

interface TunnelsDrawerProps {
  sessions: Session[];
  credentials: CredentialMeta[];
  tunnels: TunnelItem[];
  onChanged: () => void;
  onOpenTopology?: () => void;
  onClose: () => void;
}

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

export function TunnelsDrawer({
  sessions,
  credentials,
  tunnels,
  onChanged,
  onOpenTopology,
  onClose,
}: TunnelsDrawerProps) {
  useEscapeKey(onClose);
  const drawerRef = useRef<HTMLElement | null>(null);
  useOutsideClick(drawerRef, onClose);

  const sshSessions = useMemo(
    () => sessions.filter((s) => (s.protocol ?? 'ssh') === 'ssh'),
    [sessions]
  );

  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [targetMode, setTargetMode] = useState<'session' | 'direct'>('session');

  // Inline quick-add Vault credential for Direct IP mode
  const [showQuickVault, setShowQuickVault] = useState(false);
  const [quickVaultName, setQuickVaultName] = useState('');
  const [quickVaultMode, setQuickVaultMode] = useState<'password' | 'key'>('password');
  const [quickVaultPassword, setQuickVaultPassword] = useState('');
  const [quickVaultKey, setQuickVaultKey] = useState('');
  const [quickVaultPassphrase, setQuickVaultPassphrase] = useState('');
  const [quickVaultSaving, setQuickVaultSaving] = useState(false);
  const [quickVaultError, setQuickVaultError] = useState('');
  const [localAddedCreds, setLocalAddedCreds] = useState<CredentialMeta[]>([]);

  const [name, setName] = useState('');
  const [sessionId, setSessionId] = useState(sshSessions[0]?.id ?? '');

  // Direct IP / Host fields
  const [directHost, setDirectHost] = useState('');
  const [directPort, setDirectPort] = useState('22');
  const [directUser, setDirectUser] = useState('root');
  const [directCredentialId, setDirectCredentialId] = useState(credentials[0]?.id ?? '');

  const [type, setType] = useState<'local' | 'remote' | 'socks5'>('local');
  const [localPort, setLocalPort] = useState('8081');
  const [remoteHost, setRemoteHost] = useState('127.0.0.1');
  const [remotePort, setRemotePort] = useState('80');
  const [remoteBindHost, setRemoteBindHost] = useState('127.0.0.1');
  const [localTargetHost, setLocalTargetHost] = useState('127.0.0.1');
  const [socks5BindHost, setSocks5BindHost] = useState('127.0.0.1');
  const [autoStart, setAutoStart] = useState(false);
  const [autoReconnect, setAutoReconnect] = useState(true);

  const [busyId, setBusyId] = useState<string | null>(null);
  const [startingIds, setStartingIds] = useState<Record<string, boolean>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!sessionId && sshSessions.length > 0) {
      setSessionId(sshSessions[0].id);
    }
  }, [sshSessions, sessionId]);

  useEffect(() => {
    const hasActive = tunnels.some((t) => t.running || t.reconnecting);
    if (!hasActive) return;
    const timer = setInterval(() => {
      onChanged();
    }, 3000);
    return () => clearInterval(timer);
  }, [tunnels, onChanged]);

  const sshHostOptions = useMemo(
    () =>
      sshSessions.map((s) => ({
        value: s.id,
        label: s.name,
        sublabel: `${s.username}@${s.host}`,
        keywords: `${s.name} ${s.host} ${s.username} ${s.folder_id || ''}`,
      })),
    [sshSessions]
  );

  const mergedCredentials = useMemo(() => {
    const map = new Map<string, CredentialMeta>();
    for (const c of credentials) map.set(c.id, c);
    for (const c of localAddedCreds) {
      if (!map.has(c.id)) map.set(c.id, c);
    }
    return Array.from(map.values());
  }, [credentials, localAddedCreds]);

  const credOptions = useMemo(
    () => [
      { value: '', label: 'Default / Auto Vault Credential' },
      ...mergedCredentials.map((c) => ({
        value: c.id,
        label: c.name,
        sublabel: c.type === 'key' ? 'SSH Key' : 'Password',
      })),
    ],
    [mergedCredentials]
  );

  const resetQuickVault = () => {
    setShowQuickVault(false);
    setQuickVaultName('');
    setQuickVaultMode('password');
    setQuickVaultPassword('');
    setQuickVaultKey('');
    setQuickVaultPassphrase('');
    setQuickVaultError('');
  };

  const handleQuickAddVault = async () => {
    const label = quickVaultName.trim() || (directHost.trim() ? `${directUser.trim() || 'root'}@${directHost.trim()}` : '');
    if (!label) {
      setQuickVaultError('Enter a Vault label (or fill in the target IP first)');
      return;
    }
    if (quickVaultMode === 'password' && !quickVaultPassword) {
      setQuickVaultError('Enter an SSH password');
      return;
    }
    if (quickVaultMode === 'key' && !quickVaultKey.trim()) {
      setQuickVaultError('Paste a private key');
      return;
    }
    setQuickVaultError('');
    setQuickVaultSaving(true);
    try {
      const created = await api.saveCredential({
        id: '',
        name: label,
        type: quickVaultMode,
        password: quickVaultMode === 'password' ? quickVaultPassword : undefined,
        private_key: quickVaultMode === 'key' ? quickVaultKey : undefined,
        passphrase: quickVaultMode === 'key' && quickVaultPassphrase ? quickVaultPassphrase : undefined,
      });
      setLocalAddedCreds((prev) => [...prev, created]);
      setDirectCredentialId(created.id);
      resetQuickVault();
      onChanged();
    } catch (err) {
      setQuickVaultError((err as Error).message);
    } finally {
      setQuickVaultSaving(false);
    }
  };

  const resetForm = (closeForm = true) => {
    if (closeForm) setShowForm(false);
    setEditingId(null);
    resetQuickVault();
    setTargetMode('session');
    setName('');
    setSessionId(sshSessions[0]?.id ?? '');
    setDirectHost('');
    setDirectPort('22');
    setDirectUser('root');
    setDirectCredentialId(credentials[0]?.id ?? '');
    setType('local');
    setLocalPort('8081');
    setRemoteHost('127.0.0.1');
    setRemotePort('80');
    setRemoteBindHost('127.0.0.1');
    setLocalTargetHost('127.0.0.1');
    setSocks5BindHost('127.0.0.1');
    setAutoStart(false);
    setAutoReconnect(true);
    setError('');
  };

  const handleStartEdit = (t: TunnelItem) => {
    setError('');
    setShowForm(true);
    resetQuickVault();
    setEditingId(t.id);
    setName(t.name);
    setType(t.type);
    setLocalPort(String(t.local_port || 8081));
    setAutoStart(Boolean(t.auto_start));
    setAutoReconnect(t.auto_reconnect !== false);

    if (t.session_id === '__direct__' || t.direct_host) {
      setTargetMode('direct');
      setDirectHost(t.direct_host || '');
      setDirectPort(String(t.direct_port || 22));
      setDirectUser(t.direct_user || 'root');
      setDirectCredentialId(t.direct_credential_id || '');
    } else {
      setTargetMode('session');
      setSessionId(t.session_id);
    }

    if (t.type === 'local') {
      setRemoteHost(t.remote_host || '127.0.0.1');
      setRemotePort(String(t.remote_port || 80));
    } else if (t.type === 'remote') {
      setRemoteBindHost(t.remote_host || '127.0.0.1');
      setRemotePort(String(t.remote_port || 80));
      setLocalTargetHost(t.local_host || '127.0.0.1');
    } else {
      setSocks5BindHost(t.local_host || '127.0.0.1');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (targetMode === 'session' && !sessionId) {
      setError('Select an SSH host or switch to Direct IP / Host');
      return;
    }
    if (targetMode === 'direct' && !directHost.trim()) {
      setError('Enter the target SSH IP address or hostname');
      return;
    }
    setError('');
    setSaving(true);
    try {
      await api.saveTunnel({
        id: editingId || '',
        name: name.trim(),
        session_id: targetMode === 'direct' ? '__direct__' : sessionId,
        direct_host: targetMode === 'direct' ? directHost.trim() : undefined,
        direct_port: targetMode === 'direct' ? Number(directPort) || 22 : undefined,
        direct_user: targetMode === 'direct' ? directUser.trim() || 'root' : undefined,
        direct_credential_id:
          targetMode === 'direct' && directCredentialId ? directCredentialId : undefined,
        type,
        local_host:
          type === 'remote'
            ? localTargetHost.trim() || '127.0.0.1'
            : type === 'socks5'
            ? socks5BindHost.trim() || '127.0.0.1'
            : '127.0.0.1',
        local_port: Number(localPort),
        remote_host:
          type === 'local'
            ? remoteHost.trim()
            : type === 'remote'
            ? remoteBindHost.trim() || '127.0.0.1'
            : undefined,
        remote_port: type === 'socks5' ? 0 : Number(remotePort),
        auto_start: autoStart,
        auto_reconnect: autoReconnect,
      });
      resetForm();
      onChanged();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const handleToggle = async (t: TunnelItem) => {
    setBusyId(t.id);
    setError('');
    const isStopping = t.running || Boolean(t.reconnecting);
    if (!isStopping) {
      setStartingIds((prev) => ({ ...prev, [t.id]: true }));
    }
    try {
      if (isStopping) {
        await api.stopTunnel(t.id);
      } else {
        await api.startTunnel(t.id);
      }
      onChanged();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusyId(null);
      setStartingIds((prev) => {
        const next = { ...prev };
        delete next[t.id];
        return next;
      });
    }
  };

  const handleDelete = async (id: string) => {
    setBusyId(id);
    try {
      if (editingId === id) {
        resetForm();
      }
      await api.deleteTunnel(id);
      onChanged();
    } finally {
      setBusyId(null);
    }
  };

  const sessionMap = new Map(sessions.map((s) => [s.id, s.name]));

  const inputClass =
    'h-9 w-full rounded-lg border border-slate-700/90 bg-slate-950 px-2.5 text-xs text-white placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none transition-colors';

  return (
    <aside
      ref={drawerRef}
      className="flex w-96 shrink-0 flex-col border-l border-slate-800 bg-slate-900/95"
    >
      <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
        <div className="flex items-center gap-2">
          <ArrowLeftRight className="h-4 w-4 text-cyan-400" />
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-200">
            SSH Port Forwarding &amp; SOCKS5
          </h3>
        </div>
        <div className="flex items-center gap-1.5">
          {onOpenTopology && (
            <button
              type="button"
              onClick={onOpenTopology}
              title="Open Interactive Bastion & Tunnel Topology Map"
              className="flex items-center gap-1 rounded-md border border-cyan-500/35 bg-cyan-500/10 px-2 py-1 text-[10px] font-medium text-cyan-300 hover:bg-cyan-500/20 hover:text-white"
            >
              <Network className="h-3 w-3" />
              <span>Map</span>
            </button>
          )}
          <button onClick={onClose} className="text-slate-400 hover:text-white">
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div className="border-b border-slate-800 bg-slate-950/70 p-3 text-xs space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
            {showForm ? (editingId ? 'Edit Tunnel Rule' : 'New Tunnel Rule') : 'Create New Tunnel'}
          </span>
          {showForm && (
            <button
              type="button"
              onClick={() => resetForm(true)}
              className="text-[11px] text-slate-400 hover:text-white"
            >
              Hide
            </button>
          )}
        </div>
        <div className="grid grid-cols-3 gap-1.5">
          <button
            type="button"
            onClick={() => {
              if (showForm && !editingId && type === 'local') {
                resetForm(true);
              } else {
                setType('local');
                setShowForm(true);
                setError('');
              }
            }}
            className={`h-8 rounded-lg border font-medium transition-colors ${
              showForm && type === 'local'
                ? 'border-indigo-500 bg-indigo-500/20 text-indigo-300'
                : 'border-slate-800 bg-slate-950 text-slate-300 hover:border-indigo-500/50 hover:text-indigo-200'
            }`}
          >
            + Local (-L)
          </button>
          <button
            type="button"
            onClick={() => {
              if (showForm && !editingId && type === 'remote') {
                resetForm(true);
              } else {
                setType('remote');
                setShowForm(true);
                setError('');
              }
            }}
            className={`h-8 rounded-lg border font-medium transition-colors ${
              showForm && type === 'remote'
                ? 'border-amber-500 bg-amber-500/20 text-amber-300'
                : 'border-slate-800 bg-slate-950 text-slate-300 hover:border-amber-500/50 hover:text-amber-200'
            }`}
          >
            + Remote (-R)
          </button>
          <button
            type="button"
            onClick={() => {
              if (showForm && !editingId && type === 'socks5') {
                resetForm(true);
              } else {
                setType('socks5');
                setShowForm(true);
                setError('');
              }
            }}
            className={`h-8 rounded-lg border font-medium transition-colors ${
              showForm && type === 'socks5'
                ? 'border-cyan-500 bg-cyan-500/20 text-cyan-300'
                : 'border-slate-800 bg-slate-950 text-slate-300 hover:border-cyan-500/50 hover:text-cyan-200'
            }`}
          >
            + SOCKS5 (-D)
          </button>
        </div>
      </div>

      {showForm && (
      <form
        onSubmit={handleSubmit}
        className="space-y-3 border-b border-slate-800 bg-slate-950/60 p-3.5 text-xs max-h-[62vh] overflow-y-auto"
      >
        {editingId && (
          <div className="flex items-center justify-between rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-200">
            <span className="font-medium">Editing Tunnel Rule</span>
            <button
              type="button"
              onClick={() => resetForm(true)}
              className="text-amber-300 underline hover:text-white"
            >
              Cancel Edit
            </button>
          </div>
        )}

        <div>
          <label className="block text-[11px] text-slate-400 mb-1">Tunnel Label</label>
          <input
            required
            placeholder={
              type === 'local'
                ? 'Grafana / DB'
                : type === 'remote'
                ? 'Webhook / Local API'
                : 'Bastion SOCKS5'
            }
            value={name}
            onChange={(e) => setName(e.target.value)}
            className={inputClass}
          />
        </div>

        {/* SSH Gateway Source: Saved Session vs Direct IP */}
        <div className="space-y-2 rounded-lg border border-slate-800/90 bg-slate-900/60 p-2.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium text-slate-300">SSH Gateway Host</span>
            <div className="flex rounded-md border border-slate-800 bg-slate-950 p-0.5 text-[10px]">
              <button
                type="button"
                onClick={() => setTargetMode('session')}
                className={`flex items-center gap-1 rounded px-2 py-0.5 font-medium transition-colors ${
                  targetMode === 'session'
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <Server className="h-2.5 w-2.5" />
                <span>Saved Session</span>
              </button>
              <button
                type="button"
                onClick={() => setTargetMode('direct')}
                className={`flex items-center gap-1 rounded px-2 py-0.5 font-medium transition-colors ${
                  targetMode === 'direct'
                    ? 'bg-cyan-600 text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <Wifi className="h-2.5 w-2.5" />
                <span>Direct IP</span>
              </button>
            </div>
          </div>

          {targetMode === 'session' ? (
            <SearchableSelect
              size="sm"
              value={sessionId}
              onChange={setSessionId}
              options={sshHostOptions}
              placeholder="Select SSH host..."
              searchPlaceholder="Search SSH host..."
              menuClassName="left-0 right-0 w-full"
            />
          ) : (
            <div className="space-y-2">
              <div className="grid grid-cols-12 gap-1.5">
                <div className="col-span-5">
                  <input
                    placeholder="user (e.g. root)"
                    value={directUser}
                    onChange={(e) => setDirectUser(e.target.value)}
                    className={`${inputClass} font-mono`}
                  />
                </div>
                <div className="col-span-4">
                  <input
                    required
                    placeholder="IP / Host"
                    value={directHost}
                    onChange={(e) => setDirectHost(e.target.value)}
                    className={`${inputClass} font-mono`}
                  />
                </div>
                <div className="col-span-3">
                  <input
                    type="text"
                    inputMode="numeric"
                    placeholder="22"
                    value={directPort}
                    onChange={(e) => setDirectPort(e.target.value.replace(/\D/g, ''))}
                    className={`${inputClass} font-mono`}
                  />
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <div className="min-w-0 flex-1">
                  <SearchableSelect
                    size="sm"
                    value={directCredentialId}
                    onChange={setDirectCredentialId}
                    options={credOptions}
                    placeholder="Vault Credential (Key / Pass)"
                    searchPlaceholder="Search Vault credentials..."
                    menuClassName="left-0 right-0 w-full"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => {
                    if (showQuickVault) {
                      resetQuickVault();
                    } else {
                      setQuickVaultName(
                        directHost.trim() ? `${directUser.trim() || 'root'}@${directHost.trim()}` : ''
                      );
                      setShowQuickVault(true);
                      setQuickVaultError('');
                    }
                  }}
                  title="Add a new password or SSH key to Vault"
                  className={`flex h-9 shrink-0 items-center gap-1 rounded-lg border px-2 text-[11px] font-medium transition-colors ${
                    showQuickVault
                      ? 'border-emerald-400 bg-emerald-500/20 text-emerald-200'
                      : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20'
                  }`}
                >
                  <KeyRound className="h-3 w-3" />
                  <span>Add to Vault</span>
                </button>
              </div>

              {showQuickVault && (
                <div className="space-y-2 rounded-lg border border-emerald-500/35 bg-slate-950/90 p-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold text-emerald-300">
                      Quick Add to Vault
                    </span>
                    <button
                      type="button"
                      onClick={resetQuickVault}
                      className="text-slate-400 hover:text-white"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <input
                    type="text"
                    placeholder="Label (e.g., Bastion Root)"
                    value={quickVaultName}
                    onChange={(e) => setQuickVaultName(e.target.value)}
                    className={inputClass}
                  />
                  <div className="grid grid-cols-2 gap-1">
                    <button
                      type="button"
                      onClick={() => setQuickVaultMode('password')}
                      className={`h-7 rounded-md border text-[11px] font-medium ${
                        quickVaultMode === 'password'
                          ? 'border-indigo-500 bg-indigo-500/20 text-indigo-200'
                          : 'border-slate-800 bg-slate-900 text-slate-400 hover:text-white'
                      }`}
                    >
                      Password
                    </button>
                    <button
                      type="button"
                      onClick={() => setQuickVaultMode('key')}
                      className={`h-7 rounded-md border text-[11px] font-medium ${
                        quickVaultMode === 'key'
                          ? 'border-indigo-500 bg-indigo-500/20 text-indigo-200'
                          : 'border-slate-800 bg-slate-900 text-slate-400 hover:text-white'
                      }`}
                    >
                      Private Key
                    </button>
                  </div>
                  {quickVaultMode === 'password' ? (
                    <input
                      type="password"
                      placeholder="SSH Password"
                      value={quickVaultPassword}
                      onChange={(e) => setQuickVaultPassword(e.target.value)}
                      className={inputClass}
                    />
                  ) : (
                    <>
                      <textarea
                        rows={3}
                        placeholder="-----BEGIN OPENSSH PRIVATE KEY-----"
                        value={quickVaultKey}
                        onChange={(e) => setQuickVaultKey(e.target.value)}
                        className="w-full rounded-lg border border-slate-700/90 bg-slate-950 p-2 font-mono text-[11px] text-slate-200 placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
                      />
                      <input
                        type="password"
                        placeholder="Key passphrase (optional)"
                        value={quickVaultPassphrase}
                        onChange={(e) => setQuickVaultPassphrase(e.target.value)}
                        className={inputClass}
                      />
                    </>
                  )}
                  {quickVaultError && (
                    <p className="text-[11px] text-rose-400">{quickVaultError}</p>
                  )}
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={resetQuickVault}
                      className="h-8 rounded-lg border border-slate-700 bg-slate-800 px-2.5 text-[11px] text-slate-300 hover:bg-slate-700"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={quickVaultSaving}
                      onClick={() => void handleQuickAddVault()}
                      className="flex h-8 flex-1 items-center justify-center gap-1 rounded-lg bg-emerald-600 text-[11px] font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
                    >
                      <Check className="h-3.5 w-3.5" />
                      <span>{quickVaultSaving ? 'Saving...' : 'Save & Select'}</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {type === 'local' && (
          <div className="grid grid-cols-12 gap-2">
            <div className="col-span-4">
              <label className="block text-[11px] text-slate-400 mb-1">Local Port</label>
              <input
                type="text"
                inputMode="numeric"
                required
                value={localPort}
                onChange={(e) => setLocalPort(e.target.value.replace(/\D/g, ''))}
                className={`${inputClass} font-mono`}
              />
            </div>
            <div className="col-span-5">
              <label className="block text-[11px] text-slate-400 mb-1">Target Host</label>
              <input
                required
                placeholder="127.0.0.1"
                value={remoteHost}
                onChange={(e) => setRemoteHost(e.target.value)}
                className={`${inputClass} font-mono`}
              />
            </div>
            <div className="col-span-3">
              <label className="block text-[11px] text-slate-400 mb-1">Port</label>
              <input
                type="text"
                inputMode="numeric"
                required
                value={remotePort}
                onChange={(e) => setRemotePort(e.target.value.replace(/\D/g, ''))}
                className={`${inputClass} font-mono`}
              />
            </div>
          </div>
        )}

        {type === 'remote' && (
          <div className="space-y-2">
            <div className="grid grid-cols-12 gap-2">
              <div className="col-span-7">
                <label className="block text-[11px] text-slate-400 mb-1">
                  Remote Bind IP (on SSH Host)
                </label>
                <input
                  required
                  placeholder="127.0.0.1 or 0.0.0.0"
                  value={remoteBindHost}
                  onChange={(e) => setRemoteBindHost(e.target.value)}
                  className={`${inputClass} font-mono`}
                />
              </div>
              <div className="col-span-5">
                <label className="block text-[11px] text-slate-400 mb-1">Remote Port</label>
                <input
                  type="text"
                  inputMode="numeric"
                  required
                  value={remotePort}
                  onChange={(e) => setRemotePort(e.target.value.replace(/\D/g, ''))}
                  className={`${inputClass} font-mono`}
                />
              </div>
            </div>

            <div className="grid grid-cols-12 gap-2">
              <div className="col-span-7">
                <label className="block text-[11px] text-slate-400 mb-1">
                  Local Target Host
                </label>
                <input
                  required
                  placeholder="127.0.0.1"
                  value={localTargetHost}
                  onChange={(e) => setLocalTargetHost(e.target.value)}
                  className={`${inputClass} font-mono`}
                />
              </div>
              <div className="col-span-5">
                <label className="block text-[11px] text-slate-400 mb-1">Local Port</label>
                <input
                  type="text"
                  inputMode="numeric"
                  required
                  value={localPort}
                  onChange={(e) => setLocalPort(e.target.value.replace(/\D/g, ''))}
                  className={`${inputClass} font-mono`}
                />
              </div>
            </div>
          </div>
        )}

        {type === 'socks5' && (
          <div className="grid grid-cols-12 gap-2">
            <div className="col-span-7">
              <label className="block text-[11px] text-slate-400 mb-1">
                Bind IP Address
              </label>
              <input
                required
                placeholder="127.0.0.1 or 0.0.0.0"
                value={socks5BindHost}
                onChange={(e) => setSocks5BindHost(e.target.value)}
                className={`${inputClass} font-mono`}
              />
            </div>
            <div className="col-span-5">
              <label className="block text-[11px] text-slate-400 mb-1">
                SOCKS5 Port
              </label>
              <input
                type="text"
                inputMode="numeric"
                required
                value={localPort}
                onChange={(e) => setLocalPort(e.target.value.replace(/\D/g, ''))}
                className={`${inputClass} font-mono`}
              />
            </div>
          </div>
        )}

        <div className="space-y-1.5">
          <label className="flex items-center gap-2 text-[11px] text-slate-300 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={autoReconnect}
              onChange={(e) => setAutoReconnect(e.target.checked)}
              className="rounded border-slate-700 bg-slate-950 text-cyan-500 focus:ring-0"
            />
            <span>Auto-reconnect with backoff if SSH connection drops</span>
          </label>

          <label className="flex items-center gap-2 text-[11px] text-slate-300 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={autoStart}
              onChange={(e) => setAutoStart(e.target.checked)}
              className="rounded border-slate-700 bg-slate-950 text-indigo-500 focus:ring-0"
            />
            <span>Auto-start automatically when vault unlocks</span>
          </label>
        </div>

        {error && <p className="text-[11px] text-rose-400">{error}</p>}

        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => resetForm(true)}
            className="h-9 rounded-lg border border-slate-700 bg-slate-800 px-3 text-xs font-medium text-slate-200 hover:bg-slate-700"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="flex h-9 flex-1 items-center justify-center gap-1.5 rounded-lg bg-indigo-600 font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
          >
            {editingId ? <Check className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
            {saving
              ? editingId
                ? 'Updating...'
                : 'Adding...'
              : editingId
              ? 'Save Changes'
              : 'Add Tunnel Rule'}
          </button>
        </div>
      </form>
      )}

      <div className="flex-1 overflow-y-auto p-3 space-y-2">
        {tunnels.length === 0 ? (
          <div className="py-8 text-center text-xs text-slate-500">
            No port forwarding or SOCKS5 rules configured yet.
          </div>
        ) : (
          tunnels.map((t) => {
            const errMsg = t.last_error || t.error;
            const isConnecting = Boolean(startingIds[t.id]);
            const active = t.running || Boolean(t.reconnecting);
            const badgeLabel =
              t.type === 'local'
                ? 'LOCAL -L'
                : t.type === 'remote'
                ? 'REMOTE -R'
                : 'SOCKS5 -D';
            const badgeColor =
              t.type === 'local'
                ? 'bg-indigo-500/20 text-indigo-300'
                : t.type === 'remote'
                ? 'bg-amber-500/20 text-amber-300'
                : 'bg-cyan-500/20 text-cyan-300';

            const viaLabel =
              t.session_id === '__direct__' || t.direct_host
                ? `${t.direct_user || 'root'}@${t.direct_host}:${t.direct_port || 22}`
                : sessionMap.get(t.session_id) ?? t.session_id;

            return (
              <div
                key={t.id}
                className={`rounded-lg border p-3 space-y-2 ${
                  editingId === t.id
                    ? 'border-amber-500/60 bg-slate-900'
                    : 'border-slate-800 bg-slate-950/90'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`h-2 w-2 shrink-0 rounded-full ${
                          isConnecting
                            ? 'bg-amber-400 animate-ping'
                            : t.running
                            ? 'bg-emerald-400 animate-pulse'
                            : t.reconnecting
                            ? 'bg-amber-400 animate-ping'
                            : 'bg-slate-600'
                        }`}
                      />
                      <span className="truncate text-xs font-semibold text-white">{t.name}</span>
                      <span className={`shrink-0 rounded px-1.5 py-0.2 font-mono text-[10px] ${badgeColor}`}>
                        {badgeLabel}
                      </span>
                    </div>
                    <p className="mt-0.5 truncate text-[11px] text-slate-400">
                      via {viaLabel}
                    </p>
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      disabled={busyId === t.id || isConnecting}
                      onClick={() => handleToggle(t)}
                      className={`flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium transition-colors ${
                        isConnecting
                          ? 'bg-amber-500/20 text-amber-200 cursor-wait'
                          : active
                          ? 'bg-rose-500/20 text-rose-300 hover:bg-rose-500/30'
                          : 'bg-emerald-600 text-white hover:bg-emerald-500'
                      }`}
                    >
                      {isConnecting ? (
                        <>
                          <Loader2 className="h-3 w-3 animate-spin" /> Connecting...
                        </>
                      ) : active ? (
                        <>
                          <Square className="h-3 w-3" /> Stop
                        </>
                      ) : (
                        <>
                          <Play className="h-3 w-3" /> Start
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      disabled={busyId === t.id}
                      onClick={() => handleStartEdit(t)}
                      title="Edit tunnel rule"
                      className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-indigo-300"
                    >
                      <Edit2 className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={busyId === t.id}
                      onClick={() => handleDelete(t.id)}
                      title="Delete tunnel rule"
                      className="rounded p-1 text-slate-500 hover:bg-slate-800 hover:text-rose-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                <div className="rounded bg-slate-900 px-2.5 py-1.5 font-mono text-[11px] text-slate-300">
                  {t.type === 'local' && (
                    <>
                      127.0.0.1:{t.local_port} → {t.remote_host}:{t.remote_port}
                    </>
                  )}
                  {t.type === 'remote' && (
                    <>
                      {t.remote_host || '127.0.0.1'}:{t.remote_port} →{' '}
                      {t.local_host || '127.0.0.1'}:{t.local_port}
                    </>
                  )}
                  {t.type === 'socks5' && (
                    <>
                      SOCKS5 {t.local_host || '127.0.0.1'}:{t.local_port}
                    </>
                  )}
                </div>

                {t.reconnecting && (
                  <div className="flex items-center gap-1.5 text-[11px] text-amber-300">
                    <RefreshCw className="h-3 w-3 animate-spin" />
                    <span>
                      Reconnecting (attempt #{t.reconnect_count ?? 1})...
                    </span>
                  </div>
                )}

                {t.running && (
                  <div className="flex items-center justify-between text-[11px] text-slate-400">
                    <span>Active clients: {t.active_conns}</span>
                    <span>
                      TX {formatBytes(t.bytes_tx)} · RX {formatBytes(t.bytes_rx)}
                    </span>
                  </div>
                )}

                {errMsg && (
                  <p className="text-[11px] text-rose-400 break-all">{errMsg}</p>
                )}
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
}
