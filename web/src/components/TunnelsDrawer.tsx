import { useRef, useState } from 'react';
import { useEscapeKey, useOutsideClick } from '../hooks/usePanelDismiss';
import {
  ArrowLeftRight,
  Play,
  Plus,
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
  const [localPort, setLocalPort] = useState(8081);
  const [remoteHost, setRemoteHost] = useState('127.0.0.1');
  const [remotePort, setRemotePort] = useState(80);

  // Remote (-R) specific bind & local target host
  const [remoteBindHost, setRemoteBindHost] = useState('127.0.0.1');
  const [localTargetHost, setLocalTargetHost] = useState('127.0.0.1');
  const [autoStart, setAutoStart] = useState(false);

  const [busyId, setBusyId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');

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
      if (tun.running) {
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
                onChange={(e) => setLocalPort(Number(e.target.value))}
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
                onChange={(e) => setRemotePort(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 font-mono text-white focus:border-indigo-500 focus:outline-none"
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
                  onChange={(e) => setRemotePort(Number(e.target.value))}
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
                  onChange={(e) => setLocalPort(Number(e.target.value))}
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
              onChange={(e) => setLocalPort(Number(e.target.value))}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-white focus:border-indigo-500 focus:outline-none"
            />
          </div>
        )}

        <label className="flex items-center gap-2 text-[11px] text-slate-300 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={autoStart}
            onChange={(e) => setAutoStart(e.target.checked)}
            className="rounded border-slate-700 bg-slate-950 text-indigo-500 focus:ring-0"
          />
          <span>Auto-start automatically when vault unlocks</span>
        </label>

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
                className="rounded-lg border border-slate-800 bg-slate-950/70 p-3 space-y-2"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span
                        className={`h-2 w-2 rounded-full ${
                          t.running ? 'bg-emerald-400' : 'bg-slate-600'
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
                      {t.auto_start && (
                        <span
                          className="flex items-center gap-0.5 rounded border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.2 text-[10px] text-emerald-300"
                          title="Starts automatically when vault unlocks"
                        >
                          <Zap className="h-2.5 w-2.5" /> Auto
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 text-[11px] text-slate-500 truncate">
                      via {sessionName(t.session_id)}
                    </p>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleToggle(t)}
                      className={`flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium ${
                        t.running
                          ? 'bg-rose-500/20 text-rose-300 hover:bg-rose-500/30'
                          : 'bg-emerald-600 text-white hover:bg-emerald-500'
                      } disabled:opacity-50`}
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
                  {t.type === 'socks5' && <>SOCKS5 127.0.0.1:{t.local_port}</>}
                </div>
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
}
