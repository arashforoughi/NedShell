import { useState } from 'react';
import { useEscapeKey } from '../hooks/usePanelDismiss';
import { Check, Copy, KeyRound, Lock, Plus, Shield, Sparkles, Trash2, X } from 'lucide-react';
import { api } from '../api';
import type { CredentialMeta } from '../types';
import { BrandLogo } from './BrandLogo';

interface VaultModalProps {
  initialized: boolean;
  unlocked: boolean;
  activeSessionCount?: number;
  credentials: CredentialMeta[];
  onUnlocked: () => void;
  onCredentialsChanged: () => void;
  onClose?: () => void;
}

export function VaultModal({
  initialized,
  unlocked,
  activeSessionCount = 0,
  credentials,
  onUnlocked,
  onCredentialsChanged,
  onClose,
}: VaultModalProps) {
  useEscapeKey(onClose, Boolean(unlocked && onClose));
  const [masterPassword, setMasterPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const [name, setName] = useState('');
  const [mode, setMode] = useState<'generate' | 'key' | 'password'>('generate');
  const [algorithm, setAlgorithm] = useState<'ed25519' | 'rsa'>('ed25519');
  const [comment, setComment] = useState('');
  const [password, setPassword] = useState('');
  const [privateKey, setPrivateKey] = useState('');
  const [passphrase, setPassphrase] = useState('');
  const [generating, setGenerating] = useState(false);
  const [generatedPubKey, setGeneratedPubKey] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const copyText = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
    } catch {
      setError('Clipboard write denied by browser');
    }
  };

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      await api.unlockVault(masterPassword);
      setMasterPassword('');
      onUnlocked();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const handleCreateCredential = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setError('');
    setGeneratedPubKey('');

    if (mode === 'generate') {
      setGenerating(true);
      try {
        const created = await api.generateCredential({
          name: name.trim(),
          algorithm,
          passphrase: passphrase || undefined,
          comment: comment.trim() || undefined,
        });
        setName('');
        setComment('');
        setPassphrase('');
        if (created.public_key) {
          setGeneratedPubKey(created.public_key);
        }
        onCredentialsChanged();
      } catch (err) {
        setError((err as Error).message);
      } finally {
        setGenerating(false);
      }
      return;
    }

    try {
      await api.saveCredential({
        id: '',
        name: name.trim(),
        type: mode,
        password: mode === 'password' ? password : undefined,
        private_key: mode === 'key' ? privateKey : undefined,
        passphrase: mode === 'key' && passphrase ? passphrase : undefined,
      });
      setName('');
      setPassword('');
      setPrivateKey('');
      setPassphrase('');
      onCredentialsChanged();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await api.deleteCredential(id);
      onCredentialsChanged();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  if (!unlocked) {
    return (
      <div
        className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/95 backdrop-blur-md p-4"
        data-modal-backdrop="true"
        onMouseDown={unlocked && onClose ? onClose : undefined}
      >
        <form
          onSubmit={handleUnlock}
          className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900 p-6 shadow-2xl"
          onMouseDown={(e) => e.stopPropagation()}
        >
          <div className="flex items-center gap-3 mb-4">
            <BrandLogo size={40} animated />
            <div>
              <h2 className="text-lg font-semibold text-white">
                {initialized ? 'Unlock NedShell Vault' : 'Create NedShell Master Password'}
              </h2>
              <p className="text-xs text-slate-400">
                {initialized
                  ? 'Decrypts vault.enc in memory via Argon2id + AES-256-GCM.'
                  : 'Encrypts SSH keys and passwords locally before cloud sync.'}
              </p>
            </div>
          </div>

          {initialized && activeSessionCount > 0 && (
            <div className="mb-3.5 flex items-center gap-2 rounded-lg border border-cyan-500/30 bg-cyan-500/10 px-3 py-2 text-xs text-cyan-200">
              <span className="h-2 w-2 shrink-0 rounded-full bg-cyan-400 animate-pulse" />
              <span>
                {activeSessionCount} active session{activeSessionCount === 1 ? '' : 's'} kept alive in background — unlock to resume
              </span>
            </div>
          )}

          <input
            type="password"
            autoFocus
            required
            placeholder="Master Password"
            value={masterPassword}
            onChange={(e) => setMasterPassword(e.target.value)}
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white focus:border-indigo-500 focus:outline-none"
          />

          {error && <p className="mt-2 text-xs text-rose-400">{error}</p>}

          <button
            type="submit"
            disabled={loading}
            className="mt-4 w-full rounded-lg bg-indigo-600 py-2.5 text-sm font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
          >
            {loading ? 'Deriving Key...' : initialized ? 'Unlock Vault' : 'Initialize & Unlock'}
          </button>
        </form>
      </div>
    );
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4"
      data-modal-backdrop="true"
      onMouseDown={unlocked && onClose ? onClose : undefined}
    >
      <div
        className="w-full max-w-3xl rounded-xl border border-slate-800 bg-slate-900 shadow-2xl overflow-hidden"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
          <div className="flex items-center gap-2">
            <Shield className="h-5 w-5 text-emerald-400" />
            <h2 className="font-semibold text-white">NedShell Encrypted Vault</h2>
          </div>
          {onClose && (
            <button onClick={onClose} className="text-slate-400 hover:text-white">
              <X className="h-5 w-5" />
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-slate-800">
          <div className="p-5 max-h-[460px] overflow-y-auto">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-3">
              Saved Keys &amp; Passwords ({credentials.length})
            </h3>
            {credentials.length === 0 ? (
              <p className="text-sm text-slate-500">No credentials stored yet.</p>
            ) : (
              <ul className="space-y-2">
                {credentials.map((c) => (
                  <li
                    key={c.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-2"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <KeyRound
                        className={`h-4 w-4 shrink-0 ${
                          c.read_only || c.source === 'local_ssh' ? 'text-emerald-400' : 'text-indigo-400'
                        }`}
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="text-sm font-medium text-slate-200 truncate">{c.name}</span>
                          {(c.read_only || c.source === 'local_ssh') && (
                            <span className="shrink-0 rounded border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 font-mono text-[10px] text-emerald-300">
                              ~/.ssh
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-500 truncate font-mono">
                          <span className="uppercase">{c.type}</span>
                          {c.fingerprint ? ` · ${c.fingerprint}` : ''}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      {c.type === 'key' && c.public_key && (
                        <button
                          type="button"
                          onClick={() => void copyText(c.id, c.public_key!)}
                          className="inline-flex items-center gap-1 rounded border border-slate-700/80 bg-slate-900 px-2 py-1 text-[11px] text-slate-300 hover:border-indigo-500/60 hover:text-white"
                          title="Copy OpenSSH Public Key (.pub)"
                        >
                          {copiedId === c.id ? (
                            <>
                              <Check className="h-3 w-3 text-emerald-400" />
                              <span className="text-emerald-300">Copied</span>
                            </>
                          ) : (
                            <>
                              <Copy className="h-3 w-3" />
                              <span>.pub</span>
                            </>
                          )}
                        </button>
                      )}
                      {c.read_only || c.source === 'local_ssh' ? (
                        <span
                          className="inline-flex items-center justify-center p-1 text-slate-500"
                          title="System SSH key from ~/.ssh (cannot be deleted from vault)"
                        >
                          <Lock className="h-3.5 w-3.5" />
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void handleDelete(c.id)}
                          className="text-slate-500 hover:text-rose-400 p-1"
                          title="Delete credential"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <form onSubmit={handleCreateCredential} className="p-5 space-y-3">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Add or Generate Secret
            </h3>
            <input
              type="text"
              required
              placeholder="Label (e.g., Prod Bastion Ed25519)"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
            />

            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  { id: 'generate', label: 'Generate Key' },
                  { id: 'key', label: 'Import Key' },
                  { id: 'password', label: 'Password' },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => {
                    setMode(t.id);
                    setGeneratedPubKey('');
                  }}
                  className={`rounded-lg py-1.5 text-xs font-medium border transition-colors ${
                    mode === t.id
                      ? 'border-indigo-500 bg-indigo-500/20 text-indigo-300'
                      : 'border-slate-800 bg-slate-950 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            {mode === 'generate' ? (
              <>
                <div className="flex gap-2">
                  {(
                    [
                      { id: 'ed25519', label: 'Ed25519 (Recommended)' },
                      { id: 'rsa', label: 'RSA 4096-bit' },
                    ] as const
                  ).map((alg) => (
                    <button
                      key={alg.id}
                      type="button"
                      onClick={() => setAlgorithm(alg.id)}
                      className={`flex-1 rounded-lg py-1.5 text-xs font-medium border ${
                        algorithm === alg.id
                          ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-300'
                          : 'border-slate-800 bg-slate-950 text-slate-400'
                      }`}
                    >
                      {alg.label}
                    </button>
                  ))}
                </div>
                <input
                  type="text"
                  placeholder="Key comment (optional, e.g. user@workstation)"
                  value={comment}
                  onChange={(e) => setComment(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
                />
                <input
                  type="password"
                  placeholder="Passphrase (optional)"
                  value={passphrase}
                  onChange={(e) => setPassphrase(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
                />
              </>
            ) : mode === 'key' ? (
              <>
                <textarea
                  required
                  rows={5}
                  placeholder="-----BEGIN OPENSSH PRIVATE KEY-----"
                  value={privateKey}
                  onChange={(e) => setPrivateKey(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 p-2.5 font-mono text-xs text-slate-200 focus:border-indigo-500 focus:outline-none"
                />
                <input
                  type="password"
                  placeholder="Key passphrase (optional)"
                  value={passphrase}
                  onChange={(e) => setPassphrase(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
                />
              </>
            ) : (
              <input
                type="password"
                required
                placeholder="SSH Password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
              />
            )}

            {generatedPubKey && (
              <div className="rounded-lg border border-emerald-500/40 bg-emerald-950/25 p-2.5 space-y-1.5">
                <div className="flex items-center justify-between text-[11px] font-medium text-emerald-300">
                  <span>Public Key Ready (~/.ssh/authorized_keys)</span>
                  <button
                    type="button"
                    onClick={() => void copyText('generated-new', generatedPubKey)}
                    className="inline-flex items-center gap-1 rounded bg-emerald-600/30 px-2 py-0.5 text-emerald-200 hover:bg-emerald-600/50"
                  >
                    {copiedId === 'generated-new' ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                    <span>{copiedId === 'generated-new' ? 'Copied!' : 'Copy'}</span>
                  </button>
                </div>
                <pre className="max-h-16 overflow-x-auto font-mono text-[10px] text-slate-300 whitespace-pre-wrap break-all">
                  {generatedPubKey}
                </pre>
              </div>
            )}

            {error && <p className="text-xs text-rose-400">{error}</p>}

            <button
              type="submit"
              disabled={generating}
              className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-indigo-600 py-2 text-sm font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
            >
              {mode === 'generate' ? (
                <>
                  <Sparkles className="h-4 w-4" /> {generating ? 'Generating Keypair...' : 'Generate & Encrypt'}
                </>
              ) : (
                <>
                  <Plus className="h-4 w-4" /> Encrypt &amp; Save
                </>
              )}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
