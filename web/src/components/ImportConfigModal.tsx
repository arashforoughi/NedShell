import { useEffect, useRef, useState } from 'react';
import { useEscapeKey } from '../hooks/usePanelDismiss';
import {
  Check,
  FileCode2,
  FileUp,
  KeyRound,
  Lock,
  Monitor,
  Plus,
  Terminal,
  Upload,
  X,
} from 'lucide-react';
import { api } from '../api';
import { SearchableSelect } from './SearchableSelect';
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

type ImportFormat = 'ssh_config' | 'tabby' | 'mobaxterm' | 'putty' | 'termius';

interface KeyMapping {
  mode: 'existing' | 'new';
  existingId: string;
  newName: string;
  privateKey: string;
  passphrase: string;
}

const FORMAT_META: Record<
  ImportFormat,
  {
    label: string;
    shortLabel: string;
    fileHint: string;
    accept: string;
    description: string;
    placeholder: string;
  }
> = {
  ssh_config: {
    label: 'OpenSSH Config (~/.ssh/config)',
    shortLabel: 'OpenSSH Config',
    fileHint: '~/.ssh/config',
    accept: '.config,.ssh,.txt,*/*',
    description:
      'Paste or upload an OpenSSH config file to extract hosts, IdentityFile keys, and ProxyJump chains.',
    placeholder: `Host bastion\n  HostName 203.0.113.10\n  User ubuntu\n  IdentityFile ~/.ssh/id_ed25519\n\nHost prod-app-01\n  HostName 10.0.1.50\n  User deploy\n  ProxyJump bastion`,
  },
  tabby: {
    label: 'Tabby Config (config.yaml)',
    shortLabel: 'Tabby (YAML)',
    fileHint: 'config.yaml',
    accept: '.yaml,.yml,.txt,application/x-yaml,text/yaml',
    description:
      'Paste or upload Tabby terminal config.yaml to import SSH profiles, folder groups, jump hosts, and private keys.',
    placeholder: `groups:\n  - id: grp-prod\n    name: Production / K8s\nprofiles:\n  - type: ssh\n    name: k8s-master-01\n    group: grp-prod\n    options:\n      host: 10.24.0.15\n      port: 22\n      user: root\n      privateKeys:\n        - file:///Users/arash/.ssh/id_ed25519`,
  },
  mobaxterm: {
    label: 'MobaXterm Sessions (.mxtsessions)',
    shortLabel: 'MobaXterm',
    fileHint: '.mxtsessions / MobaXterm.ini',
    accept: '.mxtsessions,.ini,.txt,*/*',
    description:
      'Paste or upload a MobaXterm .mxtsessions export to import SSH, RDP, and VNC sessions, SubRep folders, gateways, and keys.',
    placeholder: `[Bookmarks]\nSubRep=Production\\K8s\nImgNum=41\nk8s-master-01= #109#0%10.24.0.15%22%root%%-1%-1%%%22%%0%0%0%C:\\Users\\arash\\.ssh\\id_ed25519%%-1%0%0%0%%1080%%0%0%1#MobaFont#10#0#0#-1#15#236,236,236#30,30,30#180,180,192#0#-1#0##xterm#-1#0#_Std_Colors_0_#80#24#0#1#-1#<none>##0#0#-1#0#0# #-1`,
  },
  putty: {
    label: 'PuTTY Registry Export (.reg)',
    shortLabel: 'PuTTY (.reg)',
    fileHint: 'putty-sessions.reg',
    accept: '.reg,.txt,*/*',
    description:
      'Export HKEY_CURRENT_USER\\Software\\SimonTatham\\PuTTY\\Sessions from regedit to import SSH hosts, ports, users, and key paths.',
    placeholder: `Windows Registry Editor Version 5.00\n\n[HKEY_CURRENT_USER\\Software\\SimonTatham\\PuTTY\\Sessions\\Prod%20Web%2001]\n"Protocol"="ssh"\n"HostName"="10.24.0.15"\n"PortNumber"=dword:00000016\n"UserName"="ubuntu"`,
  },
  termius: {
    label: 'Termius Export (JSON / CSV)',
    shortLabel: 'Termius',
    fileHint: 'termius-hosts.json / .csv',
    accept: '.json,.csv,.txt,*/*',
    description:
      'Paste or upload a Termius JSON or CSV export to import hosts, groups, ports, usernames, tags, and SSH key references.',
    placeholder: `Groups,Label,Tags,Hostname/IP,Protocol,Port,Username\nProduction,k8s-master-01,"k8s,prod",10.24.0.15,ssh,22,root\nStaging,api-stg,staging,10.24.1.20,ssh,2222,deploy`,
  },
};

export function ImportConfigModal({
  credentials,
  onImported,
  onClose,
}: ImportConfigModalProps) {
  useEscapeKey(onClose);
  const [format, setFormat] = useState<ImportFormat>('ssh_config');
  const [step, setStep] = useState<'input' | 'preview'>('input');
  const [configText, setConfigText] = useState('');
  const [defaultFolder, setDefaultFolder] = useState('Imported');

  const [localCreds, setLocalCreds] = useState<CredentialMeta[]>(credentials);
  useEffect(() => {
    setLocalCreds((prev) => {
      const seen = new Set(prev.map((c) => c.id));
      const merged = [...prev];
      for (const c of credentials) {
        if (!seen.has(c.id)) merged.push(c);
      }
      return merged;
    });
  }, [credentials]);

  const [defaultCredId, setDefaultCredId] = useState(credentials[0]?.id ?? '');
  const [creatingVaultCred, setCreatingVaultCred] = useState(false);
  const [newVaultName, setNewVaultName] = useState('');
  const [newVaultType, setNewVaultType] = useState<'key' | 'password'>('key');
  const [newVaultKey, setNewVaultKey] = useState('');
  const [newVaultPassphrase, setNewVaultPassphrase] = useState('');
  const [newVaultPassword, setNewVaultPassword] = useState('');
  const [savingVaultCred, setSavingVaultCred] = useState(false);

  const [drafts, setDrafts] = useState<ImportedSessionDraft[]>([]);
  const [selectedIds, setSelectedIds] = useState<Record<string, boolean>>({});
  const [identityFiles, setIdentityFiles] = useState<string[]>([]);
  const [keyMappings, setKeyMappings] = useState<Record<string, KeyMapping>>({});
  const [warnings, setWarnings] = useState<string[]>([]);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const vaultKeyFileRef = useRef<HTMLInputElement | null>(null);
  const mappingKeyFileRefs = useRef<Record<string, HTMLInputElement | null>>({});

  const activeFormat = FORMAT_META[format];

  const handleFileLoad = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const lower = file.name.toLowerCase();
    if (lower.endsWith('.yaml') || lower.endsWith('.yml')) {
      setFormat('tabby');
    } else if (lower.endsWith('.mxtsessions') || lower.endsWith('.ini')) {
      setFormat('mobaxterm');
    } else if (lower.endsWith('.reg')) {
      setFormat('putty');
    } else if (lower.endsWith('.json') || lower.endsWith('.csv')) {
      setFormat('termius');
    }
    const text = await file.text();
    setConfigText(text);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleVaultKeyFileLoad = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setNewVaultKey(text);
    if (!newVaultName.trim()) {
      setNewVaultName(file.name);
    }
    if (vaultKeyFileRef.current) vaultKeyFileRef.current.value = '';
  };

  const handleMappingKeyFileLoad = async (
    path: string,
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    updateMapping(path, {
      mode: 'new',
      privateKey: text,
      newName: keyMappings[path]?.newName || file.name,
    });
    const el = mappingKeyFileRefs.current[path];
    if (el) el.value = '';
  };

  const handleSaveNewVaultCred = async () => {
    setError('');
    if (!newVaultName.trim()) {
      setError('Enter a name for the new Vault credential.');
      return;
    }
    if (newVaultType === 'key' && !newVaultKey.trim()) {
      setError('Paste or load a private key file.');
      return;
    }
    if (newVaultType === 'password' && !newVaultPassword) {
      setError('Enter a password for the new Vault credential.');
      return;
    }
    setSavingVaultCred(true);
    try {
      const created = await api.saveCredential({
        id: '',
        name: newVaultName.trim(),
        type: newVaultType,
        private_key: newVaultType === 'key' ? newVaultKey.trim() : undefined,
        passphrase:
          newVaultType === 'key' && newVaultPassphrase ? newVaultPassphrase : undefined,
        password: newVaultType === 'password' ? newVaultPassword : undefined,
      });
      setLocalCreds((prev) => [created, ...prev.filter((c) => c.id !== created.id)]);
      setDefaultCredId(created.id);
      setCreatingVaultCred(false);
      setNewVaultName('');
      setNewVaultKey('');
      setNewVaultPassphrase('');
      setNewVaultPassword('');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSavingVaultCred(false);
    }
  };

  const handleParse = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const res = await api.previewSSHConfig({
        format,
        config_text: configText,
        default_folder: defaultFolder.trim() || 'Imported',
        default_user: '',
        default_credential_id: defaultCredId,
      });

      if (!res.sessions || res.sessions.length === 0) {
        setError(`No valid host entries found in the provided ${activeFormat.shortLabel} file.`);
        return;
      }

      const initialSelected: Record<string, boolean> = {};
      for (const s of res.sessions) {
        initialSelected[s.id] = true;
      }

      const initialMappings: Record<string, KeyMapping> = {};
      for (const path of res.identity_files || []) {
        const baseName = path.split(/[/\\]/).pop() || path;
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
            setError(
              `Paste or load the private key contents for ${path}, or map it to an existing Vault credential.`
            );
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
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4"
      data-modal-backdrop="true"
      onMouseDown={onClose}
    >
      <div
        className="w-full max-w-3xl rounded-xl border border-slate-800 bg-slate-900 shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <FileUp
              className={`h-5 w-5 ${
                format === 'tabby'
                  ? 'text-purple-400'
                  : format === 'mobaxterm'
                  ? 'text-emerald-400'
                  : format === 'putty'
                  ? 'text-amber-400'
                  : format === 'termius'
                  ? 'text-cyan-400'
                  : 'text-sky-400'
              }`}
            />
            <div>
              <h2 className="font-semibold text-white">Import {activeFormat.label}</h2>
              <p className="text-xs text-slate-400">
                {step === 'input'
                  ? activeFormat.description
                  : `Review ${drafts.length} parsed sessions and map referenced private keys to your Vault.`}
              </p>
            </div>
          </div>
          <button onClick={onClose} className="text-slate-400 hover:text-white">
            <X className="h-5 w-5" />
          </button>
        </div>

        {step === 'input' ? (
          <form onSubmit={handleParse} className="p-5 space-y-4 overflow-y-auto">
            {/* Import Source Format Tabs */}
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Import Source Format
              </label>
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5 rounded-xl border border-slate-800 bg-slate-950 p-1">
                <button
                  type="button"
                  onClick={() => {
                    setFormat('ssh_config');
                    setError('');
                  }}
                  className={`flex items-center justify-center gap-1.5 rounded-lg py-2 px-3 text-xs font-semibold transition-colors ${
                    format === 'ssh_config'
                      ? 'bg-sky-600 text-white shadow-sm'
                      : 'text-slate-400 hover:bg-slate-900 hover:text-white'
                  }`}
                >
                  <Terminal className="h-3.5 w-3.5" />
                  <span>OpenSSH Config</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setFormat('tabby');
                    setError('');
                  }}
                  className={`flex items-center justify-center gap-1.5 rounded-lg py-2 px-3 text-xs font-semibold transition-colors ${
                    format === 'tabby'
                      ? 'bg-purple-600 text-white shadow-sm'
                      : 'text-slate-400 hover:bg-slate-900 hover:text-white'
                  }`}
                >
                  <FileCode2 className="h-3.5 w-3.5" />
                  <span>Tabby (config.yaml)</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setFormat('mobaxterm');
                    setError('');
                  }}
                  className={`flex items-center justify-center gap-1.5 rounded-lg py-2 px-3 text-xs font-semibold transition-colors ${
                    format === 'mobaxterm'
                      ? 'bg-emerald-600 text-white shadow-sm'
                      : 'text-slate-400 hover:bg-slate-900 hover:text-white'
                  }`}
                >
                  <Monitor className="h-3.5 w-3.5" />
                  <span>MobaXterm</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setFormat('putty');
                    setError('');
                  }}
                  className={`flex items-center justify-center gap-1.5 rounded-lg py-2 px-2.5 text-xs font-semibold transition-colors ${
                    format === 'putty'
                      ? 'bg-amber-600 text-white shadow-sm'
                      : 'text-slate-400 hover:bg-slate-900 hover:text-white'
                  }`}
                >
                  <Terminal className="h-3.5 w-3.5" />
                  <span>PuTTY (.reg)</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setFormat('termius');
                    setError('');
                  }}
                  className={`flex items-center justify-center gap-1.5 rounded-lg py-2 px-2.5 text-xs font-semibold transition-colors ${
                    format === 'termius'
                      ? 'bg-cyan-600 text-white shadow-sm'
                      : 'text-slate-400 hover:bg-slate-900 hover:text-white'
                  }`}
                >
                  <FileCode2 className="h-3.5 w-3.5" />
                  <span>Termius</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Default / Fallback Folder
                </label>
                <input
                  value={defaultFolder}
                  onChange={(e) => setDefaultFolder(e.target.value)}
                  placeholder="Imported"
                  className="h-[38px] w-full rounded-lg border border-slate-700 bg-slate-950 px-3 text-sm text-white focus:border-indigo-500 focus:outline-none"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-xs font-medium text-slate-300">
                    Default Vault Credential
                  </label>
                  <button
                    type="button"
                    onClick={() => setCreatingVaultCred((v) => !v)}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-indigo-400 hover:text-indigo-300"
                  >
                    <Plus className="h-3 w-3" />
                    <span>{creatingVaultCred ? 'Cancel New' : 'Import / New Vault'}</span>
                  </button>
                </div>
                <SearchableSelect
                  value={defaultCredId}
                  onChange={setDefaultCredId}
                  options={[
                    { value: '', label: 'None (assign later)' },
                    ...localCreds.map((c) => ({
                      value: c.id,
                      label: c.name,
                      sublabel: c.type === 'key' ? 'SSH Key' : 'Password',
                    })),
                  ]}
                  placeholder="None (assign later)"
                  searchPlaceholder="Search Vault credentials..."
                />
              </div>
            </div>

            {creatingVaultCred && (
              <div className="rounded-xl border border-indigo-500/35 bg-slate-950/90 p-3.5 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-indigo-300">
                    <KeyRound className="h-3.5 w-3.5" />
                    <span>Add or Import Credential to Vault</span>
                  </div>
                  <div className="flex rounded-lg border border-slate-800 bg-slate-900 p-0.5 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setNewVaultType('key')}
                      className={`rounded-md px-2.5 py-0.5 font-medium transition-colors ${
                        newVaultType === 'key'
                          ? 'bg-indigo-600 text-white'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      SSH Key
                    </button>
                    <button
                      type="button"
                      onClick={() => setNewVaultType('password')}
                      className={`rounded-md px-2.5 py-0.5 font-medium transition-colors ${
                        newVaultType === 'password'
                          ? 'bg-indigo-600 text-white'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      Password
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <input
                    value={newVaultName}
                    onChange={(e) => setNewVaultName(e.target.value)}
                    placeholder="Credential label (e.g. prod-ed25519)"
                    className="h-9 rounded-lg border border-slate-700 bg-slate-900 px-3 text-xs text-white focus:border-indigo-500 focus:outline-none"
                  />
                  {newVaultType === 'key' ? (
                    <input
                      type="password"
                      value={newVaultPassphrase}
                      onChange={(e) => setNewVaultPassphrase(e.target.value)}
                      placeholder="Key passphrase (optional)"
                      className="h-9 rounded-lg border border-slate-700 bg-slate-900 px-3 text-xs text-white focus:border-indigo-500 focus:outline-none"
                    />
                  ) : (
                    <div className="relative">
                      <Lock className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
                      <input
                        type="password"
                        value={newVaultPassword}
                        onChange={(e) => setNewVaultPassword(e.target.value)}
                        placeholder="SSH password"
                        className="h-9 w-full rounded-lg border border-slate-700 bg-slate-900 pl-8 pr-3 text-xs text-white focus:border-indigo-500 focus:outline-none"
                      />
                    </div>
                  )}
                </div>

                {newVaultType === 'key' && (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] text-slate-400">Private Key PEM</span>
                      <button
                        type="button"
                        onClick={() => vaultKeyFileRef.current?.click()}
                        className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800 px-2 py-0.5 text-[11px] text-slate-200 hover:bg-slate-700"
                      >
                        <Upload className="h-3 w-3" /> Load Key File
                      </button>
                      <input
                        ref={vaultKeyFileRef}
                        type="file"
                        className="hidden"
                        onChange={handleVaultKeyFileLoad}
                      />
                    </div>
                    <textarea
                      rows={3}
                      value={newVaultKey}
                      onChange={(e) => setNewVaultKey(e.target.value)}
                      placeholder="-----BEGIN OPENSSH PRIVATE KEY-----"
                      className="w-full rounded-lg border border-slate-700 bg-slate-900 p-2 font-mono text-xs text-slate-200 focus:border-indigo-500 focus:outline-none"
                    />
                  </div>
                )}

                <div className="flex justify-end">
                  <button
                    type="button"
                    disabled={savingVaultCred}
                    onClick={() => void handleSaveNewVaultCred()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
                  >
                    <Check className="h-3.5 w-3.5" />
                    <span>{savingVaultCred ? 'Saving...' : 'Save to Vault & Select'}</span>
                  </button>
                </div>
              </div>
            )}

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-xs font-medium text-slate-300">
                  {activeFormat.shortLabel} Content ({activeFormat.fileHint})
                </label>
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
                  accept={activeFormat.accept}
                  className="hidden"
                  onChange={handleFileLoad}
                />
              </div>
              <textarea
                required
                rows={9}
                placeholder={activeFormat.placeholder}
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

            {identityFiles.length > 0 && (
              <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3.5 space-y-3">
                <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
                  <KeyRound className="h-3.5 w-3.5 text-indigo-400" />
                  <span>Map Referenced Private Keys ({identityFiles.length})</span>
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
                            Use Vault Credential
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
                            Import / Paste Key
                          </button>
                          <button
                            type="button"
                            onClick={() => mappingKeyFileRefs.current[path]?.click()}
                            className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs text-slate-200 hover:bg-slate-700"
                          >
                            <Upload className="h-3 w-3" /> Load File
                          </button>
                          <input
                            ref={(el) => {
                              mappingKeyFileRefs.current[path] = el;
                            }}
                            type="file"
                            className="hidden"
                            onChange={(e) => void handleMappingKeyFileLoad(path, e)}
                          />
                        </div>
                      </div>

                      {m.mode === 'existing' ? (
                        <SearchableSelect
                          size="sm"
                          value={m.existingId}
                          onChange={(val) => updateMapping(path, { existingId: val })}
                          options={[
                            { value: '', label: 'Use default credential' },
                            ...localCreds.map((c) => ({
                              value: c.id,
                              label: c.name,
                              sublabel: c.type === 'key' ? 'SSH Key' : 'Password',
                            })),
                          ]}
                          placeholder="Use default credential"
                          searchPlaceholder="Search Vault credentials..."
                        />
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

            <div className="rounded-lg border border-slate-800 overflow-hidden">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-950 text-slate-400 border-b border-slate-800">
                  <tr>
                    <th className="p-2.5 w-8"></th>
                    <th className="p-2.5">Name</th>
                    <th className="p-2.5">Folder</th>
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
                    const proto = (d.protocol || 'ssh').toUpperCase();
                    return (
                      <tr key={d.id} className="hover:bg-slate-800/40">
                        <td className="p-2.5">
                          <input
                            type="checkbox"
                            checked={!!selectedIds[d.id]}
                            onChange={() => toggleSelect(d.id)}
                          />
                        </td>
                        <td className="p-2.5 font-medium text-white">
                          <div className="flex items-center gap-1.5">
                            <span
                              className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                                proto === 'RDP'
                                  ? 'bg-sky-500/20 text-sky-300'
                                  : proto === 'VNC'
                                  ? 'bg-cyan-500/20 text-cyan-300'
                                  : 'bg-indigo-500/20 text-indigo-300'
                              }`}
                            >
                              {proto}
                            </span>
                            <span>{d.name}</span>
                          </div>
                        </td>
                        <td className="p-2.5 text-slate-300">{d.folder_id || defaultFolder}</td>
                        <td className="p-2.5 font-mono text-slate-300">
                          {d.username ? `${d.username}@` : ''}
                          {d.host}:{d.port}
                        </td>
                        <td className="p-2.5 text-indigo-300">
                          {jumpNames.length > 0 ? jumpNames.join(' → ') : 'Direct'}
                        </td>
                        <td className="p-2.5 font-mono text-slate-400 truncate max-w-[140px]">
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
