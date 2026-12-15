import { useEffect, useRef, useState } from 'react';
import { useEscapeKey, useOutsideClick } from '../hooks/usePanelDismiss';
import {
  Activity,
  ArrowLeftRight,
  Database,
  Globe,
  Layers,
  Play,
  Plus,
  RefreshCw,
  Server,
  Square,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import { api } from '../api';
import type { Session, TunnelItem } from '../types';

interface TunnelsDrawerProps {
  sessions: Session[];
  tunnels: TunnelItem[];
  onChanged: () => void;
  onClose: () => void;
}

interface TunnelPreset {
  id: string;
  label: string;
  badge: string;
  type: 'local' | 'socks5';
  defaultLocalPort: number;
  remoteHost: string;
  remotePort: number;
  icon: typeof Database;
}

const TUNNEL_PRESETS: TunnelPreset[] = [
  {
    id: 'postgres',
    label: 'PostgreSQL',
    badge: '5432',
    type: 'local',
    defaultLocalPort: 5432,
    remoteHost: '127.0.0.1',
    remotePort: 5432,
    icon: Database,
  },
  {
    id: 'k8s',
    label: 'K8s API',
    badge: '6443',
    type: 'local',
    defaultLocalPort: 6443,
    remoteHost: '127.0.0.1',
    remotePort: 6443,
    icon: Server,
  },
  {
    id: 'redis',
    label: 'Redis',
    badge: '6379',
    type: 'local',
    defaultLocalPort: 6379,
    remoteHost: '127.0.0.1',
    remotePort: 6379,
    icon: Layers,
  },
  {
    id: 'mysql',
    label: 'MySQL',
    badge: '3306',
    type: 'local',
    defaultLocalPort: 3306,
    remoteHost: '127.0.0.1',
    remotePort: 3306,
    icon: Database,
  },
  {
    id: 'grafana',
    label: 'Grafana',
    badge: '3000',
    type: 'local',
    defaultLocalPort: 3000,
    remoteHost: '127.0.0.1',
    remotePort: 3000,
    icon: Activity,
  },
  {
    id: 'socks5',
    label: 'SOCKS5',
    badge: '1080',
    type: 'socks5',
    defaultLocalPort: 1080,
    remoteHost: '',
    remotePort: 0,
    icon: Globe,
  },
];

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let idx = 0;
  let val = bytes;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return `${idx === 0 ? val : val.toFixed(1)} ${units[idx]}`;
}

export function TunnelsDrawer({
  sessions,
  tunnels,
  onChanged,
  onClose,
}: TunnelsDrawerProps) {
  const drawerRef = useRef<HTMLElement | null>(null);
  useEscapeKey(onClose, true);
  useOutsideClick(drawerRef, onClose, true);

  const [name, setName] = useState('');
  const [sessionId, setSessionId] = useState(sessions[0]?.id ?? '');
  const [type, setType] = useState<'local' | 'remote' | 'socks5'>('local');

  // Local (-L) & SOCKS5 (-D) ports/targets
  const [localPort, setLocalPort] = useState('8081');
  const [remoteHost, setRemoteHost] = useState('127.0.0.1');
  const [remotePort, setRemotePort] = useState('80');

  // Remote (-R) specific bind & local target host
  const [remoteBindHost, setRemoteBindHost] = useState('127.0.0.1');
  const [localTargetHost, setLocalTargetHost] = useState('127.0.0.1');
  const [autoStart, setAutoStart] = useState(false);
  const [autoReconnect, setAutoReconnect] = useState(true);

  const [busyId, setBusyId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!sessionId && sessions.length > 0) {
      setSessionId(sessions[0].id);
    }
  }, [sessions, sessionId]);

  // Poll live tunnel stats & auto-reconnect status while drawer is open
  useEffect(() => {
    const hasSupervised = tunnels.some((t) => t.running || t.reconnecting);
    if (!hasSupervised) return;
    const timer = window.setInterval(() => {
      onChanged();
    }, 3000);
    return () => window.clearInterval(timer);
  }, [tunnels, onChanged]);

  const pickAvailableLocalPort = (preferred: number): number => {
    const used = new Set(tunnels.map((t) => t.local_port));
    if (!used.has(preferred)) return preferred;
    let candidate = preferred < 10000 ? preferred + 10000 : preferred + 1;
    while (used.has(candidate) && candidate < 65535) {
      candidate += 1;
    }
    return candidate;
  };

  const applyPreset = (preset: TunnelPreset) => {
    const freeLocal = pickAvailableLocalPort(preset.defaultLocalPort);
    setError('');
    setType(preset.type);
    setName(preset.label);
    setLocalPort(String(freeLocal));
    if (preset.type === 'local') {
      setRemoteHost(preset.remoteHost);
      setRemotePort(String(preset.remotePort));
    }
    setAutoReconnect(true);
  };

  const handleQuickLaunchPreset = async (preset: TunnelPreset) => {
    if (!sessionId) {
      setError('Select an SSH host first');
      return;
    }
    const freeLocal = pickAvailableLocalPort(preset.defaultLocalPort);
    setError('');
    setCreating(true);
    try {
      const created = await api.createTunnel({
        name: preset.label,
        session_id: sessionId,
        type: preset.type,
        local_host: '127.0.0.1',
        local_port: freeLocal,
        remote_host: preset.type === 'local' ? preset.remoteHost : '',
        remote_port: preset.type === 'local' ? preset.remotePort : 0,
        auto_start: false,
        auto_reconnect: true,
      });
      await api.startTunnel(created.id);
      onChanged();
    } catch (err) {
      setError((err as Error).message);
      onChanged();
    } finally {
      setCreating(false);
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sessionId) {
      setError('Select an SSH host first');
      return;
    }
    setError('');
    setCreating(true);
    try {
      await api.createTunnel({
        name: name.trim() || `${type.toUpperCase()} Tunnel`,
        session_id: sessionId,
        type,
        local_host: type === 'remote' ? localTargetHost.trim() || '127.0.0.1' : '127.0.0.1',
        local_port: Number(localPort),
        remote_host:
          type === 'local'
            ? remoteHost.trim() || '127.0.0.1'
            : type === 'remote'
            ? remoteBindHost.trim() || '127.0.0.1'
            : '',
        remote_port: type === 'socks5' ? 0 : Number(remotePort),
        auto_start: autoStart,
        auto_reconnect: autoReconnect,
      });
      setName('');
      setAutoStart(false);
      onChanged();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setCreating(false);
    }
  };

  const handleToggle = async (tun: TunnelItem) => {
    setError('');
    setBusyId(tun.id);
    try {
      if (tun.running || tun.reconnecting) {
        await api.stopTunnel(tun.id);
      } else {
        await api.startTunnel(tun.id);
      }
      onChanged();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (id: string) => {
    setError('');
    setBusyId(id);
    try {
      await api.deleteTunnel(id);
      onChanged();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  const sessionName = (id: string) =>
    sessions.find((s) => s.id === id)?.name ?? 'Unknown Host';

  return (
    <aside ref={drawerRef} className="flex w-96 shrink-0 flex-col border-l border-slate-800 bg-slate-900/95">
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

      {/* Quick Port-Forward Service Presets */}
      <div className="border-b border-slate-800 bg-slate-950/85 px-3.5 py-2.5 space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
            Quick Service Presets
          </span>
          <span className="text-[10px] text-slate-500">Click to fill • ⚡ to start now</span>
        </div>
        <div className="grid grid-cols-3 gap-1.5">
          {TUNNEL_PRESETS.map((preset) => {
            const Icon = preset.icon;
            return (
              <div
                key={preset.id}
                className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-900/90 hover:border-cyan-500/40 transition-colors overflow-hidden"
              >
                <button
                  type="button"
                  onClick={() => applyPreset(preset)}
                  className="flex flex-1 items-center gap-1.5 min-w-0 px-2 py-1.5 text-left text-[11px] text-slate-200 hover:bg-slate-800/80"
                  title={`Fill ${preset.label} (${preset.badge}) tunnel form`}
                >
                  <Icon className="h-3 w-3 shrink-0 text-cyan-400" />
                  <span className="truncate font-medium">{preset.label}</span>
                </button>
                <button
                  type="button"
                  disabled={creating || !sessionId}
                  onClick={() => void handleQuickLaunchPreset(preset)}
                  className="shrink-0 border-l border-slate-800 px-1.5 py-1.5 text-amber-300 hover:bg-amber-500/20 disabled:opacity-40"
                  title={`Create & immediately start ${preset.label} tunnel on selected SSH host`}
                >
                  <Zap className="h-3 w-3" />
                </button>
              </div>
            );
          })}
        </div>
      </div>

      <form
        onSubmit={handleCreate}
        className="space-y-3 border-b border-slate-800 bg-slate-950/60 p-3.5 text-xs"
      >
        <div className="grid grid-cols-3 gap-1.5">
          <button
            type="button"
            onClick={() => setType('local')}
            className={`rounded-lg border py-1.5 font-medium ${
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
            className={`rounded-lg border py-1.5 font-medium ${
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
            className={`rounded-lg border py-1.5 font-medium ${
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
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-white focus:border-indigo-500 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-[11px] text-slate-400 mb-1">Via SSH Host</label>
            <select
              required
              value={sessionId}
              onChange={(e) => setSessionId(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-white focus:border-indigo-500 focus:outline-none"
            >
              {sessions.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        {type === 'local' && (
          <div className="grid grid-cols-12 gap-2">
            <div className="col-span-4">
              <label className="block text-[11px] text-slate-400 mb-1">Local Port</label>
              <input
                type="number"
                required
                min={1}
                max={65535}
                value={localPort}
                onChange={(e) => setLocalPort(e.target.value.replace(/\D/g, ''))}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-white focus:border-indigo-500 focus:outline-none"
              />
            </div>
            <div className="col-span-5">
              <label className="block text-[11px] text-slate-400 mb-1">Target Host</label>
              <input
                required
                placeholder="127.0.0.1"
                value={remoteHost}
                onChange={(e) => setRemoteHost(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-white focus:border-indigo-500 focus:outline-none"
              />
            </div>
            <div className="col-span-3">
              <label className="block text-[11px] text-slate-400 mb-1">Port</label>
              <input
                type="number"
                required
                min={1}
                max={65535}
                value={remotePort}
                onChange={(e) => setRemotePort(e.target.value.replace(/\D/g, ''))}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-white focus:border-indigo-500 focus:outline-none"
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
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-white focus:border-indigo-500 focus:outline-none"
                />
              </div>
              <div className="col-span-5">
                <label className="block text-[11px] text-slate-400 mb-1">Remote Port</label>
                <input
                  type="number"
                  required
                  min={1}
                  max={65535}
                  value={remotePort}
                  onChange={(e) => setRemotePort(e.target.value.replace(/\D/g, ''))}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-white focus:border-indigo-500 focus:outline-none"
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
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-white focus:border-indigo-500 focus:outline-none"
                />
              </div>
              <div className="col-span-5">
                <label className="block text-[11px] text-slate-400 mb-1">Local Port</label>
                <input
                  type="number"
                  required
                  min={1}
                  max={65535}
                  value={localPort}
                  onChange={(e) => setLocalPort(e.target.value.replace(/\D/g, ''))}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-white focus:border-indigo-500 focus:outline-none"
                />
              </div>
            </div>
          </div>
        )}

        {type === 'socks5' && (
          <div>
            <label className="block text-[11px] text-slate-400 mb-1">
              Local SOCKS5 Port (127.0.0.1)
            </label>
            <input
              type="number"
              required
              min={1}
              max={65535}
              value={localPort}
              onChange={(e) => setLocalPort(e.target.value.replace(/\D/g, ''))}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-white focus:border-indigo-500 focus:outline-none"
            />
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
          className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-indigo-600 py-1.5 font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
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
            const busy = busyId === t.id;
            const isActiveOrRetrying = t.running || !!t.reconnecting;
            const badgeStyle =
              t.type === 'local'
                ? 'border-indigo-500/40 bg-indigo-500/15 text-indigo-300'
                : t.type === 'remote'
                ? 'border-amber-500/40 bg-amber-500/15 text-amber-300'
                : 'border-cyan-500/40 bg-cyan-500/15 text-cyan-300';
            const badgeText =
              t.type === 'local'
                ? 'LOCAL -L'
                : t.type === 'remote'
                ? 'REMOTE -R'
                : 'SOCKS5 -D';

            return (
              <div
                key={t.id}
                className={`rounded-lg border p-3 space-y-2 ${
                  t.reconnecting
                    ? 'border-amber-500/40 bg-amber-950/15'
                    : t.running
                    ? 'border-emerald-500/30 bg-slate-950/80'
                    : 'border-slate-800 bg-slate-950/70'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span
                        className={`h-2 w-2 rounded-full ${
                          t.reconnecting
                            ? 'bg-amber-400 animate-ping'
                            : t.running
                            ? 'bg-emerald-400'
                            : 'bg-slate-600'
                        }`}
                      />
                      <span className="text-xs font-semibold text-white truncate">
                        {t.name}
                      </span>
                      <span
                        className={`rounded border px-1.5 py-0.2 font-mono text-[10px] ${badgeStyle}`}
                      >
                        {badgeText}
                      </span>
                      {t.auto_reconnect && (
                        <span
                          className="flex items-center gap-0.5 rounded border border-cyan-500/30 bg-cyan-500/10 px-1.5 py-0.2 text-[10px] text-cyan-300"
                          title="Auto-reconnect enabled"
                        >
                          <RefreshCw className="h-2.5 w-2.5" />
                          {t.reconnect_count && t.reconnect_count > 0
                            ? `${t.reconnect_count}x`
                            : 'Auto'}
                        </span>
                      )}
                      {t.auto_start && (
                        <span
                          className="flex items-center gap-0.5 rounded border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.2 text-[10px] text-emerald-300"
                          title="Starts automatically when vault unlocks"
                        >
                          <Zap className="h-2.5 w-2.5" /> Boot
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 text-[11px] text-slate-500 truncate">
                      via {sessionName(t.session_id)}
                      {t.reconnecting && (
                        <span className="ml-1.5 text-amber-300 font-medium">
                          • Reconnecting...
                        </span>
                      )}
                    </p>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleToggle(t)}
                      className={`flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium ${
                        isActiveOrRetrying
                          ? 'bg-rose-500/20 text-rose-300 hover:bg-rose-500/30'
                          : 'bg-emerald-600 text-white hover:bg-emerald-500'
                      } disabled:opacity-50`}
                    >
                      {isActiveOrRetrying ? (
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
                      disabled={busy}
                      onClick={() => handleDelete(t.id)}
                      className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-rose-400 disabled:opacity-50"
                      title="Delete tunnel rule"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                <div className="rounded bg-slate-900 px-2.5 py-1.5 font-mono text-[11px] text-slate-300 flex items-center justify-between gap-2">
                  <span className="truncate">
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
                    {t.type === 'socks5' && <>SOCKS5 127.0.0.1:{t.local_port}</>}
                  </span>
                  {t.running && (
                    <span className="shrink-0 text-[10px] text-slate-400">
                      {t.active_conns} conn • ↑{formatBytes(t.bytes_tx)} ↓{formatBytes(t.bytes_rx)}
                    </span>
                  )}
                </div>

                {(t.last_error || t.error) && (
                  <p className="text-[10px] font-mono text-amber-300/90 break-all">
                    {t.reconnecting ? `Retrying after drop: ${t.last_error || t.error}` : t.last_error || t.error}
                  </p>
                )}
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
}
