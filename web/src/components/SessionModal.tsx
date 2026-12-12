import type { EnvironmentTag } from '../types';
import { useMemo, useState } from 'react';
import { FolderPlus, List, Plus, X } from 'lucide-react';
import { api } from '../api';
import type { CredentialMeta, Session } from '../types';

interface SessionModalProps {
  initial: Session | null;
  allSessions: Session[];
  credentials: CredentialMeta[];
  onSaved: () => void;
  onClose: () => void;
}

const NEW_FOLDER_SENTINEL = '__NEW_FOLDER__';

export function SessionModal({
  initial,
  allSessions,
  credentials,
  onSaved,
  onClose,
}: SessionModalProps) {
  const existingFolders = useMemo(() => {
    const set = new Set<string>();
    for (const s of allSessions) {
      const f = (s.folder_id || '').trim();
      if (f && f !== 'General') {
        set.add(f);
      }
    }
    const initFolder = (initial?.folder_id || '').trim();
    if (initFolder && initFolder !== 'General') {
      set.add(initFolder);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [allSessions, initial]);

  const normalizedInitialFolder =
    !initial?.folder_id || initial.folder_id.trim() === 'General'
      ? ''
      : initial.folder_id.trim();

  const [name, setName] = useState(initial?.name ?? '');
  const [environment, setEnvironment] = useState<EnvironmentTag>(initial?.environment ?? '');
  const [agentForward, setAgentForward] = useState<boolean>(!!initial?.agent_forward);
  const [folderId, setFolderId] = useState(normalizedInitialFolder);
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [host, setHost] = useState(initial?.host ?? '');
  const [port, setPort] = useState(initial?.port ?? 22);
  const [username, setUsername] = useState(initial?.username ?? 'root');
  const [credentialId, setCredentialId] = useState(
    initial?.credential_id ?? credentials[0]?.id ?? ''
  );
  const [jumpHostIds, setJumpHostIds] = useState<string[]>(initial?.jump_host_ids ?? []);
  const [selectedJump, setSelectedJump] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const availableJumpTargets = useMemo(
    () =>
      allSessions.filter(
        (s) => s.id !== initial?.id && !jumpHostIds.includes(s.id)
      ),
    [allSessions, initial?.id, jumpHostIds]
  );

  const handleAddHop = () => {
    if (!selectedJump) return;
    setJumpHostIds((prev) => [...prev, selectedJump]);
    setSelectedJump('');
  };

  const handleRemoveHop = (id: string) => {
    setJumpHostIds((prev) => prev.filter((item) => item !== id));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSaving(true);
    try {
      await api.saveSession({
        id: initial?.id ?? '',
        name: name.trim(),
        folder_id: folderId.trim() || 'General',
      environment,
      agent_forward: agentForward,
        host: host.trim(),
        port: Number(port) || 22,
        username: username.trim() || 'root',
        credential_id: credentialId,
        jump_host_ids: jumpHostIds,
      });
      onSaved();
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-lg rounded-xl border border-slate-800 bg-slate-900 shadow-2xl overflow-hidden"
      >
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
          <h2 className="font-semibold text-white">
            {initial ? 'Edit SSH Session' : 'New SSH Session'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-400 mb-1">Session Name</label>
              <input
                required
                placeholder="prod-k8s-master-01"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs text-slate-400 mb-1">Folder / Group</label>
              {creatingFolder ? (
                <div className="flex gap-1.5">
                  <input
                    autoFocus
                    placeholder="Production / K8s"
                    value={folderId}
                    onChange={(e) => setFolderId(e.target.value)}
                    className="min-w-0 flex-1 rounded-lg border border-indigo-500 bg-slate-950 px-3 py-2 text-sm text-white focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      setCreatingFolder(false);
                      if (!existingFolders.includes(folderId.trim())) {
                        setFolderId(existingFolders[0] ?? '');
                      }
                    }}
                    className="shrink-0 rounded-lg border border-slate-700 bg-slate-800 px-2.5 text-slate-300 hover:bg-slate-700 hover:text-white"
                    title="Choose from existing folders"
                  >
                    <List className="h-4 w-4" />
                  </button>
                </div>
              ) : (
                <div className="flex gap-1.5">
                  <select
                    value={folderId}
                    onChange={(e) => {
                      if (e.target.value === NEW_FOLDER_SENTINEL) {
                        setFolderId('');
                        setCreatingFolder(true);
                      } else {
                        setFolderId(e.target.value);
                      }
                    }}
                    className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
                  >
                    <option value="">General</option>
                    {existingFolders.map((f) => (
                      <option key={f} value={f}>
                        {f}
                      </option>
                    ))}
                    <option value={NEW_FOLDER_SENTINEL}>+ Create new folder...</option>
                  </select>
                  <button
                    type="button"
                    onClick={() => {
                      setFolderId('');
                      setCreatingFolder(true);
                    }}
                    className="shrink-0 rounded-lg border border-slate-700 bg-slate-800 px-2.5 text-slate-300 hover:bg-slate-700 hover:text-white"
                    title="New folder"
                  >
                    <FolderPlus className="h-4 w-4" />
                  </button>
                </div>
              )}
            </div>
          </div>

          <div className="grid grid-cols-12 gap-3">
            <div className="col-span-6">
              <label className="block text-xs text-slate-400 mb-1">Host / IP</label>
              <input
                required
                placeholder="10.24.0.15"
                value={host}
                onChange={(e) => setHost(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm text-white focus:border-indigo-500 focus:outline-none"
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
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 font-mono text-sm text-white focus:border-indigo-500 focus:outline-none"
              />
            </div>
            <div className="col-span-4">
              <label className="block text-xs text-slate-400 mb-1">Username</label>
              <input
                required
                placeholder="root"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm text-white focus:border-indigo-500 focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs text-slate-400 mb-1">Vault Credential</label>
            <select
              required
              value={credentialId}
              onChange={(e) => setCredentialId(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
            >
              <option value="" disabled>
                Select a credential from Vault...
              </option>
              {credentials.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.type})
                </option>
              ))}
            </select>
          </div>

          <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3 space-y-2.5">
            <label className="block text-xs text-slate-400">
              Jump Servers (Ordered ProxyJump Chain)
            </label>

            {jumpHostIds.length > 0 && (
              <ol className="space-y-1.5">
                {jumpHostIds.map((jid, idx) => {
                  const target = allSessions.find((s) => s.id === jid);
                  return (
                    <li
                      key={jid}
                      className="flex items-center justify-between rounded-md border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs"
                    >
                      <span className="font-mono text-slate-200">
                        <span className="text-indigo-400 mr-1.5">{idx + 1}.</span>
                        {target ? `${target.name} (${target.host})` : jid}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleRemoveHop(jid)}
                        className="text-slate-400 hover:text-rose-400"
                        title="Remove hop"
                      >
                        <X className="h-3.5 w-3.5" />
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
                className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-200 focus:border-indigo-500 focus:outline-none"
              >
                <option value="">Add bastion / jump host...</option>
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
                className="flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-40"
              >
                <Plus className="h-3.5 w-3.5" /> Add Hop
              </button>
            </div>
          </div>

          {error && <p className="text-xs text-rose-400">{error}</p>}
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-300 mb-1.5">
            Environment Accent
          </label>
          <div className="grid grid-cols-5 gap-1.5 text-xs">
            {(
              [
                { id: '', label: 'Auto', cls: 'border-slate-700 bg-slate-950 text-slate-300' },
                { id: 'prod', label: 'Prod', cls: 'border-rose-500/60 bg-rose-500/20 text-rose-200' },
                { id: 'staging', label: 'Staging', cls: 'border-amber-500/60 bg-amber-500/20 text-amber-200' },
                { id: 'dev', label: 'Dev', cls: 'border-emerald-500/60 bg-emerald-500/20 text-emerald-200' },
                { id: 'infra', label: 'Infra', cls: 'border-cyan-500/60 bg-cyan-500/20 text-cyan-200' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id || 'auto'}
                type="button"
                onClick={() => setEnvironment(opt.id)}
                className={`rounded-lg border py-1.5 font-medium transition-colors ${
                  environment === opt.id
                    ? opt.cls
                    : 'border-slate-800 bg-slate-950/60 text-slate-500 hover:text-slate-300'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

          <label className="flex items-start justify-between gap-3 rounded-lg border border-slate-800 bg-slate-950/70 px-3 py-2.5 cursor-pointer">
            <div>
              <div className="text-xs font-medium text-slate-200">
                SSH Agent Forwarding <span className="font-mono text-cyan-300">(-A)</span>
              </div>
              <div className="text-[11px] text-slate-400">
                Expose unlocked vault keys in memory (<code className="text-slate-300">$SSH_AUTH_SOCK</code>) for git pull &amp; multi-hop SSH
              </div>
            </div>
            <input
              type="checkbox"
              checked={agentForward}
              onChange={(e) => setAgentForward(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-slate-700 bg-slate-900 text-indigo-600"
            />
          </label>

        <div className="flex items-center justify-end gap-2 border-t border-slate-800 bg-slate-950/50 px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg px-4 py-2 text-sm text-slate-400 hover:text-white"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
          >
            {saving ? 'Saving...' : 'Save Session'}
          </button>
        </div>
      </form>
    </div>
  );
}