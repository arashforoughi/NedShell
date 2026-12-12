import { useRef, useState } from 'react';
import { useEscapeKey } from '../hooks/usePanelDismiss';
import { Check, FileUp, KeyRound, Upload, X } from 'lucide-react';
import { api } from '../api';
import type {
  CredentialMeta,
  CredentialPayload,
  ImportedSessionDraft,
  Session,
} from '../types';

interface ImportConfigModalProps {
  credentials: CredentialMeta[];
  onImported: (count: number) => void;
  onClose: () => void;
}

interface KeyMapping {
  mode: 'existing' | 'new';
  existingId: string;
  newName: string;
  privateKey: string;
  passphrase: string;
}

export function ImportConfigModal({
  credentials,
  onImported,
  onClose,
}: ImportConfigModalProps) {
  useEscapeKey(onClose);
  const [step, setStep] = useState<'input' | 'preview'>('input');
  const [configText, setConfigText] = useState('');
  const [defaultFolder, setDefaultFolder] = useState('Imported');
  const [defaultUser, setDefaultUser] = useState('root');
  const [defaultCredId, setDefaultCredId] = useState(credentials[0]?.id ?? '');

  const [drafts, setDrafts] = useState<ImportedSessionDraft[]>([]);
  const [selectedIds, setSelectedIds] = useState<Record<string, boolean>>({});
  const [identityFiles, setIdentityFiles] = useState<string[]>([]);
  const [keyMappings, setKeyMappings] = useState<Record<string, KeyMapping>>({});
  const [warnings, setWarnings] = useState<string[]>([]);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleFileLoad = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setConfigText(text);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleParse = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const res = await api.previewSSHConfig({
        config_text: configText,
        default_folder: defaultFolder.trim() || 'Imported',
        default_user: defaultUser.trim() || 'root',
        default_credential_id: defaultCredId,
      });

      if (!res.sessions || res.sessions.length === 0) {
        setError('No concrete Host entries found in the provided SSH config.');
        return;
      }

      const initialSelected: Record<string, boolean> = {};
      for (const s of res.sessions) {
        initialSelected[s.id] = true;
      }

      const initialMappings: Record<string, KeyMapping> = {};
      for (const path of res.identity_files || []) {
        const baseName = path.split('/').pop() || path;
        initialMappings[path] = {
          mode: 'existing',
          existingId: defaultCredId,
          newName: baseName,
          privateKey: '',
          passphrase: '',
        };
      }

      setDrafts(res.sessions);
      setSelectedIds(initialSelected);
      setIdentityFiles(res.identity_files || []);
      setKeyMappings(initialMappings);
      setWarnings(res.warnings || []);
      setStep('preview');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const updateMapping = (path: string, patch: Partial<KeyMapping>) => {
    setKeyMappings((prev) => ({
      ...prev,
      [path]: { ...prev[path], ...patch },
    }));
  };

  const handleCommit = async () => {
    setError('');
    setSubmitting(true);
    try {
      const newCredentials: CredentialPayload[] = [];
      const resolvedCredByPath: Record<string, string> = {};

      for (const path of identityFiles) {
        const map = keyMappings[path];
        if (!map) continue;
        if (map.mode === 'existing') {
          resolvedCredByPath[path] = map.existingId || defaultCredId;
        } else {
          if (!map.privateKey.trim()) {
            setError(`Paste the private key contents for ${path}, or map it to an existing key.`);
            setSubmitting(false);
            return;
          }
          const newId = `cred_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
          newCredentials.push({
            id: newId,
            name: map.newName.trim() || path,
            type: 'key',
            private_key: map.privateKey.trim(),
            passphrase: map.passphrase || undefined,
          });
          resolvedCredByPath[path] = newId;
        }
      }

      const chosenDrafts = drafts.filter((d) => selectedIds[d.id]);
      if (chosenDrafts.length === 0) {
        setError('Select at least one host to import.');
        setSubmitting(false);
        return;
      }

      const chosenSet = new Set(chosenDrafts.map((d) => d.id));
      const finalSessions: Session[] = chosenDrafts.map((d) => {
        const { identity_file, ...base } = d;
        const mappedCred =
          (identity_file && resolvedCredByPath[identity_file]) ||
          base.credential_id ||
          defaultCredId;
        return {
          ...base,
          credential_id: mappedCred,
          jump_host_ids: (base.jump_host_ids || []).filter((jid) => chosenSet.has(jid)),
        };
      });

      const res = await api.commitSSHConfig({
        sessions: finalSessions,
        new_credentials: newCredentials,
      });
      onImported(res.imported);
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  const selectedCount = Object.values(selectedIds).filter(Boolean).length;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4" data-modal-backdrop="true" onMouseDown={onClose}>
      <div className="w-full max-w-3xl rounded-xl border border-slate-800 bg-slate-900 shadow-2xl overflow-hidden flex flex-col max-h-[90vh]" onMouseDown={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <FileUp className="h-5 w-5 text-indigo-400" />
            <div>
              <h2 className="font-semibold text-white">Import OpenSSH Config (~/.ssh/config)</h2>
              <p className="text-xs text-slate-400">
                {step === 'input'
                  ? 'Paste or upload an OpenSSH config file to extract hosts, keys, and ProxyJump chains.'
                  : `Review ${drafts.length} parsed hosts and map IdentityFile keys to your Vault.`}
              </p>
            </div>
          </div>
          <button onClick={onClose} className="text-slate-400 hover:text-white">
            <X className="h-5 w-5" />
          </button>
        </div>

        {step === 'input' ? (
          <form onSubmit={handleParse} className="p-5 space-y-4 overflow-y-auto">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs text-slate-400 mb-1">Target Folder</label>
                <input
                  value={defaultFolder}
                  onChange={(e) => setDefaultFolder(e.target.value)}
                  placeholder="Imported"
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">Fallback Username</label>
                <input
                  value={defaultUser}
                  onChange={(e) => setDefaultUser(e.target.value)}
                  placeholder="root"
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white font-mono"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">Default Vault Credential</label>
                <select
                  value={defaultCredId}
                  onChange={(e) => setDefaultCredId(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                >
                  <option value="">None (assign later)</option>
                  {credentials.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.type})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-xs text-slate-400">OpenSSH Config Content</label>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs text-slate-200 hover:bg-slate-700"
                >
                  <Upload className="h-3.5 w-3.5" /> Load File
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  className="hidden"
                  onChange={handleFileLoad}
                />
              </div>
              <textarea
                required
                rows={10}
                placeholder={`Host bastion\n  HostName 203.0.113.10\n  User ubuntu\n  IdentityFile ~/.ssh/id_ed25519\n\nHost prod-app-01\n  HostName 10.0.1.50\n  User deploy\n  ProxyJump bastion`}
                value={configText}
                onChange={(e) => setConfigText(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 p-3 font-mono text-xs text-slate-200 focus:border-indigo-500 focus:outline-none"
              />
            </div>

            {error && <p className="text-xs text-rose-400">{error}</p>}

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg px-4 py-2 text-sm text-slate-400 hover:text-white"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
              >
                {submitting ? 'Parsing...' : 'Parse & Preview'}
              </button>
            </div>
          </form>
        ) : (
          <div className="p-5 space-y-4 overflow-y-auto">
            {warnings.length > 0 && (
              <div className="rounded-lg border border-amber-500/30 bg-amber-950/30 px-3 py-2 text-xs text-amber-300">
                {warnings.join(' | ')}
              </div>
            )}

            {/* IdentityFile -> Vault Credential Mapping */}
            {identityFiles.length > 0 && (
              <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3.5 space-y-3">
                <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
                  <KeyRound className="h-3.5 w-3.5 text-indigo-400" />
                  <span>Map Referenced IdentityFiles ({identityFiles.length})</span>
                </div>
                {identityFiles.map((path) => {
                  const m = keyMappings[path];
                  if (!m) return null;
                  return (
                    <div
                      key={path}
                      className="rounded-lg border border-slate-800 bg-slate-900 p-3 space-y-2"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-mono text-xs text-cyan-300">{path}</span>
                        <div className="flex gap-1.5">
                          <button
                            type="button"
                            onClick={() => updateMapping(path, { mode: 'existing' })}
                            className={`rounded px-2.5 py-1 text-xs border ${
                              m.mode === 'existing'
                                ? 'border-indigo-500 bg-indigo-500/20 text-indigo-300'
                                : 'border-slate-700 text-slate-400'
                            }`}
                          >
                            Use Vault Key
                          </button>
                          <button
                            type="button"
                            onClick={() => updateMapping(path, { mode: 'new' })}
                            className={`rounded px-2.5 py-1 text-xs border ${
                              m.mode === 'new'
                                ? 'border-indigo-500 bg-indigo-500/20 text-indigo-300'
                                : 'border-slate-700 text-slate-400'
                            }`}
                          >
                            Paste Private Key
                          </button>
                        </div>
                      </div>

                      {m.mode === 'existing' ? (
                        <select
                          value={m.existingId}
                          onChange={(e) => updateMapping(path, { existingId: e.target.value })}
                          className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white"
                        >
                          <option value="">Use default credential</option>
                          {credentials.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name} ({c.type})
                            </option>
                          ))}
                        </select>
                      ) : (
                        <div className="space-y-2">
                          <input
                            placeholder="Vault label"
                            value={m.newName}
                            onChange={(e) => updateMapping(path, { newName: e.target.value })}
                            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white"
                          />
                          <textarea
                            rows={3}
                            placeholder="-----BEGIN OPENSSH PRIVATE KEY-----"
                            value={m.privateKey}
                            onChange={(e) => updateMapping(path, { privateKey: e.target.value })}
                            className="w-full rounded-lg border border-slate-700 bg-slate-950 p-2 font-mono text-xs text-slate-200"
                          />
                          <input
                            type="password"
                            placeholder="Passphrase (optional)"
                            value={m.passphrase}
                            onChange={(e) => updateMapping(path, { passphrase: e.target.value })}
                            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white"
                          />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {/* Parsed Sessions Table */}
            <div className="rounded-lg border border-slate-800 overflow-hidden">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-950 text-slate-400 border-b border-slate-800">
                  <tr>
                    <th className="p-2.5 w-8"></th>
                    <th className="p-2.5">Alias</th>
                    <th className="p-2.5">Target</th>
                    <th className="p-2.5">Jump Chain</th>
                    <th className="p-2.5">Key File</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {drafts.map((d) => {
                    const jumpNames = (d.jump_host_ids || []).map(
                      (jid) => drafts.find((x) => x.id === jid)?.name || jid
                    );
                    return (
                      <tr key={d.id} className="hover:bg-slate-800/40">
                        <td className="p-2.5">
                          <input
                            type="checkbox"
                            checked={!!selectedIds[d.id]}
                            onChange={() => toggleSelect(d.id)}
                          />
                        </td>
                        <td className="p-2.5 font-medium text-white">{d.name}</td>
                        <td className="p-2.5 font-mono text-slate-300">
                          {d.username}@{d.host}:{d.port}
                        </td>
                        <td className="p-2.5 text-indigo-300">
                          {jumpNames.length > 0 ? jumpNames.join(' → ') : 'Direct'}
                        </td>
                        <td className="p-2.5 font-mono text-slate-400 truncate max-w-[160px]">
                          {d.identity_file || 'Default'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {error && <p className="text-xs text-rose-400">{error}</p>}

            <div className="flex items-center justify-between pt-1">
              <button
                type="button"
                onClick={() => setStep('input')}
                className="rounded-lg px-3 py-2 text-xs text-slate-400 hover:text-white"
              >
                ← Back to Edit
              </button>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-lg px-4 py-2 text-sm text-slate-400 hover:text-white"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={submitting || selectedCount === 0}
                  onClick={handleCommit}
                  className="flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
                >
                  <Check className="h-4 w-4" />
                  {submitting ? 'Importing...' : `Import ${selectedCount} Session(s)`}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
