import { useMemo, useState } from 'react';
import { useEscapeKey } from '../hooks/usePanelDismiss';
import {
  ArrowDown,
  ArrowUp,
  FolderPlus,
  HardDrive,
  KeyRound,
  List,
  Lock,
  Monitor,
  Plus,
  Route,
  Send,
  Tag,
  Terminal,
  X,
} from 'lucide-react';
import { api } from '../api';
import {
  parseSessionTags,
  serializeSessionTag,
  TAG_COLOR_PALETTE,
  type TagColorId,
} from '../envTheme';
import { SearchableSelect } from './SearchableSelect';
import type { CredentialMeta, Session } from '../types';

interface SessionModalProps {
  initial: Session | null;
  allSessions: Session[];
  credentials: CredentialMeta[];
  onCredentialsChanged?: () => void;
  onSaved: () => void;
  onClose: () => void;
}

const FIELD_CLASS =
  'h-10 w-full rounded-lg border border-slate-700/90 bg-slate-950 px-3 text-sm text-white placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none transition-colors';

function expandEffectiveHops(
  jumpIds: string[],
  allSessions: Session[],
  excludeSessionId?: string
): Array<{ id: string; label: string; inherited: boolean }> {
  const sessMap = new Map(allSessions.map((s) => [s.id, s]));
  const visited = new Set<string>();
  if (excludeSessionId) visited.add(excludeSessionId);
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

export function SessionModal({
  initial,
  allSessions,
  credentials,
  onCredentialsChanged,
  onSaved,
  onClose,
}: SessionModalProps) {
  useEscapeKey(onClose);

  const existingFolders = useMemo(() => {
    const set = new Set<string>();
    for (const s of allSessions) {
      const f = (s.folder_id || '').trim();
      if (f && f !== 'General' && f !== '~/.ssh/config') {
        set.add(f);
      }
    }
    const initFolder = (initial?.folder_id || '').trim();
    if (initFolder && initFolder !== 'General' && initFolder !== '~/.ssh/config') {
      set.add(initFolder);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [allSessions, initial]);

  const normalizedInitialFolder =
    !initial?.folder_id || initial.folder_id.trim() === 'General'
      ? ''
      : initial.folder_id.trim();

  const [protocol, setProtocol] = useState<'ssh' | 'vnc' | 'rdp'>(initial?.protocol ?? 'ssh');
  const [domain, setDomain] = useState(initial?.domain ?? '');
  const [ignoreCert, setIgnoreCert] = useState<boolean>(initial?.ignore_cert ?? true);
  const [name, setName] = useState(initial?.name ?? '');
  const [agentForward, setAgentForward] = useState<boolean>(!!initial?.agent_forward);
  const [folderId, setFolderId] = useState(normalizedInitialFolder);
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [host, setHost] = useState(initial?.host ?? '');
  const [port, setPort] = useState(String(initial?.port ?? 22));
  const [username, setUsername] = useState(initial?.username ?? 'root');
  const [diskMount, setDiskMount] = useState(initial?.disk_mount ?? '/');

  const [authMode, setAuthMode] = useState<'vault' | 'direct'>(
    initial?.credential_id || credentials.length > 0 ? 'vault' : 'direct'
  );
  const [credentialId, setCredentialId] = useState(
    initial?.credential_id ?? credentials[0]?.id ?? ''
  );
  const [directSecretType, setDirectSecretType] = useState<'password' | 'key'>('password');
  const [directPassword, setDirectPassword] = useState('');
  const [directPrivateKey, setDirectPrivateKey] = useState('');
  const [directPassphrase, setDirectPassphrase] = useState('');
  const [directLabel, setDirectLabel] = useState('');
  const [saveToVault, setSaveToVault] = useState(true);

  const keyCredentials = useMemo(
    () => credentials.filter((c) => c.type === 'key'),
    [credentials]
  );
  const [showCopyId, setShowCopyId] = useState(false);
  const [copyIdKeyId, setCopyIdKeyId] = useState<string>(() => {
    const curIsKey = credentials.find((c) => c.id === initial?.credential_id && c.type === 'key');
    return curIsKey?.id ?? credentials.find((c) => c.type === 'key')?.id ?? '';
  });
  const [switchCredOnCopy, setSwitchCredOnCopy] = useState(true);
  const [copyIdBusy, setCopyIdBusy] = useState(false);
  const [copyIdResult, setCopyIdResult] = useState<{ ok: boolean; text: string } | null>(null);

  const [customTags, setCustomTags] = useState<Array<{ label: string; color: TagColorId }>>(() =>
    parseSessionTags(initial?.tags).map((t) => ({ label: t.label, color: t.color }))
  );
  const [tagDraft, setTagDraft] = useState('');
  const [tagColor, setTagColor] = useState<TagColorId>('indigo');

  const [jumpHostIds, setJumpHostIds] = useState<string[]>(initial?.jump_host_ids ?? []);
  const [selectedJump, setSelectedJump] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const folderOptions = useMemo(
    () => [
      { value: '', label: 'No Folder (Root)', sublabel: 'Top-level session list' },
      ...existingFolders.map((f) => ({
        value: f,
        label: f,
      })),
    ],
    [existingFolders]
  );

  const vaultCredentialOptions = useMemo(
    () => [
      ...(protocol === 'vnc'
        ? [{ value: '', label: 'No VNC password', sublabel: 'Unauthenticated VNC' }]
        : []),
      ...credentials.map((c) => ({
        value: c.id,
        label: c.name,
        sublabel: c.type === 'key' ? 'SSH Private / Public Key' : 'Password',
        keywords: `${c.name} ${c.type} ${c.fingerprint || ''}`,
      })),
    ],
    [credentials, protocol]
  );

  const keyCredentialOptions = useMemo(
    () =>
      keyCredentials.map((k) => ({
        value: k.id,
        label: k.name,
        sublabel: k.fingerprint || 'SSH Key',
      })),
    [keyCredentials]
  );

  const availableJumpTargets = useMemo(
    () =>
      allSessions.filter(
        (s) =>
          (s.protocol ?? 'ssh') === 'ssh' &&
          s.id !== initial?.id &&
          !jumpHostIds.includes(s.id)
      ),
    [allSessions, initial?.id, jumpHostIds]
  );

  const jumpTargetOptions = useMemo(
    () =>
      availableJumpTargets.map((s) => ({
        value: s.id,
        label: s.name,
        sublabel: `${s.username}@${s.host}`,
        keywords: `${s.name} ${s.host} ${s.username} ${s.folder_id || ''}`,
      })),
    [availableJumpTargets]
  );

  const effectiveChain = useMemo(
    () => expandEffectiveHops(jumpHostIds, allSessions, initial?.id),
    [jumpHostIds, allSessions, initial?.id]
  );

  const handleAddTag = () => {
    const clean = tagDraft.trim();
    if (!clean) return;
    setCustomTags((prev) => {
      const existsIdx = prev.findIndex(
        (item) => item.label.toLowerCase() === clean.toLowerCase()
      );
      if (existsIdx !== -1) {
        const next = [...prev];
        next[existsIdx] = { label: clean, color: tagColor };
        return next;
      }
      return [...prev, { label: clean, color: tagColor }];
    });
    setTagDraft('');
  };

  const handleRemoveTag = (labelToRemove: string) => {
    setCustomTags((prev) => prev.filter((t) => t.label !== labelToRemove));
  };

  const handleDeployPublicKey = async () => {
    if (!initial?.id) return;
    const targetKeyId = copyIdKeyId || keyCredentials[0]?.id || '';
    if (!targetKeyId) {
      setCopyIdResult({ ok: false, text: 'Select an SSH key from Vault first.' });
      return;
    }
    setCopyIdBusy(true);
    setCopyIdResult(null);
    try {
      const res = await api.deployPublicKey(initial.id, {
        credential_id: targetKeyId,
        switch_credential: switchCredOnCopy,
      });
      const keyObj = credentials.find((c) => c.id === targetKeyId);
      if (switchCredOnCopy) {
        setCredentialId(targetKeyId);
      }
      onSaved();
      const baseMsg = res.already_present
        ? `Key "${keyObj?.name || targetKeyId}" is already in ~/.ssh/authorized_keys.`
        : `Deployed "${keyObj?.name || targetKeyId}" to ~/.ssh/authorized_keys (0600).`;
      setCopyIdResult({
        ok: true,
        text: res.switched_credential
          ? `${baseMsg} Session login switched to this key.`
          : baseMsg,
      });
    } catch (err) {
      setCopyIdResult({ ok: false, text: (err as Error).message });
    } finally {
      setCopyIdBusy(false);
    }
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

  const handleProtocolChange = (nextProto: 'ssh' | 'vnc' | 'rdp') => {
    setProtocol(nextProto);
    if (port === '22' || port === '5900' || port === '3389') {
      setPort(nextProto === 'vnc' ? '5900' : nextProto === 'rdp' ? '3389' : '22');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSaving(true);
    try {
      let resolvedCredId = credentialId;

      if (authMode === 'direct') {
        const hasSecret =
          directSecretType === 'password' ? Boolean(directPassword) : Boolean(directPrivateKey.trim());
        if (!hasSecret && protocol !== 'vnc') {
          setError(
            directSecretType === 'password'
              ? 'Enter a password or switch to Select from Vault'
              : 'Paste an SSH private key or switch to Select from Vault'
          );
          setSaving(false);
          return;
        }
        if (hasSecret) {
          const autoLabel =
            directLabel.trim() ||
            (saveToVault
              ? `${name.trim() || host.trim()} (${username.trim() || 'root'})`
              : `[Inline] ${name.trim() || host.trim()}`);
          const created = await api.saveCredential({
            id: '',
            name: autoLabel,
            type: directSecretType,
            password: directSecretType === 'password' ? directPassword : undefined,
            private_key: directSecretType === 'key' ? directPrivateKey : undefined,
            passphrase:
              directSecretType === 'key' && directPassphrase ? directPassphrase : undefined,
          });
          resolvedCredId = created.id;
          onCredentialsChanged?.();
        } else {
          resolvedCredId = '';
        }
      } else if (!resolvedCredId && protocol !== 'vnc') {
        setError('Select a credential from Vault or enter a Password / Private Key');
        setSaving(false);
        return;
      }

      const pendingTag = tagDraft.trim();
      const finalTagList = pendingTag
        ? [
            ...customTags.filter(
              (t) => t.label.toLowerCase() !== pendingTag.toLowerCase()
            ),
            { label: pendingTag, color: tagColor },
          ]
        : customTags;

      const defaultPort = protocol === 'vnc' ? 5900 : protocol === 'rdp' ? 3389 : 22;
      await api.saveSession({
        id: initial?.id ?? '',
        protocol,
        name: name.trim(),
        folder_id: folderId.trim(),
        environment: '',
        tags: finalTagList.map((t) => serializeSessionTag(t.label, t.color)),
        agent_forward: protocol === 'ssh' ? agentForward : false,
        host: host.trim(),
        port: Number(port) || defaultPort,
        username:
          protocol === 'vnc'
            ? username.trim()
            : username.trim() || (protocol === 'rdp' ? 'Administrator' : 'root'),
        domain: protocol === 'rdp' ? domain.trim() : '',
        ignore_cert: protocol === 'rdp' ? ignoreCert : false,
        disk_mount: protocol === 'ssh' ? (diskMount.trim() || '/') : '',
        credential_id: resolvedCredId,
        jump_host_ids: jumpHostIds,
        favorite: initial?.favorite ?? false,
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
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4"
      data-modal-backdrop="true"
      onMouseDown={onClose}
    >
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-4xl rounded-xl border border-slate-800 bg-slate-900 shadow-2xl overflow-visible flex flex-col"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-slate-800 px-6 py-3.5">
          <div className="flex items-center gap-3">
            <h2 className="text-base font-semibold text-white">
              {initial ? `Edit ${protocol.toUpperCase()} Session` : `New ${protocol.toUpperCase()} Session`}
            </h2>
            <div className="flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-950 p-0.5">
              <button
                type="button"
                onClick={() => handleProtocolChange('ssh')}
                className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold transition-colors ${
                  protocol === 'ssh'
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <Terminal className="h-3.5 w-3.5" />
                <span>SSH</span>
              </button>
              <button
                type="button"
                onClick={() => handleProtocolChange('vnc')}
                className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold transition-colors ${
                  protocol === 'vnc'
                    ? 'bg-cyan-600 text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <Monitor className="h-3.5 w-3.5" />
                <span>VNC</span>
              </button>
              <button
                type="button"
                onClick={() => handleProtocolChange('rdp')}
                className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold transition-colors ${
                  protocol === 'rdp'
                    ? 'bg-sky-600 text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <Monitor className="h-3.5 w-3.5" />
                <span>RDP</span>
              </button>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 p-6">
          {/* LEFT COLUMN */}
          <div className="lg:col-span-6 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Session Name
                </label>
                <input
                  required
                  placeholder="k8s-master-01"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className={FIELD_CLASS}
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Folder / Group
                </label>
                {creatingFolder ? (
                  <div className="flex gap-1.5">
                    <input
                      autoFocus
                      placeholder="Production / K8s"
                      value={folderId}
                      onChange={(e) => setFolderId(e.target.value)}
                      className={`${FIELD_CLASS} min-w-0 flex-1 border-indigo-500`}
                    />
                    <button
                      type="button"
                      onClick={() => {
                        setCreatingFolder(false);
                        if (!existingFolders.includes(folderId.trim())) {
                          setFolderId('');
                        }
                      }}
                      className="h-10 w-10 shrink-0 flex items-center justify-center rounded-lg border border-slate-700/90 bg-slate-950 text-slate-300 hover:border-indigo-500 hover:text-white"
                      title="Choose from existing folders"
                    >
                      <List className="h-4 w-4" />
                    </button>
                  </div>
                ) : (
                  <div className="flex gap-1.5">
                    <SearchableSelect
                      value={folderId}
                      onChange={setFolderId}
                      options={folderOptions}
                      placeholder="No Folder (Root)"
                      searchPlaceholder="Search folders..."
                      className="min-w-0 flex-1"
                      createActionLabel="Create new folder..."
                      onCreateAction={() => {
                        setFolderId('');
                        setCreatingFolder(true);
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => {
                        setFolderId('');
                        setCreatingFolder(true);
                      }}
                      className="h-10 w-10 shrink-0 flex items-center justify-center rounded-lg border border-slate-700/90 bg-slate-950 text-slate-300 hover:border-indigo-500 hover:text-white"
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
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Host / IP
                </label>
                <input
                  required
                  placeholder="10.24.0.15"
                  value={host}
                  onChange={(e) => setHost(e.target.value)}
                  className={`${FIELD_CLASS} font-mono`}
                />
              </div>
              <div className="col-span-2">
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Port
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  required
                  value={port}
                  onChange={(e) => setPort(e.target.value.replace(/\D/g, ''))}
                  className={`${FIELD_CLASS} px-2.5 font-mono text-center`}
                />
              </div>
              <div className="col-span-4">
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  {protocol === 'vnc' ? 'User (Opt)' : 'Username'}
                </label>
                <input
                  required={protocol !== 'vnc'}
                  placeholder={protocol === 'rdp' ? 'Administrator' : protocol === 'vnc' ? '(none)' : 'root'}
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  className={`${FIELD_CLASS} font-mono`}
                />
              </div>
            </div>

            {protocol === 'ssh' && (
              <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <label className="flex items-center gap-1.5 text-xs font-medium text-slate-300">
                    <Route className="h-3.5 w-3.5 text-indigo-400" />
                    Jump Servers (Multi-Hop Chain)
                  </label>
                  {effectiveChain.length > 0 && (
                    <span className="rounded bg-indigo-500/20 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-indigo-300">
                      {effectiveChain.length} {effectiveChain.length === 1 ? 'hop' : 'hops'}
                    </span>
                  )}
                </div>

                {jumpHostIds.length > 0 && (
                  <ol className="space-y-1 max-h-24 overflow-y-auto">
                    {jumpHostIds.map((jid, idx) => {
                      const target = allSessions.find((s) => s.id === jid);
                      return (
                        <li
                          key={jid}
                          className="flex items-center justify-between gap-2 rounded-md border border-slate-800 bg-slate-900 px-2.5 py-1 text-xs"
                        >
                          <div className="min-w-0 flex-1 font-mono text-slate-200 truncate">
                            <span className="text-indigo-400 mr-1.5">#{idx + 1}</span>
                            {target ? `${target.name} (${target.username}@${target.host})` : jid}
                          </div>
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
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </li>
                      );
                    })}
                  </ol>
                )}

                <div className="flex gap-2">
                  <SearchableSelect
                    value={selectedJump}
                    onChange={setSelectedJump}
                    options={jumpTargetOptions}
                    placeholder="Select bastion / jump host..."
                    searchPlaceholder="Search SSH servers..."
                    emptyText="No matching jump servers"
                    className="min-w-0 flex-1"
                  />
                  <button
                    type="button"
                    onClick={handleAddHop}
                    disabled={!selectedJump}
                    className="h-10 flex shrink-0 items-center gap-1 rounded-lg border border-slate-700/90 bg-slate-800 px-3 text-xs font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-40"
                  >
                    <Plus className="h-3.5 w-3.5" /> Add
                  </button>
                </div>
              </div>
            )}

            {protocol === 'ssh' && (
              <div className="grid grid-cols-12 gap-3 items-end">
                <div className="col-span-5">
                  <label className="flex items-center gap-1 text-xs font-medium text-slate-300 mb-1.5">
                    <HardDrive className="h-3.5 w-3.5 text-sky-400" />
                    <span>Disk Mount</span>
                  </label>
                  <input
                    placeholder="/"
                    value={diskMount}
                    onChange={(e) => setDiskMount(e.target.value)}
                    className={`${FIELD_CLASS} font-mono`}
                  />
                </div>
                <div className="col-span-7">
                  <label className="flex h-10 items-center justify-between gap-2 rounded-lg border border-slate-700/90 bg-slate-950 px-3 cursor-pointer">
                    <span className="text-xs font-medium text-slate-200">
                      SSH Agent Forwarding <span className="font-mono text-cyan-300">(-A)</span>
                    </span>
                    <input
                      type="checkbox"
                      checked={agentForward}
                      onChange={(e) => setAgentForward(e.target.checked)}
                      className="h-4 w-4 rounded border-slate-700 bg-slate-900 text-indigo-600"
                    />
                  </label>
                </div>
              </div>
            )}

            {protocol === 'rdp' && (
              <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3 space-y-2.5">
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    Active Directory / Windows Domain (Optional)
                  </label>
                  <input
                    placeholder="CORP or WORKGROUP"
                    value={domain}
                    onChange={(e) => setDomain(e.target.value)}
                    className={`${FIELD_CLASS} font-mono`}
                  />
                </div>
                <label className="flex items-center justify-between gap-3 cursor-pointer pt-1">
                  <span className="text-xs font-medium text-slate-200">
                    Ignore self-signed TLS certificate
                  </span>
                  <input
                    type="checkbox"
                    checked={ignoreCert}
                    onChange={(e) => setIgnoreCert(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-700 bg-slate-900 text-sky-600"
                  />
                </label>
              </div>
            )}
          </div>

          {/* RIGHT COLUMN */}
          <div className="lg:col-span-6 space-y-4">
            <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3.5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <label className="flex items-center gap-1.5 text-xs font-medium text-slate-200">
                  <Lock className="h-3.5 w-3.5 text-emerald-400" />
                  <span>Authentication</span>
                </label>

                <div className="flex rounded-lg border border-slate-800 bg-slate-950 p-0.5">
                  <button
                    type="button"
                    onClick={() => setAuthMode('vault')}
                    className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors ${
                      authMode === 'vault'
                        ? 'bg-indigo-600 text-white'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    Select from Vault
                  </button>
                  <button
                    type="button"
                    onClick={() => setAuthMode('direct')}
                    className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors ${
                      authMode === 'direct'
                        ? 'bg-emerald-600 text-white'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    Password / Key
                  </button>
                </div>
              </div>

              {authMode === 'vault' ? (
                <div className="space-y-2.5">
                  <SearchableSelect
                    value={credentialId}
                    onChange={setCredentialId}
                    options={vaultCredentialOptions}
                    placeholder={
                      protocol === 'vnc'
                        ? 'No VNC password (or choose from Vault)...'
                        : 'Choose saved key or password from Vault...'
                    }
                    searchPlaceholder="Search Vault keys & passwords..."
                    emptyText="No matching Vault credentials"
                  />

                  {protocol === 'ssh' && initial?.id && keyCredentials.length > 0 && (
                    <div>
                      {!showCopyId ? (
                        <button
                          type="button"
                          onClick={() => {
                            setCopyIdResult(null);
                            if (!copyIdKeyId && keyCredentials[0]) {
                              setCopyIdKeyId(keyCredentials[0].id);
                            }
                            setShowCopyId(true);
                          }}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-sky-500/35 bg-sky-500/10 px-2.5 py-1.5 text-[11px] font-medium text-sky-300 hover:bg-sky-500/20"
                        >
                          <Send className="h-3 w-3" />
                          <span>Deploy Public Key to Server (ssh-copy-id)</span>
                        </button>
                      ) : (
                        <div className="rounded-lg border border-sky-500/30 bg-slate-900 p-2.5 space-y-2">
                          <div className="flex items-center justify-between">
                            <span className="text-[11px] font-semibold text-sky-300">
                              Push Public Key (~/.ssh/authorized_keys)
                            </span>
                            <button
                              type="button"
                              onClick={() => setShowCopyId(false)}
                              className="text-slate-400 hover:text-white"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                          <SearchableSelect
                            size="sm"
                            value={copyIdKeyId || keyCredentials[0]?.id || ''}
                            onChange={setCopyIdKeyId}
                            options={keyCredentialOptions}
                            placeholder="Select SSH key..."
                            searchPlaceholder="Search SSH keys..."
                          />
                          <div className="flex items-center justify-between gap-2">
                            <label className="flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={switchCredOnCopy}
                                onChange={(e) => setSwitchCredOnCopy(e.target.checked)}
                                className="rounded border-slate-700 bg-slate-950 text-sky-500"
                              />
                              <span>Switch login to this key</span>
                            </label>
                            <button
                              type="button"
                              disabled={copyIdBusy}
                              onClick={() => void handleDeployPublicKey()}
                              className="rounded-lg bg-sky-600 px-3 py-1 text-xs font-medium text-white hover:bg-sky-500 disabled:opacity-50"
                            >
                              {copyIdBusy ? 'Deploying...' : 'Deploy'}
                            </button>
                          </div>
                          {copyIdResult && (
                            <p className={`text-[11px] ${copyIdResult.ok ? 'text-emerald-300' : 'text-rose-400'}`}>
                              {copyIdResult.text}
                            </p>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ) : (
                <div className="space-y-2.5">
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setDirectSecretType('password')}
                      className={`h-9 rounded-lg border text-xs font-medium transition-colors ${
                        directSecretType === 'password'
                          ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-200'
                          : 'border-slate-800 bg-slate-950 text-slate-400 hover:text-white'
                      }`}
                    >
                      Password
                    </button>
                    <button
                      type="button"
                      onClick={() => setDirectSecretType('key')}
                      className={`h-9 rounded-lg border text-xs font-medium transition-colors ${
                        directSecretType === 'key'
                          ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-200'
                          : 'border-slate-800 bg-slate-950 text-slate-400 hover:text-white'
                      }`}
                    >
                      SSH Private Key
                    </button>
                  </div>

                  {directSecretType === 'password' ? (
                    <input
                      type="password"
                      placeholder="Enter server password..."
                      value={directPassword}
                      onChange={(e) => setDirectPassword(e.target.value)}
                      className={FIELD_CLASS}
                    />
                  ) : (
                    <div className="space-y-2">
                      <textarea
                        rows={3}
                        placeholder="-----BEGIN OPENSSH PRIVATE KEY-----"
                        value={directPrivateKey}
                        onChange={(e) => setDirectPrivateKey(e.target.value)}
                        className="w-full rounded-lg border border-slate-700/90 bg-slate-950 p-2.5 font-mono text-xs text-slate-200 placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
                      />
                      <input
                        type="password"
                        placeholder="Key passphrase (optional)"
                        value={directPassphrase}
                        onChange={(e) => setDirectPassphrase(e.target.value)}
                        className={FIELD_CLASS}
                      />
                    </div>
                  )}

                  <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer select-none pt-0.5">
                    <input
                      type="checkbox"
                      checked={saveToVault}
                      onChange={(e) => setSaveToVault(e.target.checked)}
                      className="h-4 w-4 rounded border-slate-700 bg-slate-950 text-emerald-500"
                    />
                    <KeyRound className="h-3.5 w-3.5 text-emerald-400" />
                    <span>Save in Vault for reuse</span>
                  </label>

                  {saveToVault && (
                    <input
                      type="text"
                      placeholder={
                        host.trim()
                          ? `Vault label (default: ${name.trim() || host.trim()})`
                          : 'Vault credential name (optional)'
                      }
                      value={directLabel}
                      onChange={(e) => setDirectLabel(e.target.value)}
                      className={FIELD_CLASS}
                    />
                  )}
                </div>
              )}
            </div>

            <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3.5 space-y-2.5">
              <div className="flex items-center justify-between">
                <label className="flex items-center gap-1.5 text-xs font-medium text-slate-300">
                  <Tag className="h-3.5 w-3.5 text-indigo-400" />
                  Custom Tags (Optional)
                </label>
                <div className="flex items-center gap-1" title="Select tag color">
                  {TAG_COLOR_PALETTE.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => setTagColor(c.id)}
                      title={c.label}
                      className={`h-3.5 w-3.5 rounded-full transition-transform ${c.swatchClass} ${
                        tagColor === c.id
                          ? 'scale-110 ring-2 ring-white ring-offset-1 ring-offset-slate-950'
                          : 'opacity-70 hover:opacity-100'
                      }`}
                    />
                  ))}
                </div>
              </div>

              {customTags.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {customTags.map((t) => {
                    const colorOpt =
                      TAG_COLOR_PALETTE.find((c) => c.id === t.color) ?? TAG_COLOR_PALETTE[0];
                    return (
                      <span
                        key={t.label}
                        className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium ${colorOpt.badgeClass}`}
                      >
                        <span>{t.label}</span>
                        <button
                          type="button"
                          onClick={() => handleRemoveTag(t.label)}
                          className="opacity-75 hover:opacity-100"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </span>
                    );
                  })}
                </div>
              )}

              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={tagDraft}
                  onChange={(e) => setTagDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddTag();
                    }
                  }}
                  placeholder="Type tag name (e.g. prod, k8s, db)..."
                  className={`${FIELD_CLASS} min-w-0 flex-1`}
                />
                <button
                  type="button"
                  onClick={handleAddTag}
                  disabled={!tagDraft.trim()}
                  className="h-10 inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-700/90 bg-slate-800 px-3 text-xs font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-40"
                >
                  <Plus className="h-3.5 w-3.5" /> Add
                </button>
              </div>
            </div>
          </div>
        </div>

        {error && (
          <div className="px-6 pb-2">
            <p className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
              {error}
            </p>
          </div>
        )}

        <div className="flex items-center justify-end gap-2 border-t border-slate-800 bg-slate-950/50 px-6 py-3">
          <button
            type="button"
            onClick={onClose}
            className="h-9 rounded-lg px-4 text-sm text-slate-400 hover:text-white"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="h-9 rounded-lg bg-indigo-600 px-5 text-sm font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
          >
            {saving ? 'Saving...' : 'Save Session'}
          </button>
        </div>
      </form>
    </div>
  );
}
