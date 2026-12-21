import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { useEscapeKey } from '../hooks/usePanelDismiss';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  ClipboardPaste,
  FileCode2,
  FileUp,
  Folder,
  KeyRound,
  Lock,
  Monitor,
  Plus,
  Search,
  Server,
  Sparkles,
  Terminal,
  Trash2,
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

interface FormatSpec {
  id: ImportFormat;
  label: string;
  shortLabel: string;
  fileHint: string;
  accept: string;
  description: string;
  placeholder: string;
  accentText: string;
  accentBg: string;
  accentBorder: string;
  accentRing: string;
}

const FORMAT_LIST: FormatSpec[] = [
  {
    id: 'ssh_config',
    label: 'OpenSSH Config',
    shortLabel: 'OpenSSH',
    fileHint: '~/.ssh/config',
    accept: '.config,.ssh,.txt,*/*',
    description:
      'Extract hosts, IdentityFile keys, and ProxyJump chains directly from your OpenSSH config.',
    placeholder: `Host bastion\n  HostName 203.0.113.10\n  User ubuntu\n  IdentityFile ~/.ssh/id_ed25519\n\nHost prod-app-01\n  HostName 10.1.1.50\n  User deploy\n  ProxyJump bastion`,
    accentText: 'text-sky-300',
    accentBg: 'bg-sky-500/15',
    accentBorder: 'border-sky-500/55',
    accentRing: 'ring-sky-500/25',
  },
  {
    id: 'tabby',
    label: 'Tabby Terminal',
    shortLabel: 'Tabby',
    fileHint: 'config.yaml',
    accept: '.yaml,.yml,.txt,application/x-yaml,text/yaml',
    description:
      'Import SSH profiles, folder groups, jump hosts, and private key paths from Tabby config.yaml.',
    placeholder: `groups:\n  - id: grp-prod\n    name: Production / K8s\nprofiles:\n  - type: ssh\n    name: k8s-master-01\n    group: grp-prod\n    options:\n      host: 10.24.0.15\n      port: 22\n      user: root\n      privateKeys:\n        - file:///Users/arash/.ssh/id_ed25519`,
    accentText: 'text-purple-300',
    accentBg: 'bg-purple-500/15',
    accentBorder: 'border-purple-500/55',
    accentRing: 'ring-purple-500/25',
  },
  {
    id: 'mobaxterm',
    label: 'MobaXterm',
    shortLabel: 'MobaXterm',
    fileHint: '.mxtsessions',
    accept: '.mxtsessions,.ini,.txt,*/*',
    description:
      'Import SSH, RDP, and VNC bookmarks, SubRep folders, jump gateways, and key files.',
    placeholder: `[Bookmarks]\nSubRep=Production\\K8s\nImgNum=41\nk8s-master-01= #109#0%10.24.0.15%22%root%%-1%-1%%%22%%0%0%0%C:\\Users\\arash\\.ssh\\id_ed25519%%-1%0%0%0%%1080%%0%0%1#MobaFont#10#0#0#-1#15#236,236,236#30,30,30#180,180,192#0#-1#0##xterm#-1#0#_Std_Colors_0_#80#24#0#1#-1#<none>##0#0#-1#0#0# #-1`,
    accentText: 'text-emerald-300',
    accentBg: 'bg-emerald-500/15',
    accentBorder: 'border-emerald-500/55',
    accentRing: 'ring-emerald-500/25',
  },
  {
    id: 'putty',
    label: 'PuTTY Registry',
    shortLabel: 'PuTTY',
    fileHint: '.reg export',
    accept: '.reg,.txt,*/*',
    description:
      'Export HKCU\\Software\\SimonTatham\\PuTTY\\Sessions from regedit to import SSH hosts and ports.',
    placeholder: `Windows Registry Editor Version 5.00\n\n[HKEY_CURRENT_USER\\Software\\SimonTatham\\PuTTY\\Sessions\\Prod%20Web%2001]\n"Protocol"="ssh"\n"HostName"="10.24.0.15"\n"PortNumber"=dword:00000016\n"UserName"="ubuntu"`,
    accentText: 'text-amber-300',
    accentBg: 'bg-amber-500/15',
    accentBorder: 'border-amber-500/55',
    accentRing: 'ring-amber-500/25',
  },
  {
    id: 'termius',
    label: 'Termius',
    shortLabel: 'Termius',
    fileHint: '.json / .csv',
    accept: '.json,.csv,.txt,*/*',
    description:
      'Import hosts, groups, ports, usernames, tags, and key references from Termius JSON or CSV.',
    placeholder: `Groups,Label,Tags,Hostname/IP,Protocol,Port,Username\nProduction,k8s-master-01,"k8s,prod",10.24.0.15,ssh,22,root\nStaging,api-stg,staging,10.24.1.20,ssh,2222,deploy`,
    accentText: 'text-cyan-300',
    accentBg: 'bg-cyan-500/15',
    accentBorder: 'border-cyan-500/55',
    accentRing: 'ring-cyan-500/25',
  },
];

const FORMAT_MAP: Record<ImportFormat, FormatSpec> = Object.fromEntries(
  FORMAT_LIST.map((item) => [item.id, item])
) as Record<ImportFormat, FormatSpec>;

function detectFormatFromContent(text: string, filename?: string): ImportFormat | null {
  const lowerName = (filename || '').toLowerCase();
  if (lowerName.endsWith('.yaml') || lowerName.endsWith('.yml')) return 'tabby';
  if (lowerName.endsWith('.mxtsessions') || lowerName.endsWith('.ini')) return 'mobaxterm';
  if (lowerName.endsWith('.reg')) return 'putty';
  if (lowerName.endsWith('.json') || lowerName.endsWith('.csv')) return 'termius';

  const trimmed = text.trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();

  if (
    lower.includes('simontatham\\putty\\sessions') ||
    trimmed.startsWith('Windows Registry Editor') ||
    trimmed.startsWith('REGEDIT4')
  ) {
    return 'putty';
  }
  if (trimmed.includes('[Bookmarks') || trimmed.includes('SubRep=')) {
    return 'mobaxterm';
  }
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    if (trimmed.includes('"hosts"') || trimmed.includes('"address"') || trimmed.includes('"hostname"')) {
      return 'termius';
    }
  }
  const firstLine = trimmed.split('\n')[0]?.toLowerCase() || '';
  if (firstLine.includes(',') && (firstLine.includes('hostname') || firstLine.includes('label'))) {
    return 'termius';
  }
  if (/^\s*(profiles|groups)\s*:/m.test(trimmed)) {
    return 'tabby';
  }
  if (/^\s*Host\s+\S+/im.test(trimmed) && /^\s*HostName\s+\S+/im.test(trimmed)) {
    return 'ssh_config';
  }
  return null;
}

function formatByteSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function FormatIcon({ id, className }: { id: ImportFormat; className?: string }) {
  switch (id) {
    case 'tabby':
      return <FileCode2 className={className} />;
    case 'mobaxterm':
      return <Monitor className={className} />;
    case 'putty':
      return <Terminal className={className} />;
    case 'termius':
      return <Server className={className} />;
    default:
      return <Terminal className={className} />;
  }
}

export function ImportConfigModal({
  credentials,
  onImported,
  onClose,
}: ImportConfigModalProps) {
  useEscapeKey(onClose);
  const [format, setFormat] = useState<ImportFormat>('ssh_config');
  const [autoDetectedFormat, setAutoDetectedFormat] = useState<ImportFormat | null>(null);
  const [loadedFileMeta, setLoadedFileMeta] = useState<{ name: string; size: number } | null>(null);
  const [isDraggingFile, setIsDraggingFile] = useState(false);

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
  const [previewSearch, setPreviewSearch] = useState('');
  const [identityFiles, setIdentityFiles] = useState<string[]>([]);
  const [keyMappings, setKeyMappings] = useState<Record<string, KeyMapping>>({});
  const [warnings, setWarnings] = useState<string[]>([]);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const vaultKeyFileRef = useRef<HTMLInputElement | null>(null);
  const mappingKeyFileRefs = useRef<Record<string, HTMLInputElement | null>>({});

  const activeFormat = FORMAT_MAP[format];

  const applyLoadedText = (text: string, fileInfo?: { name: string; size: number }) => {
    setConfigText(text);
    setError('');
    if (fileInfo) {
      setLoadedFileMeta(fileInfo);
    }
    const detected = detectFormatFromContent(text, fileInfo?.name);
    if (detected) {
      setFormat(detected);
      setAutoDetectedFormat(detected);
    } else {
      setAutoDetectedFormat(null);
    }
  };

  const loadConfigFile = async (file: File) => {
    const text = await file.text();
    applyLoadedText(text, { name: file.name, size: file.size });
  };

  const handleFileLoad = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    await loadConfigFile(file);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleDropZoneDrop = async (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingFile(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      await loadConfigFile(file);
    }
  };

  const handlePasteFromClipboard = async () => {
    setError('');
    try {
      const text = await navigator.clipboard.readText();
      if (!text.trim()) {
        setError('Clipboard is empty.');
        return;
      }
      setLoadedFileMeta(null);
      applyLoadedText(text);
    } catch {
      setError('Clipboard access was denied — paste directly into the box below with Cmd/Ctrl+V.');
    }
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
    if (!configText.trim()) {
      setError(`Drop, browse, or paste a ${activeFormat.label} file first.`);
      return;
    }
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
        setError(`No valid host entries found in the provided ${activeFormat.label} content.`);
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
      setPreviewSearch('');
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

  const selectedCount = useMemo(
    () => Object.values(selectedIds).filter(Boolean).length,
    [selectedIds]
  );

  const filteredDrafts = useMemo(() => {
    const q = previewSearch.trim().toLowerCase();
    if (!q) return drafts;
    return drafts.filter((d) => {
      const hay = [
        d.name,
        d.host,
        d.username,
        d.folder_id || defaultFolder,
        d.protocol || 'ssh',
        ...(d.tags || []),
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [drafts, previewSearch, defaultFolder]);

  const allFilteredSelected =
    filteredDrafts.length > 0 && filteredDrafts.every((d) => Boolean(selectedIds[d.id]));

  const toggleSelectAllFiltered = () => {
    setSelectedIds((prev) => {
      const next = { ...prev };
      for (const d of filteredDrafts) {
        next[d.id] = !allFilteredSelected;
      }
      return next;
    });
  };

  const uniqueFoldersCount = useMemo(() => {
    const set = new Set(drafts.map((d) => (d.folder_id || defaultFolder || 'Imported').trim()));
    return set.size;
  }, [drafts, defaultFolder]);

  const hostCountByKeyPath = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const d of drafts) {
      if (d.identity_file) {
        counts[d.identity_file] = (counts[d.identity_file] || 0) + 1;
      }
    }
    return counts;
  }, [drafts]);

  const lineCount = configText ? configText.split('\n').length : 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4"
      data-modal-backdrop="true"
      onMouseDown={onClose}
    >
      <div
        className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-700/80 bg-slate-900 shadow-2xl shadow-black/75"
        onMouseDown={(e) => e.stopPropagation()}
      >
        {/* Top Header + Step Indicator */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 bg-slate-950/80 px-6 py-4 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div
              className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border ${activeFormat.accentBorder} ${activeFormat.accentBg} ${activeFormat.accentText}`}
            >
              <FileUp className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="text-base font-bold text-white truncate">
                  Import Hosts &amp; Sessions
                </h2>
                <span
                  className={`hidden sm:inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold ${activeFormat.accentBorder} ${activeFormat.accentBg} ${activeFormat.accentText}`}
                >
                  {activeFormat.label}
                </span>
              </div>
              <p className="text-xs text-slate-400 truncate">
                {step === 'input'
                  ? activeFormat.description
                  : `Review parsed hosts, adjust selection, and map referenced keys to your Vault.`}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <div className="hidden md:flex items-center gap-1.5 rounded-full border border-slate-800 bg-slate-900/90 p-1 text-[11px]">
              <button
                type="button"
                onClick={() => setStep('input')}
                className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 font-medium transition-colors ${
                  step === 'input'
                    ? 'bg-indigo-600 text-white shadow-sm'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                <span className="flex h-4 w-4 items-center justify-center rounded-full bg-black/25 font-mono text-[10px]">
                  {step === 'preview' ? <Check className="h-2.5 w-2.5" /> : '1'}
                </span>
                <span>Source</span>
              </button>
              <span className="text-slate-600">→</span>
              <span
                className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 font-medium ${
                  step === 'preview'
                    ? 'bg-indigo-600 text-white shadow-sm'
                    : 'text-slate-500'
                }`}
              >
                <span className="flex h-4 w-4 items-center justify-center rounded-full bg-black/25 font-mono text-[10px]">
                  2
                </span>
                <span>Review &amp; Map</span>
              </span>
            </div>

            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white transition-colors"
              aria-label="Close import modal"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {step === 'input' ? (
          <form onSubmit={handleParse} className="flex flex-1 min-h-0 flex-col">
            <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
              {/* 1. Source Format Cards */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                    1. Choose Source Format
                  </label>
                  {autoDetectedFormat && (
                    <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-medium text-emerald-300">
                      <Sparkles className="h-3 w-3" />
                      <span>Auto-detected {FORMAT_MAP[autoDetectedFormat].shortLabel}</span>
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                  {FORMAT_LIST.map((item) => {
                    const active = format === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          setFormat(item.id);
                          setAutoDetectedFormat(null);
                          setError('');
                        }}
                        className={`group flex flex-col items-start gap-1 rounded-xl border p-2.5 text-left transition-all ${
                          active
                            ? `${item.accentBorder} ${item.accentBg} ring-2 ${item.accentRing}`
                            : 'border-slate-800 bg-slate-950/65 hover:border-slate-700 hover:bg-slate-800/50'
                        }`}
                      >
                        <div className="flex w-full items-center justify-between">
                          <FormatIcon
                            id={item.id}
                            className={`h-4 w-4 ${
                              active ? item.accentText : 'text-slate-400 group-hover:text-slate-200'
                            }`}
                          />
                          {active && (
                            <span className={`h-1.5 w-1.5 rounded-full bg-current ${item.accentText}`} />
                          )}
                        </div>
                        <span
                          className={`text-xs font-semibold ${
                            active ? 'text-white' : 'text-slate-200'
                          }`}
                        >
                          {item.shortLabel}
                        </span>
                        <span className="font-mono text-[10px] text-slate-400 truncate w-full">
                          {item.fileHint}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 2. Drag & Drop + Paste Content Box */}
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                    2. Drop File or Paste Config
                  </label>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/90 px-2.5 py-1 text-xs font-medium text-slate-200 hover:border-slate-600 hover:bg-slate-700 hover:text-white transition-colors"
                    >
                      <Upload className="h-3.5 w-3.5 text-indigo-300" />
                      <span>Browse File</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handlePasteFromClipboard()}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700/80 bg-slate-800/60 px-2.5 py-1 text-xs font-medium text-slate-300 hover:bg-slate-800 hover:text-white transition-colors"
                    >
                      <ClipboardPaste className="h-3.5 w-3.5" />
                      <span>Paste</span>
                    </button>
                    {!configText.trim() ? (
                      <button
                        type="button"
                        onClick={() => {
                          setLoadedFileMeta(null);
                          setConfigText(activeFormat.placeholder);
                          setError('');
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1 text-xs text-slate-400 hover:border-slate-700 hover:text-slate-200 transition-colors"
                        title="Insert an example config for this format"
                      >
                        <span>Sample</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setConfigText('');
                          setLoadedFileMeta(null);
                          setAutoDetectedFormat(null);
                          setError('');
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-900 px-2 py-1 text-xs text-slate-400 hover:border-rose-500/40 hover:text-rose-300 transition-colors"
                        title="Clear content"
                      >
                        <Trash2 className="h-3 w-3" />
                        <span>Clear</span>
                      </button>
                    )}
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept={activeFormat.accept}
                      className="hidden"
                      onChange={handleFileLoad}
                    />
                  </div>
                </div>

                <div
                  onDragEnter={(e) => {
                    e.preventDefault();
                    setIsDraggingFile(true);
                  }}
                  onDragOver={(e) => {
                    e.preventDefault();
                    if (!isDraggingFile) setIsDraggingFile(true);
                  }}
                  onDragLeave={(e) => {
                    e.preventDefault();
                    if (e.currentTarget === e.target) setIsDraggingFile(false);
                  }}
                  onDrop={(e) => void handleDropZoneDrop(e)}
                  className={`relative overflow-hidden rounded-xl border transition-all ${
                    isDraggingFile
                      ? 'border-indigo-400 bg-indigo-950/35 ring-2 ring-indigo-500/35'
                      : 'border-slate-800 bg-slate-950/90 focus-within:border-indigo-500/70'
                  }`}
                >
                  {isDraggingFile && (
                    <div className="pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 bg-slate-950/85 backdrop-blur-[1px]">
                      <div className="flex h-11 w-11 items-center justify-center rounded-full border border-indigo-400/50 bg-indigo-500/20 text-indigo-300">
                        <Upload className="h-5 w-5" />
                      </div>
                      <p className="text-sm font-semibold text-white">
                        Drop your config file here
                      </p>
                      <p className="text-xs text-slate-400">
                        Format will be detected automatically
                      </p>
                    </div>
                  )}

                  {loadedFileMeta && (
                    <div className="flex items-center justify-between gap-2 border-b border-slate-800/90 bg-slate-900/75 px-3.5 py-2 text-xs">
                      <div className="flex items-center gap-2 min-w-0">
                        <FileCode2 className={`h-3.5 w-3.5 shrink-0 ${activeFormat.accentText}`} />
                        <span className="font-mono font-medium text-slate-200 truncate">
                          {loadedFileMeta.name}
                        </span>
                        <span className="shrink-0 rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
                          {formatByteSize(loadedFileMeta.size)} · {lineCount} lines
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="shrink-0 text-[11px] font-medium text-indigo-300 hover:text-indigo-200"
                      >
                        Replace file
                      </button>
                    </div>
                  )}

                  <textarea
                    rows={8}
                    placeholder={`Drop a ${activeFormat.fileHint} file here or paste content directly...\n\nExample:\n${activeFormat.placeholder}`}
                    value={configText}
                    onChange={(e) => {
                      const val = e.target.value;
                      setConfigText(val);
                      if (!val.trim()) {
                        setLoadedFileMeta(null);
                        setAutoDetectedFormat(null);
                      } else if (!configText.trim() && val.length > 20) {
                        const detected = detectFormatFromContent(val);
                        if (detected && detected !== format) {
                          setFormat(detected);
                          setAutoDetectedFormat(detected);
                        }
                      }
                    }}
                    className="w-full resize-y bg-transparent p-3.5 font-mono text-xs leading-relaxed text-slate-200 placeholder:text-slate-600 focus:outline-none"
                  />

                  <div className="flex items-center justify-between border-t border-slate-800/80 bg-slate-950/90 px-3.5 py-1.5 text-[11px] text-slate-500">
                    <span>Drag &amp; drop any .ssh/config, .yaml, .mxtsessions, .reg, .json, or .csv</span>
                    {configText.trim() && (
                      <span className="font-mono text-slate-400">
                        {lineCount} line{lineCount === 1 ? '' : 's'}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {/* 3. Target Defaults */}
              <div className="rounded-xl border border-slate-800/90 bg-slate-950/55 p-4 space-y-3.5">
                <div className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                  3. Import Defaults
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1.5">
                      Fallback Folder
                    </label>
                    <div className="relative">
                      <Folder className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
                      <input
                        value={defaultFolder}
                        onChange={(e) => setDefaultFolder(e.target.value)}
                        placeholder="Imported"
                        className="h-[38px] w-full rounded-lg border border-slate-700 bg-slate-900/90 pl-8 pr-3 text-sm text-white focus:border-indigo-500 focus:outline-none"
                      />
                    </div>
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
                        <span>{creatingVaultCred ? 'Close' : 'New Credential'}</span>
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
                  <div className="rounded-xl border border-indigo-500/35 bg-slate-900/90 p-3.5 space-y-3">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-indigo-300">
                        <KeyRound className="h-3.5 w-3.5" />
                        <span>Quick-Add Credential to Vault</span>
                      </div>
                      <div className="flex rounded-lg border border-slate-800 bg-slate-950 p-0.5 text-[11px]">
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
                        className="h-9 rounded-lg border border-slate-700 bg-slate-950 px-3 text-xs text-white focus:border-indigo-500 focus:outline-none"
                      />
                      {newVaultType === 'key' ? (
                        <input
                          type="password"
                          value={newVaultPassphrase}
                          onChange={(e) => setNewVaultPassphrase(e.target.value)}
                          placeholder="Key passphrase (optional)"
                          className="h-9 rounded-lg border border-slate-700 bg-slate-950 px-3 text-xs text-white focus:border-indigo-500 focus:outline-none"
                        />
                      ) : (
                        <div className="relative">
                          <Lock className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
                          <input
                            type="password"
                            value={newVaultPassword}
                            onChange={(e) => setNewVaultPassword(e.target.value)}
                            placeholder="SSH password"
                            className="h-9 w-full rounded-lg border border-slate-700 bg-slate-950 pl-8 pr-3 text-xs text-white focus:border-indigo-500 focus:outline-none"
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
                            className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800 px-2 py-0.5 text-[11px] text-slate-200 hover:bg-slate-700"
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
                          className="w-full rounded-lg border border-slate-700 bg-slate-950 p-2 font-mono text-xs text-slate-200 focus:border-indigo-500 focus:outline-none"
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
              </div>

              {error && (
                <div className="flex items-start gap-2 rounded-xl border border-rose-500/40 bg-rose-950/35 px-3.5 py-2.5 text-xs text-rose-200">
                  <AlertTriangle className="h-4 w-4 shrink-0 text-rose-400 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}
            </div>

            {/* Sticky Footer */}
            <div className="flex items-center justify-between gap-3 border-t border-slate-800 bg-slate-950/85 px-6 py-3.5 shrink-0">
              <span className="text-[11px] text-slate-400 hidden sm:inline">
                Nothing is saved until you confirm on the next step.
              </span>
              <div className="flex items-center gap-2 ml-auto">
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-lg border border-slate-700/80 bg-slate-800/70 px-4 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800 hover:text-white transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting || !configText.trim()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-indigo-500 disabled:opacity-45 transition-colors"
                >
                  <span>{submitting ? 'Parsing...' : 'Parse & Preview'}</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </form>
        ) : (
          <div className="flex flex-1 min-h-0 flex-col">
            <div className="flex-1 overflow-y-auto px-6 py-5 space-y-4">
              {/* Summary Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="rounded-xl border border-slate-800 bg-slate-950/70 px-3.5 py-2.5">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                    Selected Hosts
                  </div>
                  <div className="mt-0.5 font-mono text-base font-bold text-white">
                    {selectedCount}
                    <span className="text-xs font-normal text-slate-400"> / {drafts.length}</span>
                  </div>
                </div>
                <div className="rounded-xl border border-slate-800 bg-slate-950/70 px-3.5 py-2.5">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                    Folders
                  </div>
                  <div className="mt-0.5 font-mono text-base font-bold text-sky-300">
                    {uniqueFoldersCount}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-800 bg-slate-950/70 px-3.5 py-2.5">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                    Referenced Keys
                  </div>
                  <div className="mt-0.5 font-mono text-base font-bold text-indigo-300">
                    {identityFiles.length}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-800 bg-slate-950/70 px-3.5 py-2.5">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                    Warnings
                  </div>
                  <div
                    className={`mt-0.5 font-mono text-base font-bold ${
                      warnings.length > 0 ? 'text-amber-300' : 'text-emerald-400'
                    }`}
                  >
                    {warnings.length}
                  </div>
                </div>
              </div>

              {/* Warnings */}
              {warnings.length > 0 && (
                <div className="rounded-xl border border-amber-500/35 bg-amber-950/25 px-4 py-3 space-y-1.5 text-xs text-amber-200">
                  <div className="flex items-center gap-1.5 font-semibold text-amber-300">
                    <AlertTriangle className="h-3.5 w-3.5" />
                    <span>Parser Notes ({warnings.length})</span>
                  </div>
                  <ul className="list-disc pl-5 space-y-1 text-[11px] text-amber-200/90">
                    {warnings.map((w, idx) => (
                      <li key={idx}>{w}</li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Referenced Key Mapping Cards */}
              {identityFiles.length > 0 && (
                <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-300">
                      <KeyRound className="h-3.5 w-3.5 text-indigo-400" />
                      <span>Map Referenced Private Keys ({identityFiles.length})</span>
                    </div>
                    <span className="text-[11px] text-slate-500">
                      Bind to existing Vault entries or import PEM directly
                    </span>
                  </div>

                  <div className="space-y-2.5">
                    {identityFiles.map((path) => {
                      const m = keyMappings[path];
                      if (!m) return null;
                      const usedByCount = hostCountByKeyPath[path] || 0;
                      return (
                        <div
                          key={path}
                          className="rounded-xl border border-slate-800 bg-slate-900/90 p-3 space-y-2.5"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="font-mono text-xs text-cyan-300 truncate" title={path}>
                                {path}
                              </span>
                              {usedByCount > 0 && (
                                <span className="shrink-0 rounded-full bg-slate-800 px-2 py-0.5 text-[10px] text-slate-400">
                                  {usedByCount} host{usedByCount === 1 ? '' : 's'}
                                </span>
                              )}
                            </div>

                            <div className="flex items-center gap-1.5">
                              <div className="flex rounded-lg border border-slate-800 bg-slate-950 p-0.5 text-[11px]">
                                <button
                                  type="button"
                                  onClick={() => updateMapping(path, { mode: 'existing' })}
                                  className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                                    m.mode === 'existing'
                                      ? 'bg-indigo-600 text-white'
                                      : 'text-slate-400 hover:text-white'
                                  }`}
                                >
                                  Vault Credential
                                </button>
                                <button
                                  type="button"
                                  onClick={() => updateMapping(path, { mode: 'new' })}
                                  className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                                    m.mode === 'new'
                                      ? 'bg-indigo-600 text-white'
                                      : 'text-slate-400 hover:text-white'
                                  }`}
                                >
                                  Import Key
                                </button>
                              </div>
                              <button
                                type="button"
                                onClick={() => mappingKeyFileRefs.current[path]?.click()}
                                className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:bg-slate-700"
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
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                <input
                                  placeholder="Vault credential label"
                                  value={m.newName}
                                  onChange={(e) => updateMapping(path, { newName: e.target.value })}
                                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white focus:border-indigo-500 focus:outline-none"
                                />
                                <input
                                  type="password"
                                  placeholder="Passphrase (optional)"
                                  value={m.passphrase}
                                  onChange={(e) =>
                                    updateMapping(path, { passphrase: e.target.value })
                                  }
                                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white focus:border-indigo-500 focus:outline-none"
                                />
                              </div>
                              <textarea
                                rows={3}
                                placeholder="-----BEGIN OPENSSH PRIVATE KEY-----"
                                value={m.privateKey}
                                onChange={(e) =>
                                  updateMapping(path, { privateKey: e.target.value })
                                }
                                className="w-full rounded-lg border border-slate-700 bg-slate-950 p-2 font-mono text-xs text-slate-200 focus:border-indigo-500 focus:outline-none"
                              />
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Search & Selection Bar */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="relative flex-1 min-w-[200px]">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
                  <input
                    value={previewSearch}
                    onChange={(e) => setPreviewSearch(e.target.value)}
                    placeholder="Filter parsed hosts by name, IP, folder, or user..."
                    className="h-9 w-full rounded-lg border border-slate-800 bg-slate-950 pl-8 pr-3 text-xs text-slate-200 placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
                  />
                </div>
                <button
                  type="button"
                  onClick={toggleSelectAllFiltered}
                  className="rounded-lg border border-slate-700/80 bg-slate-800/80 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 transition-colors"
                >
                  {allFilteredSelected ? 'Deselect All' : 'Select All'}
                  {previewSearch.trim() ? ` (${filteredDrafts.length})` : ''}
                </button>
              </div>

              {/* Parsed Sessions Table */}
              <div className="rounded-xl border border-slate-800 overflow-hidden bg-slate-950/50">
                <div className="max-h-72 overflow-y-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="sticky top-0 z-10 bg-slate-950 text-[11px] uppercase tracking-wider text-slate-400 border-b border-slate-800">
                      <tr>
                        <th className="p-2.5 w-9 text-center">
                          <input
                            type="checkbox"
                            checked={allFilteredSelected}
                            onChange={toggleSelectAllFiltered}
                            className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-900 text-indigo-500 cursor-pointer"
                          />
                        </th>
                        <th className="p-2.5">Host</th>
                        <th className="p-2.5">Folder</th>
                        <th className="p-2.5">Endpoint</th>
                        <th className="p-2.5">Jump Chain</th>
                        <th className="p-2.5">Key</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/70">
                      {filteredDrafts.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="py-8 text-center text-xs text-slate-500">
                            No hosts match &quot;{previewSearch}&quot;
                          </td>
                        </tr>
                      ) : (
                        filteredDrafts.map((d) => {
                          const checked = Boolean(selectedIds[d.id]);
                          const jumpNames = (d.jump_host_ids || []).map(
                            (jid) => drafts.find((x) => x.id === jid)?.name || jid
                          );
                          const proto = (d.protocol || 'ssh').toUpperCase();
                          return (
                            <tr
                              key={d.id}
                              onClick={() => toggleSelect(d.id)}
                              className={`cursor-pointer transition-colors ${
                                checked
                                  ? 'bg-indigo-500/5 hover:bg-indigo-500/10'
                                  : 'opacity-55 hover:bg-slate-800/40'
                              }`}
                            >
                              <td
                                className="p-2.5 text-center"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => toggleSelect(d.id)}
                                  className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-900 text-indigo-500 cursor-pointer"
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
                                  <span className="truncate max-w-[180px]" title={d.name}>
                                    {d.name}
                                  </span>
                                </div>
                              </td>
                              <td className="p-2.5">
                                <span className="inline-flex items-center gap-1 rounded-md border border-slate-800 bg-slate-900 px-2 py-0.5 text-[11px] text-slate-300">
                                  <Folder className="h-3 w-3 text-slate-500" />
                                  <span className="truncate max-w-[120px]">
                                    {d.folder_id || defaultFolder}
                                  </span>
                                </span>
                              </td>
                              <td className="p-2.5 font-mono text-[11px] text-slate-300">
                                {d.username ? `${d.username}@` : ''}
                                {d.host}:{d.port}
                              </td>
                              <td className="p-2.5 text-indigo-300">
                                {jumpNames.length > 0 ? jumpNames.join(' → ') : (
                                  <span className="text-slate-500">Direct</span>
                                )}
                              </td>
                              <td
                                className="p-2.5 font-mono text-[11px] text-slate-400 truncate max-w-[140px]"
                                title={d.identity_file || 'Default credential'}
                              >
                                {d.identity_file
                                  ? d.identity_file.split(/[/\\]/).pop()
                                  : 'Default'}
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              {error && (
                <div className="flex items-start gap-2 rounded-xl border border-rose-500/40 bg-rose-950/35 px-3.5 py-2.5 text-xs text-rose-200">
                  <AlertTriangle className="h-4 w-4 shrink-0 text-rose-400 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}
            </div>

            {/* Sticky Footer */}
            <div className="flex items-center justify-between gap-3 border-t border-slate-800 bg-slate-950/85 px-6 py-3.5 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setStep('input');
                  setError('');
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700/80 bg-slate-800/70 px-3 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800 hover:text-white transition-colors"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>Back to Source</span>
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-lg border border-slate-700/80 bg-slate-800/70 px-4 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800 hover:text-white transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={submitting || selectedCount === 0}
                  onClick={handleCommit}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-indigo-500 disabled:opacity-45 transition-colors"
                >
                  <Check className="h-3.5 w-3.5" />
                  <span>
                    {submitting
                      ? 'Importing...'
                      : `Import ${selectedCount} Session${selectedCount === 1 ? '' : 's'}`}
                  </span>
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
