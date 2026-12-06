import { useEffect, useState } from 'react';
import { ArrowLeftRight, Play, Plus, Square, Trash2, X } from 'lucide-react';
import { api } from '../api';
import type { Session, TunnelItem } from '../types';

interface TunnelsDrawerProps {
  sessions: Session[];
  tunnels: TunnelItem[];
  onChanged: () => void;
  onClose: () => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function TunnelsDrawer({
  sessions,
  tunnels,
  onChanged,
  onClose,
}: TunnelsDrawerProps) {
  const [showForm, setShowForm] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState('');

  const [name, setName] = useState('');
  const [sessionId, setSessionId] = useState(sessions[0]?.id ?? '');
  const [type, setType] = useState<'local' | 'socks5'>('local');
  const [localPort, setLocalPort] = useState(10000);
  const [remoteHost, setRemoteHost] = useState('127.0.0.1');
  const [remotePort, setRemotePort] = useState(5432);

  // Refresh live byte/connection counters every 4 seconds while open
  useEffect(() => {
    const hasRunning = tunnels.some((t) => t.running);
    if (!hasRunning) return;
    const timer = setInterval(onChanged, 4000);
    return () => clearInterval(timer);
  }, [tunnels, onChanged]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      await api.saveTunnel({
        id: '',
        name: name.trim(),
        session_id: sessionId,
        type,
        local_port: Number(localPort),
        remote_host: type === 'local' ? remoteHost.trim() : undefined,
        remote_port: type === 'local' ? Number(remotePort) : undefined,
      });
      setName('');
      setShowForm(false);
      onChanged();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleToggle = async (t: TunnelItem) => {
    setError('');
    setBusyId(t.id);
    try {
      if (t.running) {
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
    setError('');
    try {
      await api.deleteTunnel(id);
      onChanged();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <aside className="flex w-80 shrink-0 flex-col border-l border-slate-800 bg-slate-900/95">
      <div className="flex items-center justify-between border-b border-slate-800 px-3 py-2.5">
        <div className="flex items-center gap-1.5">
          <ArrowLeftRight className="h-4 w-4 text-cyan-400" />
          <span className="text-xs font-semibold uppercase tracking-wider text-slate-300">
            SSH Tunnels (-L / -D)
          </span>
        </div>
        <div className="flex items-center gap-1">
          <button
            onClick={() => setShowForm((v) => !v)}
            className="flex items-center gap-1 rounded bg-indigo-600 px-2 py-1 text-[11px] font-medium text-white hover:bg-indigo-500"
          >
            <Plus className="h-3 w-3" /> Add
          </button>
          <button
            onClick={onClose}
            className="rounded p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <div className="border-b border-slate-800 bg-slate-950/60 px-3 py-1.5 text-[11px] text-slate-400">
        Expose container ports in <code className="text-slate-300">docker-compose.yml</code> (e.g.{' '}
        <code className="text-cyan-300">10000-10019</code>) to reach tunnels from your host.
      </div>

      {showForm && (
        <form onSubmit={handleCreate} className="border-b border-slate-800 bg-slate-950/80 p-3 space-y-2.5">
          <input
            required
            placeholder="Label (e.g., Prod Postgres or SOCKS5)"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="w-full rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
          />

          <div>
            <label className="block text-[11px] text-slate-400 mb-1">Tunnel Via Server</label>
            <select
              required
              value={sessionId}
              onChange={(e) => setSessionId(e.target.value)}
              className="w-full rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
            >
              <option value="" disabled>
                Select SSH session...
              </option>
              {sessions.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.host})
                </option>
              ))}
            </select>
          </div>

          <div className="flex gap-1.5">
            {(['local', 'socks5'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setType(mode)}
                className={`flex-1 rounded py-1 text-xs font-medium border ${
                  type === mode
                    ? 'border-cyan-500 bg-cyan-500/20 text-cyan-300'
                    : 'border-slate-800 bg-slate-900 text-slate-400'
                }`}
              >
                {mode === 'local' ? 'Local (-L)' : 'SOCKS5 (-D)'}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-3 gap-2">
            <div>
              <label className="block text-[10px] text-slate-400 mb-0.5">Local Port</label>
              <input
                type="number"
                required
                min={1}
                max={65535}
                value={localPort}
                onChange={(e) => setLocalPort(Number(e.target.value))}
                className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 text-xs font-mono text-white"
              />
            </div>

            {type === 'local' && (
              <>
                <div>
                  <label className="block text-[10px] text-slate-400 mb-0.5">Target Host</label>
                  <input
                    required
                    value={remoteHost}
                    onChange={(e) => setRemoteHost(e.target.value)}
                    className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 text-xs font-mono text-white"
                  />
                </div>
                <div>
                  <label className="block text-[10px] text-slate-400 mb-0.5">Target Port</label>
                  <input
                    type="number"
                    required
                    min={1}
                    max={65535}
                    value={remotePort}
                    onChange={(e) => setRemotePort(Number(e.target.value))}
                    className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 text-xs font-mono text-white"
                  />
                </div>
              </>
            )}
          </div>

          <div className="flex justify-end gap-1.5 pt-1">
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="rounded px-2.5 py-1 text-xs text-slate-400 hover:text-white"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded bg-indigo-600 px-3 py-1 text-xs font-medium text-white hover:bg-indigo-500"
            >
              Save Tunnel
            </button>
          </div>
        </form>
      )}

      {error && <div className="bg-rose-950/60 px-3 py-2 text-xs text-rose-300">{error}</div>}

      <div className="flex-1 overflow-y-auto divide-y divide-slate-800/60">
        {tunnels.length === 0 ? (
          <div className="p-4 text-center text-xs text-slate-500">
            No tunnels configured. Click <strong>+ Add</strong> to create a Local (-L) or SOCKS5 (-D) tunnel.
          </div>
        ) : (
          tunnels.map((t) => {
            const via = sessions.find((s) => s.id === t.session_id);
            return (
              <div key={t.id} className="p-3 space-y-2 hover:bg-slate-800/40">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className={`h-2 w-2 rounded-full shrink-0 ${
                        t.running ? 'bg-emerald-400 animate-pulse' : 'bg-slate-600'
                      }`}
                    />
                    <span className="text-xs font-medium text-white truncate">{t.name}</span>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      disabled={busyId === t.id}
                      onClick={() => handleToggle(t)}
                      className={`flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium border ${
                        t.running
                          ? 'border-rose-500/40 bg-rose-500/20 text-rose-300 hover:bg-rose-500/30'
                          : 'border-emerald-500/40 bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/30'
                      }`}
                    >
                      {t.running ? (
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
                      onClick={() => handleDelete(t.id)}
                      className="p-1 text-slate-500 hover:text-rose-400"
                      title="Delete tunnel"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                <div className="rounded bg-slate-950 px-2.5 py-1.5 font-mono text-[11px] text-cyan-300">
                  {t.type === 'local'
                    ? `127.0.0.1:${t.local_port} → ${t.remote_host}:${t.remote_port}`
                    : `SOCKS5 127.0.0.1:${t.local_port}`}
                </div>

                <div className="flex items-center justify-between text-[11px] text-slate-500">
                  <span className="truncate">Via: {via ? via.name : t.session_id}</span>
                  {t.running && (
                    <span className="font-mono text-slate-400 shrink-0">
                      {t.active_conns} conn · ↑{formatBytes(t.bytes_tx)} ↓{formatBytes(t.bytes_rx)}
                    </span>
                  )}
                </div>

                {t.error && !t.running && (
                  <p className="text-[11px] text-rose-400 break-words">{t.error}</p>
                )}
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
}
