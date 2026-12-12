import { useMemo, useState } from 'react';
import { useEscapeKey } from '../hooks/usePanelDismiss';
import {
  ArrowDown,
  ArrowUp,
  KeyRound,
  Lock,
  Plus,
  Route,
  X,
  Zap,
} from 'lucide-react';
import { api } from '../api';
import type { CredentialMeta, Session } from '../types';

interface QuickConnectModalProps {
  initialTarget?: string;
  allSessions: Session[];
  credentials: CredentialMeta[];
  onConnected: (session: Session) => void;
  onClose: () => void;
}

function parseTargetSpec(raw: string): { username?: string; host: string; port?: number } {
  let target = raw.trim();
  let username: string | undefined;
  let port: number | undefined;

  if (target.includes('@')) {
    const idx = target.indexOf('@');
    username = target.slice(0, idx).trim() || undefined;
    target = target.slice(idx + 1).trim();
  }
  if (target.includes(':')) {
    const idx = target.lastIndexOf(':');
    const p = Number(target.slice(idx + 1));
    if (!Number.isNaN(p) && p >= 1 && p <= 65535) {
      port = p;
      target = target.slice(0, idx).trim();
    }
  }
  return { username, host: target, port };
}

function expandEffectiveHops(
  jumpIds: string[],
  allSessions: Session[]
): Array<{ id: string; label: string; inherited: boolean }> {
  const sessMap = new Map(allSessions.map((s) => [s.id, s]));
  const visited = new Set<string>();
  const out: Array<{ id: string; label: string; inherited: boolean }> = [];

  const visit = (id: string, inherited: boolean) => {
    if (visited.has(id)) return;
    visited.add(id);
    const s = sessMap.get(id);
    if (!s) {
      out.push({ id, label: id, inherited });
      return;
    }
    for (const parentJumpId of s.jump_host_ids ?? []) {
      visit(parentJumpId, true);
    }
    out.push({ id: s.id, label: `${s.name} (${s.host})`, inherited });
  };

  for (const jid of jumpIds) {
    visit(jid, false);
  }
  return out;
}

export function QuickConnectModal({
  initialTarget = '',
  allSessions,
  credentials,
  onConnected,
  onClose,
}: QuickConnectModalProps) {
  useEscapeKey(onClose);
  const parsed = parseTargetSpec(initialTarget);

  const [host, setHost] = useState(parsed.host);
  const [agentForward, setAgentForward] = useState(false);
  const [port, setPort] = useState(parsed.port ?? 22);
  const [username, setUsername] = useState(parsed.username ?? 'root');

  const [authMode, setAuthMode] = useState<'vault' | 'password' | 'key'>(
    credentials.length > 0 ? 'vault' : 'password'
  );
  const [credentialId, setCredentialId] = useState(credentials[0]?.id ?? '');
  const [password, setPassword] = useState('');
  const [privateKey, setPrivateKey] = useState('');
  const [passphrase, setPassphrase] = useState('');
  const [jumpHostIds, setJumpHostIds] = useState<string[]>([]);
  const [selectedJump, setSelectedJump] = useState('');

  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState('');

  const availableJumpTargets = useMemo(
    () => allSessions.filter((s) => !jumpHostIds.includes(s.id)),
    [allSessions, jumpHostIds]
  );

  const effectiveChain = useMemo(
    () => expandEffectiveHops(jumpHostIds, allSessions),
    [jumpHostIds, allSessions]
  );

  const handleHostChange = (val: string) => {
    if (val.includes('@') || val.includes(':')) {
      const next = parseTargetSpec(val);
      setHost(next.host);
      if (next.username) setUsername(next.username);
      if (next.port) setPort(next.port);
      return;
    }
    setHost(val);
  };

  const handleAddHop = () => {
    if (!selectedJump) return;
    setJumpHostIds((prev) => [...prev, selectedJump]);
    setSelectedJump('');
  };

  const handleMoveHop = (index: number, delta: -1 | 1) => {
    const targetIdx = index + delta;
    if (targetIdx < 0 || targetIdx >= jumpHostIds.length) return;
    setJumpHostIds((prev) => {
      const next = [...prev];
      const [item] = next.splice(index, 1);
      next.splice(targetIdx, 0, item);
      return next;
    });
  };

  const handleRemoveHop = (id: string) => {
    setJumpHostIds((prev) => prev.filter((item) => item !== id));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setConnecting(true);
    try {
      const session = await api.quickConnect({
        host: host.trim(),
        port: Number(port) || 22,
        username: username.trim() || 'root',
        credential_id: authMode === 'vault' ? credentialId : undefined,
        password: authMode === 'password' ? password : undefined,
        private_key: authMode === 'key' ? privateKey : undefined,
        passphrase: authMode === 'key' && passphrase ? passphrase : undefined,
        jump_host_ids: jumpHostIds.length > 0 ? jumpHostIds : undefined,
        agent_forward: agentForward,
      });
      onConnected(session);
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setConnecting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4" data-modal-backdrop="true" onMouseDown={onClose}>
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-md rounded-xl border border-slate-800 bg-slate-900 shadow-2xl overflow-hidden flex flex-col max-h-[92vh]"
       onMouseDown={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3.5 shrink-0">
          <div className="flex items-center gap-2">
            <Zap className="h-4 w-4 text-amber-400" />
            <div>
              <h2 className="text-sm font-semibold text-white">Quick Connect</h2>
              <p className="text-[11px] text-slate-400">
                Ephemeral session — kept in RAM only, never saved or synced.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto">
          <div className="grid grid-cols-12 gap-2.5">
            <div className="col-span-6">
              <label className="block text-xs text-slate-400 mb-1">Host / user@host:port</label>
              <input
                autoFocus
                required
                placeholder="10.24.0.20 or ubuntu@host"
                value={host}
                onChange={(e) => handleHostChange(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-white focus:border-indigo-500 focus:outline-none"
              />
            </div>
            <div className="col-span-2">
              <label className="block text-xs text-slate-400 mb-1">Port</label>
              <input
                type="number"
                required
                min={1}
                max={65535}
                value={port}
                onChange={(e) => setPort(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-2 font-mono text-xs text-white focus:border-indigo-500 focus:outline-none"
              />
            </div>
            <div className="col-span-4">
              <label className="block text-xs text-slate-400 mb-1">Username</label>
              <input
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-white focus:border-indigo-500 focus:outline-none"
              />
            </div>
          </div>

          {/* Auth Source Selector */}
          <div className="space-y-2.5">
            <label className="block text-xs text-slate-400">Authentication</label>
            <div className="grid grid-cols-3 gap-1.5">
              <button
                type="button"
                onClick={() => setAuthMode('vault')}
                className={`flex items-center justify-center gap-1 rounded-lg border py-1.5 text-xs font-medium ${
                  authMode === 'vault'
                    ? 'border-indigo-500 bg-indigo-500/20 text-indigo-300'
                    : 'border-slate-800 bg-slate-950 text-slate-400 hover:text-white'
                }`}
              >
                <KeyRound className="h-3.5 w-3.5" /> Vault Key
              </button>
              <button
                type="button"
                onClick={() => setAuthMode('password')}
                className={`flex items-center justify-center gap-1 rounded-lg border py-1.5 text-xs font-medium ${
                  authMode === 'password'
                    ? 'border-indigo-500 bg-indigo-500/20 text-indigo-300'
                    : 'border-slate-800 bg-slate-950 text-slate-400 hover:text-white'
                }`}
              >
                <Lock className="h-3.5 w-3.5" /> Password
              </button>
              <button
                type="button"
                onClick={() => setAuthMode('key')}
                className={`flex items-center justify-center gap-1 rounded-lg border py-1.5 text-xs font-medium ${
                  authMode === 'key'
                    ? 'border-indigo-500 bg-indigo-500/20 text-indigo-300'
                    : 'border-slate-800 bg-slate-950 text-slate-400 hover:text-white'
                }`}
              >
                Private Key
              </button>
            </div>

            {authMode === 'vault' && (
              <select
                required
                value={credentialId}
                onChange={(e) => setCredentialId(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-indigo-500 focus:outline-none"
              >
                <option value="" disabled>
                  Select credential from Vault...
                </option>
                {credentials.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.type})
                  </option>
                ))}
              </select>
            )}

            {authMode === 'password' && (
              <input
                type="password"
                required
                placeholder="One-time SSH password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-indigo-500 focus:outline-none"
              />
            )}

            {authMode === 'key' && (
              <div className="space-y-2">
                <textarea
                  required
                  rows={4}
                  placeholder="-----BEGIN OPENSSH PRIVATE KEY-----"
                  value={privateKey}
                  onChange={(e) => setPrivateKey(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 p-2.5 font-mono text-xs text-slate-200 focus:border-indigo-500 focus:outline-none"
                />
                <input
                  type="password"
                  placeholder="Passphrase (optional)"
                  value={passphrase}
                  onChange={(e) => setPassphrase(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white focus:border-indigo-500 focus:outline-none"
                />
              </div>
            )}
          </div>

          {/* Multi-Hop Bastion Chain */}
          <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3 space-y-2">
            <div className="flex items-center justify-between">
              <label className="flex items-center gap-1.5 text-xs font-medium text-slate-300">
                <Route className="h-3.5 w-3.5 text-indigo-400" />
                Jump Servers / Bastions (Optional)
              </label>
              {effectiveChain.length > 0 && (
                <span className="rounded bg-indigo-500/20 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-indigo-300">
                  {effectiveChain.length} {effectiveChain.length === 1 ? 'hop' : 'hops'}
                </span>
              )}
            </div>

            {jumpHostIds.length > 0 && (
              <ol className="space-y-1.5">
                {jumpHostIds.map((jid, idx) => {
                  const target = allSessions.find((s) => s.id === jid);
                  return (
                    <li
                      key={jid}
                      className="flex items-center justify-between gap-2 rounded-md border border-slate-800 bg-slate-900 px-2.5 py-1 text-xs"
                    >
                      <span className="min-w-0 flex-1 font-mono text-slate-200 truncate">
                        <span className="text-indigo-400 mr-1.5">#{idx + 1}</span>
                        {target ? `${target.name} (${target.host})` : jid}
                      </span>
                      <div className="flex items-center gap-0.5 shrink-0">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => handleMoveHop(idx, -1)}
                          className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white disabled:opacity-30"
                        >
                          <ArrowUp className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === jumpHostIds.length - 1}
                          onClick={() => handleMoveHop(idx, 1)}
                          className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white disabled:opacity-30"
                        >
                          <ArrowDown className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRemoveHop(jid)}
                          className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-rose-400"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ol>
            )}

            <div className="flex gap-1.5">
              <select
                value={selectedJump}
                onChange={(e) => setSelectedJump(e.target.value)}
                className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-200 focus:border-indigo-500 focus:outline-none"
              >
                <option value="">Direct connection (or select hop)...</option>
                {availableJumpTargets.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.username}@{s.host})
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={handleAddHop}
                disabled={!selectedJump}
                className="flex shrink-0 items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-40"
              >
                <Plus className="h-3 w-3" /> Add
              </button>
            </div>

            {effectiveChain.length > 0 && (
              <div className="rounded border border-slate-800/80 bg-slate-900/70 px-2 py-1 font-mono text-[10px] text-slate-400 break-all">
                <span className="text-slate-300">NedShell</span>
                {effectiveChain.map((step) => (
                  <span key={`${step.id}-${step.inherited}`}>
                    <span className="text-indigo-400"> → </span>
                    <span className="text-slate-200">{step.label}</span>
                  </span>
                ))}
                <span className="text-indigo-400"> → </span>
                <span className="text-emerald-300">{host.trim() || 'Target'}</span>
              </div>
            )}
          </div>

          <label className="flex items-center justify-between gap-3 rounded-lg border border-slate-800 bg-slate-950/70 px-3 py-2 cursor-pointer">
            <div>
              <div className="text-xs font-medium text-slate-200">
                SSH Agent Forwarding <span className="font-mono text-cyan-300">(-A)</span>
              </div>
              <div className="text-[10px] text-slate-400">
                Forward unlocked vault keys in memory for this session
              </div>
            </div>
            <input
              type="checkbox"
              checked={agentForward}
              onChange={(e) => setAgentForward(e.target.checked)}
              className="h-4 w-4 rounded border-slate-700 bg-slate-900 text-indigo-600"
            />
          </label>

          {error && <p className="text-xs text-rose-400">{error}</p>}
        </div>

        <div className="flex justify-end gap-2 border-t border-slate-800 bg-slate-950/60 px-5 py-3 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg px-3.5 py-1.5 text-xs text-slate-400 hover:text-white"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={connecting}
            className="flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
          >
            <Zap className="h-3.5 w-3.5" />
            {connecting ? 'Connecting...' : 'Connect Now'}
          </button>
        </div>
      </form>
    </div>
  );
}
