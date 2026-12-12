import { useState } from 'react';
import { useEscapeKey } from '../hooks/usePanelDismiss';
import { KeyRound, Plus, Shield, Trash2, X } from 'lucide-react';
import { api } from '../api';
import type { CredentialMeta } from '../types';
import { BrandLogo } from './BrandLogo';

interface VaultModalProps {
  initialized: boolean;
  unlocked: boolean;
  credentials: CredentialMeta[];
  onUnlocked: () => void;
  onCredentialsChanged: () => void;
  onClose?: () => void;
}

export function VaultModal({
  initialized,
  unlocked,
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
  const [type, setType] = useState<'key' | 'password'>('key');
  const [password, setPassword] = useState('');
  const [privateKey, setPrivateKey] = useState('');
  const [passphrase, setPassphrase] = useState('');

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
    try {
      await api.saveCredential({
        id: '',
        name: name.trim(),
        type,
        password: type === 'password' ? password : undefined,
        private_key: type === 'key' ? privateKey : undefined,
        passphrase: type === 'key' && passphrase ? passphrase : undefined,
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
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/90 backdrop-blur-sm p-4" data-modal-backdrop="true" onMouseDown={unlocked && onClose ? onClose : undefined}>
      <form
          onSubmit={handleUnlock}
          className="w-full max-w-md rounded-xl border border-slate-800 bg-slate-900 p-6 shadow-2xl"
         onMouseDown={(e) => e.stopPropagation()}>
          <div className="flex items-center gap-3 mb-4">
            <BrandLogo size={40} />
            <div>
              <h2 className="text-lg font-semibold text-white">
                {initialized ? 'Unlock NedShell Vault' : 'Create NedShell Master Password'}
              </h2>
              <p className="text-xs text-slate-400">
                {initialized
                  ? 'Decrypts vault.enc in memory via Argon2id + AES-256-GCM.'
                  : 'Encrypts SSH keys and passwords locally before GitHub sync.'}
              </p>
            </div>
          </div>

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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4" data-modal-backdrop="true" onMouseDown={unlocked && onClose ? onClose : undefined}>
      <div className="w-full max-w-2xl rounded-xl border border-slate-800 bg-slate-900 shadow-2xl overflow-hidden" onMouseDown={(e) => e.stopPropagation()}>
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
          <div className="p-5 max-h-[420px] overflow-y-auto">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-3">
              Saved Keys & Passwords ({credentials.length})
            </h3>
            {credentials.length === 0 ? (
              <p className="text-sm text-slate-500">No credentials stored yet.</p>
            ) : (
              <ul className="space-y-2">
                {credentials.map((c) => (
                  <li
                    key={c.id}
                    className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-2"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <KeyRound className="h-4 w-4 shrink-0 text-indigo-400" />
                      <div className="truncate">
                        <div className="text-sm font-medium text-slate-200 truncate">{c.name}</div>
                        <div className="text-[11px] uppercase text-slate-500">{c.type}</div>
                      </div>
                    </div>
                    <button
                      onClick={() => handleDelete(c.id)}
                      className="text-slate-500 hover:text-rose-400 p-1"
                      title="Delete credential"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <form onSubmit={handleCreateCredential} className="p-5 space-y-3">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Add New Secret
            </h3>
            <input
              type="text"
              required
              placeholder="Label (e.g., Prod Bastion Ed25519)"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            />

            <div className="flex gap-2">
              {(['key', 'password'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setType(t)}
                  className={`flex-1 rounded-lg py-1.5 text-xs font-medium capitalize border ${
                    type === t
                      ? 'border-indigo-500 bg-indigo-500/20 text-indigo-300'
                      : 'border-slate-800 bg-slate-950 text-slate-400'
                  }`}
                >
                  {t === 'key' ? 'SSH Private Key' : 'Password'}
                </button>
              ))}
            </div>

            {type === 'key' ? (
              <>
                <textarea
                  required
                  rows={5}
                  placeholder="-----BEGIN OPENSSH PRIVATE KEY-----"
                  value={privateKey}
                  onChange={(e) => setPrivateKey(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 p-2.5 font-mono text-xs text-slate-200"
                />
                <input
                  type="password"
                  placeholder="Key passphrase (optional)"
                  value={passphrase}
                  onChange={(e) => setPassphrase(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                />
              </>
            ) : (
              <input
                type="password"
                required
                placeholder="SSH Password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
              />
            )}

            {error && <p className="text-xs text-rose-400">{error}</p>}

            <button
              type="submit"
              className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-indigo-600 py-2 text-sm font-medium text-white hover:bg-indigo-500"
            >
              <Plus className="h-4 w-4" /> Encrypt & Save
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
