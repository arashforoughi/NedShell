import { useEffect, useMemo, useRef, useState } from 'react';
import { useEscapeKey, useOutsideClick } from '../hooks/usePanelDismiss';
import {
  ArrowLeftRight,
  Play,
  Plus,
  RefreshCw,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../api';
import { SearchableSelect } from './SearchableSelect';
import type { Session, TunnelItem } from '../types';

interface TunnelsDrawerProps {
  sessions: Session[];
  tunnels: TunnelItem[];
  onChanged: () => void;
  onClose: () => void;
}

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

export function TunnelsDrawer({
  sessions,
  tunnels,
  onChanged,
  onClose,
}: TunnelsDrawerProps) {
  useEscapeKey(onClose);
  const drawerRef = useRef<HTMLElement | null>(null);
  useOutsideClick(drawerRef, onClose);

  const sshSessions = useMemo(
    () => sessions.filter((s) => (s.protocol ?? 'ssh') === 'ssh'),
    [sessions]
  );

  const [name, setName] = useState('');
  const [sessionId, setSessionId] = useState(sshSessions[0]?.id ?? '');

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
  const [creating, setCreating] = useState(false);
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

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sessionId) {
      setError('Select an SSH host first');
      return;
    }
    setError('');
    setCreating(true);
    try {
      await api.saveTunnel({
        id: '',
        name: name.trim(),
        session_id: sessionId,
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
      setName('');
      onChanged();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setCreating(false);
    }
  };

  const handleToggle = async (t: TunnelItem) => {
    setBusyId(t.id);
    setError('');
    try {
      if (t.running || t.reconnecting) {
        await api.stopTunnel(t.id);
      } else {
        await api.startTunnel(t.id);
      }
      onChanged();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (id: string) => {
    setBusyId(id);
    try {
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
        <button onClick={onClose} className="text-slate-400 hover:text-white">
          <X className="h-4 w-4" />
        </button>
      </div>

      <form
        onSubmit={handleCreate}
        className="space-y-3 border-b border-slate-800 bg-slate-950/60 p-3.5 text-xs"
      >
        <div className="grid grid-cols-3 gap-1.5">
          <button
            type="button"
            onClick={() => setType('local')}
            className={`h-8 rounded-lg border font-medium ${
              type === 'local'
                ? 'border-indigo-500 bg-indigo-500/20 text-indigo-300'
                : 'border-slate-800 bg-slate-950 text-slate-400 hover:text-white'
            }`}
          >
            Local (-L)
          </button>
          <button
            type="button"
            onClick={() => setType('remote')}
            className={`h-8 rounded-lg border font-medium ${
              type === 'remote'
                ? 'border-amber-500 bg-amber-500/20 text-amber-300'
                : 'border-slate-800 bg-slate-950 text-slate-400 hover:text-white'
            }`}
          >
            Remote (-R)
          </button>
          <button
            type="button"
            onClick={() => setType('socks5')}
            className={`h-8 rounded-lg border font-medium ${
              type === 'socks5'
                ? 'border-cyan-500 bg-cyan-500/20 text-cyan-300'
                : 'border-slate-800 bg-slate-950 text-slate-400 hover:text-white'
            }`}
          >
            SOCKS5 (-D)
          </button>
        </div>

        <div className="grid grid-cols-2 gap-2">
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

          <div>
            <label className="block text-[11px] text-slate-400 mb-1">Via SSH Host</label>
            <SearchableSelect
              size="sm"
              value={sessionId}
              onChange={setSessionId}
              options={sshHostOptions}
              placeholder="Select SSH host..."
              searchPlaceholder="Search SSH host..."
              menuClassName="left-auto right-0 w-64"
            />
          </div>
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

        <button
          type="submit"
          disabled={creating}
          className="flex h-9 w-full items-center justify-center gap-1.5 rounded-lg bg-indigo-600 font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
        >
          <Plus className="h-3.5 w-3.5" />
          {creating ? 'Adding...' : 'Add Tunnel Rule'}
        </button>
      </form>

      <div className="flex-1 overflow-y-auto p-3 space-y-2">
        {tunnels.length === 0 ? (
          <div className="py-8 text-center text-xs text-slate-500">
            No port forwarding or SOCKS5 rules configured yet.
          </div>
        ) : (
          tunnels.map((t) => {
            const errMsg = t.last_error || t.error;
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

            return (
              <div
                key={t.id}
                className="rounded-lg border border-slate-800 bg-slate-950/90 p-3 space-y-2"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`h-2 w-2 rounded-full ${
                          t.running
                            ? 'bg-emerald-400 animate-pulse'
                            : t.reconnecting
                            ? 'bg-amber-400 animate-ping'
                            : 'bg-slate-600'
                        }`}
                      />
                      <span className="text-xs font-semibold text-white">{t.name}</span>
                      <span className={`rounded px-1.5 py-0.2 font-mono text-[10px] ${badgeColor}`}>
                        {badgeLabel}
                      </span>
                    </div>
                    <p className="mt-0.5 text-[11px] text-slate-400">
                      via {sessionMap.get(t.session_id) ?? t.session_id}
                    </p>
                  </div>

                  <div className="flex items-center gap-1">
                    <button
                      disabled={busyId === t.id}
                      onClick={() => handleToggle(t)}
                      className={`flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium ${
                        active
                          ? 'bg-rose-500/20 text-rose-300 hover:bg-rose-500/30'
                          : 'bg-emerald-600 text-white hover:bg-emerald-500'
                      }`}
                    >
                      {active ? (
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
                      disabled={busyId === t.id}
                      onClick={() => handleDelete(t.id)}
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
