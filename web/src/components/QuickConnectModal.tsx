import { useState } from 'react';
import { KeyRound, Lock, X, Zap } from 'lucide-react';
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

export function QuickConnectModal({
  initialTarget = '',
  allSessions,
  credentials,
  onConnected,
  onClose,
}: QuickConnectModalProps) {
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
  const [jumpHostId, setJumpHostId] = useState('');

  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState('');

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
        jump_host_ids: jumpHostId ? [jumpHostId] : undefined,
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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-md rounded-xl border border-slate-800 bg-slate-900 shadow-2xl overflow-hidden"
      >
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3.5">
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

        <div className="p-5 space-y-4">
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

          {/* Optional Bastion Jump Host */}
          <div>
            <label className="block text-xs text-slate-400 mb-1">
              Jump Server / Bastion (Optional)
            </label>
            <select
              value={jumpHostId}
              onChange={(e) => setJumpHostId(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-200 focus:border-indigo-500 focus:outline-none"
            >
              <option value="">Direct connection (no jump host)</option>
              {allSessions.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.username}@{s.host})
                </option>
              ))}
            </select>
          </div>

          {error && <p className="text-xs text-rose-400">{error}</p>}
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

<div className="flex justify-end gap-2 border-t border-slate-800 bg-slate-950/60 px-5 py-3">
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