import { useState } from 'react';
import { Plus, Trash2, X } from 'lucide-react';
import { api } from '../api';
import type { CredentialMeta, Session } from '../types';

interface SessionModalProps {
  initial?: Session | null;
  allSessions: Session[];
  credentials: CredentialMeta[];
  onSaved: () => void;
  onClose: () => void;
}

export function SessionModal({
  initial,
  allSessions,
  credentials,
  onSaved,
  onClose,
}: SessionModalProps) {
  const [name, setName] = useState(initial?.name ?? '');
  const [folderId, setFolderId] = useState(initial?.folder_id ?? '');
  const [host, setHost] = useState(initial?.host ?? '');
  const [port, setPort] = useState(initial?.port ?? 22);
  const [username, setUsername] = useState(initial?.username ?? 'root');
  const [credentialId, setCredentialId] = useState(
    initial?.credential_id ?? credentials[0]?.id ?? ''
  );
  const [jumpHostIds, setJumpHostIds] = useState<string[]>(initial?.jump_host_ids ?? []);
  const [selectedJump, setSelectedJump] = useState('');
  const [error, setError] = useState('');

  const availableJumpHosts = allSessions.filter((s) => s.id !== initial?.id);

  const addJumpHost = () => {
    if (!selectedJump || jumpHostIds.includes(selectedJump)) return;
    setJumpHostIds([...jumpHostIds, selectedJump]);
    setSelectedJump('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      await api.saveSession({
        id: initial?.id ?? '',
        name: name.trim(),
        folder_id: folderId.trim() || undefined,
        host: host.trim(),
        port: Number(port) || 22,
        username: username.trim(),
        credential_id: credentialId,
        jump_host_ids: jumpHostIds,
      });
      onSaved();
      onClose();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-lg rounded-xl border border-slate-800 bg-slate-900 p-6 shadow-2xl space-y-4"
      >
        <div className="flex items-center justify-between border-b border-slate-800 pb-3">
          <h2 className="font-semibold text-white">
            {initial ? 'Edit SSH Session' : 'New SSH Session'}
          </h2>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-white">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs text-slate-400 mb-1">Session Name</label>
            <input
              required
              placeholder="prod-k8s-master-01"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">Folder / Group</label>
            <input
              placeholder="Production / K8s"
              value={folderId}
              onChange={(e) => setFolderId(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            />
          </div>
        </div>

        <div className="grid grid-cols-4 gap-3">
          <div className="col-span-2">
            <label className="block text-xs text-slate-400 mb-1">Host / IP</label>
            <input
              required
              placeholder="10.24.0.15"
              value={host}
              onChange={(e) => setHost(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white font-mono"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">Port</label>
            <input
              type="number"
              required
              value={port}
              onChange={(e) => setPort(Number(e.target.value))}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white font-mono"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">Username</label>
            <input
              required
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white font-mono"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs text-slate-400 mb-1">Vault Credential</label>
          <select
            required
            value={credentialId}
            onChange={(e) => setCredentialId(e.target.value)}
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
          >
            <option value="" disabled>
              Select an encrypted key or password...
            </option>
            {credentials.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} ({c.type})
              </option>
            ))}
          </select>
        </div>

        <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3 space-y-2">
          <label className="block text-xs font-medium text-slate-300">
            Jump Servers (Ordered ProxyJump Chain)
          </label>
          {jumpHostIds.length > 0 && (
            <ol className="space-y-1.5">
              {jumpHostIds.map((jid, idx) => {
                const target = allSessions.find((s) => s.id === jid);
                return (
                  <li
                    key={jid}
                    className="flex items-center justify-between rounded bg-slate-900 px-2.5 py-1.5 text-xs"
                  >
                    <span>
                      <span className="text-indigo-400 font-mono mr-2">Hop #{idx + 1}</span>
                      {target ? `${target.name} (${target.host})` : jid}
                    </span>
                    <button
                      type="button"
                      onClick={() => setJumpHostIds(jumpHostIds.filter((id) => id !== jid))}
                      className="text-slate-500 hover:text-rose-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </li>
                );
              })}
            </ol>
          )}
          <div className="flex gap-2">
            <select
              value={selectedJump}
              onChange={(e) => setSelectedJump(e.target.value)}
              className="flex-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
            >
              <option value="">Add bastion / jump host...</option>
              {availableJumpHosts.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.username}@{s.host})
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={addJumpHost}
              className="flex items-center gap-1 rounded-lg bg-slate-800 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-700"
            >
              <Plus className="h-3.5 w-3.5" /> Add Hop
            </button>
          </div>
        </div>

        {error && <p className="text-xs text-rose-400">{error}</p>}

        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg px-4 py-2 text-sm text-slate-400 hover:text-white"
          >
            Cancel
          </button>
          <button
            type="submit"
            className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-500"
          >
            Save Session
          </button>
        </div>
      </form>
    </div>
  );
}
