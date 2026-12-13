import { useMemo, useState } from 'react';
import { useEscapeKey } from '../hooks/usePanelDismiss';
import {
  ArrowDown,
  ArrowUp,
  FolderPlus,
  KeyRound,
  List,
  Monitor,
  Terminal,
  Plus,
  Route,
  Send,
  Tag,
  X,
} from 'lucide-react';
import { api } from '../api';
import {
  parseSessionTags,
  serializeSessionTag,
  TAG_COLOR_PALETTE,
  type TagColorId,
} from '../envTheme';
import type { CredentialMeta, Session } from '../types';

interface SessionModalProps {
  initial: Session | null;
  allSessions: Session[];
  credentials: CredentialMeta[];
  onCredentialsChanged?: () => void;
  onSaved: () => void;
  onClose: () => void;
}

const NEW_FOLDER_SENTINEL = '__NEW_FOLDER__';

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

  const [protocol, setProtocol] = useState<'ssh' | 'vnc' | 'rdp'>(initial?.protocol ?? 'ssh');
  const [domain, setDomain] = useState(initial?.domain ?? '');
  const [ignoreCert, setIgnoreCert] = useState<boolean>(initial?.ignore_cert ?? true);
  const [name, setName] = useState(initial?.name ?? '');
  const [agentForward, setAgentForward] = useState<boolean>(!!initial?.agent_forward);
  const [folderId, setFolderId] = useState(normalizedInitialFolder);
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [host, setHost] = useState(initial?.host ?? '');
  const [port, setPort] = useState(initial?.port ?? 22);
  const [username, setUsername] = useState(initial?.username ?? 'root');

  // Credentials + inline "Add to Vault" state
  const [localAddedCreds, setLocalAddedCreds] = useState<CredentialMeta[]>([]);
  const availableCredentials = useMemo(() => {
    const seen = new Set<string>();
    const out: CredentialMeta[] = [];
    for (const c of [...credentials, ...localAddedCreds]) {
      if (!seen.has(c.id)) {
        seen.add(c.id);
        out.push(c);
      }
    }
    return out;
  }, [credentials, localAddedCreds]);

  const [credentialId, setCredentialId] = useState(
    initial?.credential_id ?? credentials[0]?.id ?? ''
  );
  const [showAddVault, setShowAddVault] = useState(credentials.length === 0);
  const [vaultCredName, setVaultCredName] = useState('');
  const [vaultCredType, setVaultCredType] = useState<'key' | 'password'>('key');
  const [vaultPassword, setVaultPassword] = useState('');
  const [vaultPrivateKey, setVaultPrivateKey] = useState('');
  const [vaultPassphrase, setVaultPassphrase] = useState('');
  const [vaultSaving, setVaultSaving] = useState(false);
  const [vaultError, setVaultError] = useState('');
  const keyCredentials = useMemo(
    () => availableCredentials.filter((c) => c.type === 'key'),
    [availableCredentials]
  );
  const [showCopyId, setShowCopyId] = useState(false);
  const [copyIdKeyId, setCopyIdKeyId] = useState<string>(() => {
    const curIsKey = credentials.find((c) => c.id === initial?.credential_id && c.type === 'key');
    return curIsKey?.id ?? credentials.find((c) => c.type === 'key')?.id ?? '';
  });
  const [switchCredOnCopy, setSwitchCredOnCopy] = useState(true);
  const [copyIdBusy, setCopyIdBusy] = useState(false);
  const [copyIdResult, setCopyIdResult] = useState<{ ok: boolean; text: string } | null>(null);

  // Custom user-defined colored tags
  const [customTags, setCustomTags] = useState<Array<{ label: string; color: TagColorId }>>(() =>
    parseSessionTags(initial?.tags).map((t) => ({ label: t.label, color: t.color }))
  );
  const [tagDraft, setTagDraft] = useState('');
  const [tagColor, setTagColor] = useState<TagColorId>('indigo');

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
      const keyObj = availableCredentials.find((c) => c.id === targetKeyId);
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

  const handleQuickSaveVaultCredential = async () => {
    setVaultError('');
    const effectiveLabel =
      vaultCredName.trim() ||
      (host.trim() ? `${username.trim() || 'root'}@${host.trim()}` : '');
    if (!effectiveLabel) {
      setVaultError('Enter a credential label first');
      return;
    }
    if (vaultCredType === 'key' && !vaultPrivateKey.trim()) {
      setVaultError('Paste your SSH private key');
      return;
    }
    if (vaultCredType === 'password' && !vaultPassword) {
      setVaultError('Enter the SSH password');
      return;
    }

    setVaultSaving(true);
    try {
      const created = await api.saveCredential({
        id: '',
        name: effectiveLabel,
        type: vaultCredType,
        password: vaultCredType === 'password' ? vaultPassword : undefined,
        private_key: vaultCredType === 'key' ? vaultPrivateKey : undefined,
        passphrase:
          vaultCredType === 'key' && vaultPassphrase ? vaultPassphrase : undefined,
      });
      setLocalAddedCreds((prev) => [...prev, created]);
      setCredentialId(created.id);
      setVaultCredName('');
      setVaultPassword('');
      setVaultPrivateKey('');
      setVaultPassphrase('');
      setShowAddVault(false);
      onCredentialsChanged?.();
    } catch (err) {
      setVaultError((err as Error).message);
    } finally {
      setVaultSaving(false);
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
    if (port === 22 || port === 5900 || port === 3389) {
      setPort(nextProto === 'vnc' ? 5900 : nextProto === 'rdp' ? 3389 : 22);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSaving(true);
    try {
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
        folder_id: folderId.trim() || 'General',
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
        credential_id: credentialId,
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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4" data-modal-backdrop="true" onMouseDown={onClose}>
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-lg rounded-xl border border-slate-800 bg-slate-900 shadow-2xl overflow-hidden flex flex-col max-h-[92vh]"
       onMouseDown={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3.5 shrink-0">
          <div className="flex items-center gap-2.5">
            <h2 className="font-semibold text-white">
              {initial ? `Edit ${protocol.toUpperCase()} Session` : `New ${protocol.toUpperCase()} Session`}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto">
          {/* Protocol Selector: SSH | VNC | RDP */}
          <div>
            <label className="block text-xs text-slate-400 mb-1.5">Connection Protocol</label>
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => handleProtocolChange('ssh')}
                className={`flex items-center justify-center gap-1.5 rounded-lg border py-2 text-xs font-semibold transition-colors ${
                  protocol === 'ssh'
                    ? 'border-indigo-500 bg-indigo-500/20 text-indigo-200'
                    : 'border-slate-800 bg-slate-950 text-slate-400 hover:text-white'
                }`}
              >
                <Terminal className="h-3.5 w-3.5" />
                <span>SSH (22)</span>
              </button>
              <button
                type="button"
                onClick={() => handleProtocolChange('vnc')}
                className={`flex items-center justify-center gap-1.5 rounded-lg border py-2 text-xs font-semibold transition-colors ${
                  protocol === 'vnc'
                    ? 'border-cyan-500 bg-cyan-500/20 text-cyan-200'
                    : 'border-slate-800 bg-slate-950 text-slate-400 hover:text-white'
                }`}
              >
                <Monitor className="h-3.5 w-3.5" />
                <span>VNC (5900)</span>
              </button>
              <button
                type="button"
                onClick={() => handleProtocolChange('rdp')}
                className={`flex items-center justify-center gap-1.5 rounded-lg border py-2 text-xs font-semibold transition-colors ${
                  protocol === 'rdp'
                    ? 'border-sky-500 bg-sky-500/20 text-sky-200'
                    : 'border-slate-800 bg-slate-950 text-slate-400 hover:text-white'
                }`}
              >
                <Monitor className="h-3.5 w-3.5" />
                <span>RDP (3389)</span>
              </button>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-400 mb-1">Session Name</label>
              <input
                required
                placeholder="k8s-master-01"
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
              <label className="block text-xs text-slate-400 mb-1">
                {protocol === 'vnc' ? 'User (Opt)' : 'Username'}
              </label>
              <input
                required={protocol !== 'vnc'}
                placeholder={protocol === 'rdp' ? 'Administrator' : protocol === 'vnc' ? '(none)' : 'root'}
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm text-white focus:border-indigo-500 focus:outline-none"
              />
            </div>
          </div>

          {/* Vault Credential Selector + Inline Add to Vault */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="block text-xs text-slate-400">Vault Credential</label>
              <button
                type="button"
                onClick={() => {
                  setVaultError('');
                  setShowAddVault((v) => !v);
                }}
                className="inline-flex items-center gap-1 rounded-md border border-emerald-500/40 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-300 hover:bg-emerald-500/20 transition-colors"
              >
                <KeyRound className="h-3 w-3" />
                <span>{showAddVault ? 'Hide Add to Vault' : '+ Add to Vault'}</span>
              </button>
            </div>

            <select
              required={protocol !== 'vnc'}
              value={credentialId}
              onChange={(e) => setCredentialId(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
            >
              <option value="" disabled={protocol !== 'vnc'}>
                {protocol === 'vnc'
                  ? 'No VNC password (or select Vault password)...'
                  : 'Select a credential from Vault...'}
              </option>
              {availableCredentials.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.type})
                </option>
              ))}
            </select>

            {protocol === 'ssh' && initial?.id && keyCredentials.length > 0 && (
              <div className="pt-0.5">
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
                    className="inline-flex items-center gap-1.5 rounded-md border border-sky-500/35 bg-sky-500/10 px-2.5 py-1 text-[11px] font-medium text-sky-300 hover:bg-sky-500/20 transition-colors"
                  >
                    <Send className="h-3 w-3" />
                    <span>Deploy Public Key to Server (ssh-copy-id)</span>
                  </button>
                ) : (
                  <div className="rounded-lg border border-sky-500/30 bg-slate-950/90 p-3 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-sky-300">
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

                    <select
                      value={copyIdKeyId || keyCredentials[0]?.id || ''}
                      onChange={(e) => setCopyIdKeyId(e.target.value)}
                      className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white focus:border-sky-500 focus:outline-none"
                    >
                      {keyCredentials.map((k) => (
                        <option key={k.id} value={k.id}>
                          {k.name} {k.fingerprint ? `(${k.fingerprint})` : ''}
                        </option>
                      ))}
                    </select>

                    <label className="flex items-center gap-2 text-[11px] text-slate-300 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={switchCredOnCopy}
                        onChange={(e) => setSwitchCredOnCopy(e.target.checked)}
                        className="rounded border-slate-700 bg-slate-900 text-sky-500"
                      />
                      <span>Switch this session&apos;s login credential to this key after deploy</span>
                    </label>

                    {copyIdResult && (
                      <p
                        className={`text-[11px] ${
                          copyIdResult.ok ? 'text-emerald-300' : 'text-rose-400'
                        }`}
                      >
                        {copyIdResult.text}
                      </p>
                    )}

                    <div className="flex justify-end">
                      <button
                        type="button"
                        disabled={copyIdBusy}
                        onClick={() => void handleDeployPublicKey()}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-sky-500 disabled:opacity-50"
                      >
                        <Send className="h-3.5 w-3.5" />
                        <span>{copyIdBusy ? 'Deploying...' : 'Deploy Key'}</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {showAddVault && (
              <div className="rounded-lg border border-emerald-500/30 bg-slate-950/90 p-3 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-emerald-300">
                    Add Key or Password to Encrypted Vault
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowAddVault(false)}
                    className="text-slate-400 hover:text-white"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>

                <input
                  type="text"
                  placeholder={
                    host.trim()
                      ? `Label (default: ${username.trim() || 'root'}@${host.trim()})`
                      : 'Credential label (e.g., Bastion Ed25519 Key)'
                  }
                  value={vaultCredName}
                  onChange={(e) => setVaultCredName(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-white focus:border-emerald-500 focus:outline-none"
                />

                <div className="flex gap-2">
                  {(['key', 'password'] as const).map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setVaultCredType(t)}
                      className={`flex-1 rounded-lg py-1.5 text-xs font-medium border transition-colors ${
                        vaultCredType === t
                          ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-200'
                          : 'border-slate-800 bg-slate-900 text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {t === 'key' ? 'SSH Private Key' : 'Password'}
                    </button>
                  ))}
                </div>

                {vaultCredType === 'key' ? (
                  <>
                    <textarea
                      rows={4}
                      placeholder="-----BEGIN OPENSSH PRIVATE KEY-----"
                      value={vaultPrivateKey}
                      onChange={(e) => setVaultPrivateKey(e.target.value)}
                      className="w-full rounded-lg border border-slate-700 bg-slate-900 p-2 font-mono text-[11px] text-slate-200 focus:border-emerald-500 focus:outline-none"
                    />
                    <input
                      type="password"
                      placeholder="Key passphrase (optional)"
                      value={vaultPassphrase}
                      onChange={(e) => setVaultPassphrase(e.target.value)}
                      className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-white focus:border-emerald-500 focus:outline-none"
                    />
                  </>
                ) : (
                  <input
                    type="password"
                    placeholder="SSH Password"
                    value={vaultPassword}
                    onChange={(e) => setVaultPassword(e.target.value)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-white focus:border-emerald-500 focus:outline-none"
                  />
                )}

                {vaultError && <p className="text-[11px] text-rose-400">{vaultError}</p>}

                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowAddVault(false)}
                    className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1 text-xs text-slate-300 hover:text-white"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={vaultSaving}
                    onClick={() => void handleQuickSaveVaultCredential()}
                    className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1 text-xs font-medium text-white hover:bg-emerald-500 disabled:opacity-50"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    {vaultSaving ? 'Saving...' : 'Encrypt & Select'}
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Custom User-Defined Tags with Color Selector */}
          <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3 space-y-2.5">
            <div className="flex items-center justify-between">
              <label className="flex items-center gap-1.5 text-xs font-medium text-slate-300">
                <Tag className="h-3.5 w-3.5 text-indigo-400" />
                Custom Tags (Optional)
              </label>
              <span className="text-[10px] text-slate-500">Pick a color &amp; add any tag</span>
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
                        title={`Remove ${t.label}`}
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  );
                })}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2">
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
                placeholder="Type tag name (e.g. k8s, db, edge)..."
                className="min-w-[150px] flex-1 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white focus:border-indigo-500 focus:outline-none"
              />

              <div className="flex items-center gap-1" title="Select tag color">
                {TAG_COLOR_PALETTE.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setTagColor(c.id)}
                    title={c.label}
                    className={`h-4 w-4 rounded-full transition-transform ${c.swatchClass} ${
                      tagColor === c.id
                        ? 'scale-110 ring-2 ring-white ring-offset-1 ring-offset-slate-950'
                        : 'opacity-70 hover:opacity-100'
                    }`}
                  />
                ))}
              </div>

              <button
                type="button"
                onClick={handleAddTag}
                disabled={!tagDraft.trim()}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-40"
              >
                <Plus className="h-3.5 w-3.5" /> Add
              </button>
            </div>
          </div>

          {/* Multi-Hop Jump Chain Builder */}
          <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3 space-y-2.5">
            <div className="flex items-center justify-between">
              <label className="flex items-center gap-1.5 text-xs font-medium text-slate-300">
                <Route className="h-3.5 w-3.5 text-indigo-400" />
                Jump Servers (Ordered Multi-Hop Chain)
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
                  const upstreamCount = target?.jump_host_ids?.length ?? 0;
                  return (
                    <li
                      key={jid}
                      className="flex items-center justify-between gap-2 rounded-md border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs"
                    >
                      <div className="min-w-0 flex-1 font-mono text-slate-200 truncate">
                        <span className="text-indigo-400 mr-1.5">#{idx + 1}</span>
                        {target ? `${target.name} (${target.username}@${target.host})` : jid}
                        {upstreamCount > 0 && (
                          <span className="ml-1.5 rounded bg-cyan-500/15 px-1 py-0.2 text-[9px] text-cyan-300">
                            +{upstreamCount} upstream
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-0.5 shrink-0">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => handleMoveHop(idx, -1)}
                          className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white disabled:opacity-30"
                          title="Move earlier in chain"
                        >
                          <ArrowUp className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === jumpHostIds.length - 1}
                          onClick={() => handleMoveHop(idx, 1)}
                          className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white disabled:opacity-30"
                          title="Move later in chain"
                        >
                          <ArrowDown className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRemoveHop(jid)}
                          className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-rose-400"
                          title="Remove hop"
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
              <select
                value={selectedJump}
                onChange={(e) => setSelectedJump(e.target.value)}
                className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-200 focus:border-indigo-500 focus:outline-none"
              >
                <option value="">Select bastion / jump host to append...</option>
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
                className="flex shrink-0 items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-40"
              >
                <Plus className="h-3.5 w-3.5" /> Add Hop
              </button>
            </div>

            {effectiveChain.length > 0 && (
              <div className="rounded border border-slate-800/80 bg-slate-900/70 px-2.5 py-1.5 font-mono text-[10px] text-slate-400 break-all">
                <span className="text-slate-500">Route: </span>
                <span className="text-slate-300">NedShell</span>
                {effectiveChain.map((step) => (
                  <span key={`${step.id}-${step.inherited}`}>
                    <span className="text-indigo-400"> → </span>
                    <span className={step.inherited ? 'text-cyan-300' : 'text-slate-200'}>
                      {step.label}
                    </span>
                  </span>
                ))}
                <span className="text-indigo-400"> → </span>
                <span className="text-emerald-300">{host.trim() || name.trim() || 'Target'}</span>
              </div>
            )}
          </div>

          {protocol === 'ssh' && (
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
          )}

          {protocol === 'rdp' && (
            <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3 space-y-2.5">
              <div>
                <label className="block text-xs text-slate-400 mb-1">
                  Active Directory / Windows Domain (Optional)
                </label>
                <input
                  placeholder="CORP or WORKGROUP"
                  value={domain}
                  onChange={(e) => setDomain(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 font-mono text-xs text-white focus:border-sky-500 focus:outline-none"
                />
              </div>
              <label className="flex items-center justify-between gap-3 cursor-pointer">
                <div>
                  <div className="text-xs font-medium text-slate-200">
                    Ignore self-signed TLS certificate
                  </div>
                  <div className="text-[11px] text-slate-400">
                    Recommended for internal Windows Server and xrdp hosts
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={ignoreCert}
                  onChange={(e) => setIgnoreCert(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-700 bg-slate-900 text-sky-600"
                />
              </label>
            </div>
          )}

          {error && <p className="text-xs text-rose-400">{error}</p>}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-slate-800 bg-slate-950/50 px-5 py-3 shrink-0">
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
