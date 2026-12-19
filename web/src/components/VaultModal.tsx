import { useEffect, useRef, useState } from 'react';
import { useEscapeKey } from '../hooks/usePanelDismiss';
import { Check, Copy, Edit2, Hash, KeyRound, Lock, Plus, Shield, ShieldCheck, Trash2, X } from 'lucide-react';
import { api } from '../api';
import type { CredentialMeta } from '../types';
import { BrandLogo } from './BrandLogo';

interface PinCodeBoxesProps {
  value: string;
  onChange: (next: string) => void;
  onComplete?: (pin: string) => void;
  autoFocus?: boolean;
  disabled?: boolean;
}

function PinCodeBoxes({ value, onChange, onComplete, autoFocus = false, disabled = false }: PinCodeBoxesProps) {
  const inputsRef = useRef<Array<HTMLInputElement | null>>([]);
  const digits = [value[0] || '', value[1] || '', value[2] || '', value[3] || ''];

  useEffect(() => {
    if (autoFocus && !disabled) {
      window.setTimeout(() => inputsRef.current[0]?.focus(), 30);
    }
  }, [autoFocus, disabled]);

  const setDigitAt = (idx: number, raw: string) => {
    const clean = raw.replace(/\D/g, '');
    if (!clean) {
      const next = digits.map((d, i) => (i === idx ? '' : d)).join('');
      onChange(next);
      return;
    }
    if (clean.length > 1) {
      const pasted = clean.slice(0, 4);
      onChange(pasted);
      const focusIdx = Math.min(3, pasted.length);
      inputsRef.current[focusIdx]?.focus();
      if (pasted.length === 4 && onComplete) {
        onComplete(pasted);
      }
      return;
    }
    const nextArr = [...digits];
    nextArr[idx] = clean;
    const nextVal = nextArr.join('');
    onChange(nextVal);
    if (idx < 3) {
      inputsRef.current[idx + 1]?.focus();
    } else if (nextVal.length === 4 && onComplete) {
      onComplete(nextVal);
    }
  };

  const handleKeyDown = (idx: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace' && !digits[idx] && idx > 0) {
      e.preventDefault();
      const nextArr = [...digits];
      nextArr[idx - 1] = '';
      onChange(nextArr.join(''));
      inputsRef.current[idx - 1]?.focus();
    } else if (e.key === 'ArrowLeft' && idx > 0) {
      inputsRef.current[idx - 1]?.focus();
    } else if (e.key === 'ArrowRight' && idx < 3) {
      inputsRef.current[idx + 1]?.focus();
    }
  };

  return (
    <div className="flex items-center justify-center gap-3 py-1">
      {digits.map((digit, idx) => (
        <input
          key={idx}
          ref={(el) => {
            inputsRef.current[idx] = el;
          }}
          type="password"
          inputMode="numeric"
          maxLength={4}
          disabled={disabled}
          value={digit}
          onChange={(e) => setDigitAt(idx, e.target.value)}
          onKeyDown={(e) => handleKeyDown(idx, e)}
          onFocus={(e) => e.target.select()}
          aria-label={`PIN digit ${idx + 1}`}
          className={`h-14 w-13 rounded-xl border-2 text-center font-mono text-2xl font-bold text-white transition-all focus:outline-none ${
            digit
              ? 'border-indigo-500 bg-indigo-500/15 shadow-lg shadow-indigo-950/50'
              : 'border-slate-700 bg-slate-950 focus:border-cyan-400'
          } disabled:opacity-50`}
        />
      ))}
    </div>
  );
}

interface VaultModalProps {
  initialized: boolean;
  unlocked: boolean;
  pinEnabled?: boolean;
  initialTab?: 'credentials' | 'security';
  activeSessionCount?: number;
  credentials: CredentialMeta[];
  onUnlocked: () => void;
  onCredentialsChanged: () => void;
  onClose?: () => void;
}

export function VaultModal({
  initialized,
  unlocked,
  pinEnabled = false,
  initialTab = 'credentials',
  activeSessionCount = 0,
  credentials,
  onUnlocked,
  onCredentialsChanged,
  onClose,
}: VaultModalProps) {
  useEscapeKey(onClose, Boolean(unlocked && onClose));
  const [activeTab, setActiveTab] = useState<'credentials' | 'security'>(initialTab);
  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  // First-time setup & unlock state
  const [setupChoice, setSetupChoice] = useState<'pin_and_password' | 'password_only'>('pin_and_password');
  const [unlockMethod, setUnlockMethod] = useState<'pin' | 'password'>(() =>
    initialized && pinEnabled ? 'pin' : 'password'
  );
  useEffect(() => {
    if (initialized) {
      setUnlockMethod(pinEnabled ? 'pin' : 'password');
    }
  }, [initialized, pinEnabled]);

  const [pinCode, setPinCode] = useState('');
  const [masterPassword, setMasterPassword] = useState('');
  const [confirmMasterPassword, setConfirmMasterPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  // Security tab state (Change Master Password + Manage PIN)
  const [currentMasterPw, setCurrentMasterPw] = useState('');
  const [nextMasterPw, setNextMasterPw] = useState('');
  const [confirmNextMasterPw, setConfirmNextMasterPw] = useState('');
  const [rebindPin, setRebindPin] = useState('');
  const [pwSaving, setPwSaving] = useState(false);

  const [newPin, setNewPin] = useState('');
  const [pinSaving, setPinSaving] = useState(false);
  const [securityNotice, setSecurityNotice] = useState('');

  // Credentials form state
  const [editingCredId, setEditingCredId] = useState<string | null>(null);
  const [editingOrigType, setEditingOrigType] = useState<'key' | 'password' | null>(null);
  const [name, setName] = useState('');
  const [mode, setMode] = useState<'key' | 'password'>('key');
  const [password, setPassword] = useState('');
  const [privateKey, setPrivateKey] = useState('');
  const [passphrase, setPassphrase] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const resetCredentialForm = () => {
    setEditingCredId(null);
    setEditingOrigType(null);
    setName('');
    setMode('key');
    setPassword('');
    setPrivateKey('');
    setPassphrase('');
    setError('');
  };

  const handleStartEditCredential = (c: CredentialMeta) => {
    const nextMode: 'key' | 'password' = c.type === 'password' ? 'password' : 'key';
    setEditingCredId(c.id);
    setEditingOrigType(nextMode);
    setName(c.name);
    setMode(nextMode);
    setPassword('');
    setPrivateKey('');
    setPassphrase('');
    setError('');
  };

  const copyText = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
    } catch {
      setError('Clipboard write denied by browser');
    }
  };

  const submitPinUnlock = async (pinValue: string) => {
    if (loading || pinValue.length !== 4) return;
    setError('');
    setLoading(true);
    try {
      await api.unlockVaultWithPin(pinValue);
      setPinCode('');
      onUnlocked();
    } catch (err) {
      const msg = (err as Error).message;
      setError(msg);
      setPinCode('');
      if (msg.toLowerCase().includes('master password')) {
        setUnlockMethod('password');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (!initialized) {
      if (masterPassword !== confirmMasterPassword) {
        setError('Master passwords do not match');
        return;
      }
      if (setupChoice === 'pin_and_password' && pinCode.trim().length !== 4) {
        setError('Please enter a 4-digit Quick PIN');
        return;
      }
    }

    if (initialized && pinEnabled && unlockMethod === 'pin') {
      await submitPinUnlock(pinCode);
      return;
    }

    setLoading(true);
    try {
      if (!initialized) {
        await api.unlockVault(
          masterPassword,
          setupChoice === 'pin_and_password' ? pinCode.trim() : undefined
        );
        setMasterPassword('');
        setConfirmMasterPassword('');
        setPinCode('');
      } else {
        await api.unlockVault(masterPassword);
        setMasterPassword('');
      }
      onUnlocked();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const handleChangeMasterPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSecurityNotice('');
    if (nextMasterPw !== confirmNextMasterPw) {
      setError('New master passwords do not match');
      return;
    }
    if (pinEnabled && rebindPin.trim().length !== 4) {
      setError('Enter your 4-digit PIN below to keep Quick PIN enabled');
      return;
    }
    setPwSaving(true);
    try {
      await api.changeMasterPassword(currentMasterPw, nextMasterPw, rebindPin.trim());
      setCurrentMasterPw('');
      setNextMasterPw('');
      setConfirmNextMasterPw('');
      setRebindPin('');
      setSecurityNotice('Master password updated and vault re-encrypted');
      onCredentialsChanged();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setPwSaving(false);
    }
  };

  const handleSavePin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPin.length !== 4) {
      setError('PIN must be exactly 4 digits');
      return;
    }
    setError('');
    setSecurityNotice('');
    setPinSaving(true);
    try {
      await api.setVaultPin(newPin.trim());
      setNewPin('');
      setSecurityNotice('4-digit Quick Unlock PIN saved');
      onCredentialsChanged();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setPinSaving(false);
    }
  };

  const handleDisablePin = async () => {
    setError('');
    setSecurityNotice('');
    setPinSaving(true);
    try {
      await api.setVaultPin('');
      setSecurityNotice('Quick Unlock PIN removed');
      onCredentialsChanged();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setPinSaving(false);
    }
  };

  const handleCreateCredential = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    const changingType = Boolean(editingCredId && editingOrigType && editingOrigType !== mode);
    if ((!editingCredId || changingType) && mode === 'password' && !password) {
      setError('Enter an SSH password');
      return;
    }
    if ((!editingCredId || changingType) && mode === 'key' && !privateKey.trim()) {
      setError('Paste a private key');
      return;
    }
    setError('');

    try {
      await api.saveCredential({
        id: editingCredId || '',
        name: name.trim(),
        type: mode,
        password: mode === 'password' && password ? password : undefined,
        private_key: mode === 'key' && privateKey.trim() ? privateKey : undefined,
        passphrase: mode === 'key' && passphrase ? passphrase : undefined,
      });
      resetCredentialForm();
      onCredentialsChanged();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      if (editingCredId === id) {
        resetCredentialForm();
      }
      await api.deleteCredential(id);
      onCredentialsChanged();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  if (!unlocked) {
    const usingPin = initialized && pinEnabled && unlockMethod === 'pin';
    return (
      <div
        className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/95 backdrop-blur-md p-4"
        data-modal-backdrop="true"
      >
        <form
          onSubmit={handleUnlock}
          className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900 p-6 shadow-2xl space-y-4"
          onMouseDown={(e) => e.stopPropagation()}
        >
          <div className="flex items-center gap-3">
            <BrandLogo size={40} animated />
            <div>
              <h2 className="text-lg font-semibold text-white">
                {initialized ? 'Unlock NedShell Vault' : 'Set Up NedShell Vault'}
              </h2>
              <p className="text-xs text-slate-400">
                {initialized
                  ? usingPin
                    ? 'Enter your 4-digit PIN — unlocks automatically.'
                    : 'Decrypts vault.enc in memory via Argon2id + AES-256-GCM.'
                  : 'Choose whether to unlock daily with a 4-digit PIN or Master Password.'}
              </p>
            </div>
          </div>

          {!initialized && (
            <div className="grid grid-cols-2 gap-1.5 rounded-lg border border-slate-800 bg-slate-950 p-1">
              <button
                type="button"
                onClick={() => {
                  setSetupChoice('pin_and_password');
                  setError('');
                }}
                className={`flex items-center justify-center gap-1.5 rounded-md py-1.5 text-xs font-medium transition-colors ${
                  setupChoice === 'pin_and_password'
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Hash className="h-3.5 w-3.5" />
                <span>4-Digit PIN + Password</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setSetupChoice('password_only');
                  setError('');
                }}
                className={`flex items-center justify-center gap-1.5 rounded-md py-1.5 text-xs font-medium transition-colors ${
                  setupChoice === 'password_only'
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <KeyRound className="h-3.5 w-3.5" />
                <span>Password Only</span>
              </button>
            </div>
          )}

          {initialized && pinEnabled && (
            <div className="grid grid-cols-2 gap-1.5 rounded-lg border border-slate-800 bg-slate-950 p-1">
              <button
                type="button"
                onClick={() => {
                  setUnlockMethod('pin');
                  setPinCode('');
                  setError('');
                }}
                className={`flex items-center justify-center gap-1.5 rounded-md py-1.5 text-xs font-medium transition-colors ${
                  usingPin
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Hash className="h-3.5 w-3.5" />
                <span>Quick PIN</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setUnlockMethod('password');
                  setError('');
                }}
                className={`flex items-center justify-center gap-1.5 rounded-md py-1.5 text-xs font-medium transition-colors ${
                  !usingPin
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <KeyRound className="h-3.5 w-3.5" />
                <span>Master Password</span>
              </button>
            </div>
          )}

          {initialized && activeSessionCount > 0 && (
            <div className="flex items-center gap-2 rounded-lg border border-cyan-500/30 bg-cyan-500/10 px-3 py-2 text-xs text-cyan-200">
              <span className="h-2 w-2 shrink-0 rounded-full bg-cyan-400 animate-pulse" />
              <span>
                {activeSessionCount} active session{activeSessionCount === 1 ? '' : 's'} kept alive in background — unlock to resume
              </span>
            </div>
          )}

          {!initialized ? (
            <div className="space-y-3">
              {setupChoice === 'pin_and_password' && (
                <div>
                  <label className="block text-center text-[11px] font-medium text-slate-300 mb-1.5">
                    Daily 4-Digit Quick Unlock PIN
                  </label>
                  <PinCodeBoxes
                    value={pinCode}
                    onChange={setPinCode}
                    autoFocus
                    disabled={loading}
                  />
                </div>
              )}
              <div>
                <label className="block text-[11px] font-medium text-slate-300 mb-1">
                  Master Encryption Password {setupChoice === 'pin_and_password' ? '(Recovery & Sync Key)' : ''}
                </label>
                <input
                  type="password"
                  autoFocus={setupChoice === 'password_only'}
                  required
                  minLength={4}
                  placeholder="Create Master Password"
                  value={masterPassword}
                  onChange={(e) => setMasterPassword(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
                />
              </div>
              <div>
                <input
                  type="password"
                  required
                  minLength={4}
                  placeholder="Confirm Master Password"
                  value={confirmMasterPassword}
                  onChange={(e) => setConfirmMasterPassword(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
                />
              </div>
            </div>
          ) : usingPin ? (
            <div className="space-y-2">
              <PinCodeBoxes
                value={pinCode}
                onChange={setPinCode}
                onComplete={(pin) => void submitPinUnlock(pin)}
                autoFocus
                disabled={loading}
              />
              {loading && (
                <p className="text-center text-xs text-cyan-300 animate-pulse">
                  Decrypting Vault...
                </p>
              )}
            </div>
          ) : (
            <input
              type="password"
              autoFocus
              required
              placeholder="Master Password"
              value={masterPassword}
              onChange={(e) => setMasterPassword(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white focus:border-indigo-500 focus:outline-none"
            />
          )}

          {error && <p className="text-center text-xs text-rose-400">{error}</p>}

          {!usingPin && (
            <button
              type="submit"
              disabled={loading}
              className="w-full rounded-lg bg-indigo-600 py-2.5 text-sm font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
            >
              {loading
                ? 'Decrypting Vault...'
                : initialized
                ? 'Unlock Vault'
                : 'Initialize & Unlock'}
            </button>
          )}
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
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 px-5 py-3.5">
          <div className="flex items-center gap-4">
            <div className="flex items-center gap-2">
              <Shield className="h-5 w-5 text-emerald-400" />
              <h2 className="font-semibold text-white">NedShell Vault</h2>
            </div>

            <div className="flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-950 p-1">
              <button
                type="button"
                onClick={() => {
                  setActiveTab('credentials');
                  setError('');
                  setSecurityNotice('');
                }}
                className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                  activeTab === 'credentials'
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <KeyRound className="h-3.5 w-3.5" />
                <span>Keys &amp; Passwords</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveTab('security');
                  setError('');
                  setSecurityNotice('');
                }}
                className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                  activeTab === 'security'
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                <span>Master Password &amp; PIN</span>
              </button>
            </div>
          </div>

          {onClose && (
            <button onClick={onClose} className="text-slate-400 hover:text-white">
              <X className="h-5 w-5" />
            </button>
          )}
        </div>

        {securityNotice && (
          <div className="border-b border-emerald-500/30 bg-emerald-500/10 px-5 py-2 text-xs text-emerald-300">
            {securityNotice}
          </div>
        )}

        {activeTab === 'security' ? (
          <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-slate-800">
            {/* Left: 4-Digit Quick Unlock PIN Management */}
            <form onSubmit={handleSavePin} className="p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
                  <Hash className="h-3.5 w-3.5 text-cyan-400" />
                  <span>4-Digit Quick Unlock PIN</span>
                </h3>
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                    pinEnabled
                      ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                      : 'bg-slate-800 text-slate-400'
                  }`}
                >
                  {pinEnabled ? 'Active' : 'Not Set'}
                </span>
              </div>

              <p className="text-xs text-slate-400">
                Set or change a 4-digit PIN to unlock NedShell instantly as soon as the 4th digit is entered.
              </p>

              <PinCodeBoxes value={newPin} onChange={setNewPin} disabled={pinSaving} />

              {error && <p className="text-xs text-rose-400">{error}</p>}

              <div className="flex items-center gap-2 pt-1">
                <button
                  type="submit"
                  disabled={pinSaving || newPin.length !== 4}
                  className="flex-1 rounded-lg bg-indigo-600 py-2 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-40"
                >
                  {pinEnabled ? 'Update 4-Digit PIN' : 'Enable 4-Digit PIN'}
                </button>
                {pinEnabled && (
                  <button
                    type="button"
                    disabled={pinSaving}
                    onClick={() => void handleDisablePin()}
                    className="rounded-lg border border-rose-500/40 bg-rose-500/15 px-3 py-2 text-xs font-medium text-rose-300 hover:bg-rose-500/25"
                  >
                    Remove PIN
                  </button>
                )}
              </div>
            </form>

            {/* Right: Change Master Password */}
            <form onSubmit={handleChangeMasterPassword} className="p-5 space-y-3">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
                <Lock className="h-3.5 w-3.5 text-indigo-400" />
                <span>Change Master Password</span>
              </h3>

              <p className="text-xs text-slate-400">
                Re-encrypts <span className="font-mono text-slate-300">vault.enc</span> with a new master encryption password.
              </p>

              <input
                type="password"
                required
                placeholder="Current Master Password"
                value={currentMasterPw}
                onChange={(e) => setCurrentMasterPw(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-indigo-500 focus:outline-none"
              />
              <input
                type="password"
                required
                minLength={4}
                placeholder="New Master Password"
                value={nextMasterPw}
                onChange={(e) => setNextMasterPw(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-indigo-500 focus:outline-none"
              />
              <input
                type="password"
                required
                minLength={4}
                placeholder="Confirm New Master Password"
                value={confirmNextMasterPw}
                onChange={(e) => setConfirmNextMasterPw(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-indigo-500 focus:outline-none"
              />

              {pinEnabled && (
                <div className="space-y-1">
                  <label className="block text-[11px] text-slate-400">
                    Confirm 4-digit PIN to keep Quick PIN active:
                  </label>
                  <PinCodeBoxes value={rebindPin} onChange={setRebindPin} disabled={pwSaving} />
                </div>
              )}

              <button
                type="submit"
                disabled={pwSaving}
                className="w-full rounded-lg bg-emerald-600 py-2 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
              >
                {pwSaving ? 'Re-encrypting Vault...' : 'Change Master Password'}
              </button>
            </form>
          </div>
        ) : (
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
                      className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 transition-colors ${
                        editingCredId === c.id
                          ? 'border-amber-500/60 bg-amber-500/10'
                          : 'border-slate-800 bg-slate-950/60'
                      }`}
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
                          <>
                            <button
                              type="button"
                              onClick={() => handleStartEditCredential(c)}
                              className="text-slate-400 hover:text-indigo-300 p-1"
                              title="Edit credential"
                            >
                              <Edit2 className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDelete(c.id)}
                              className="text-slate-500 hover:text-rose-400 p-1"
                              title="Delete credential"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <form onSubmit={handleCreateCredential} className="p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                  {editingCredId ? 'Edit Vault Credential' : 'Add Secret to Vault'}
                </h3>
                {editingCredId && (
                  <button
                    type="button"
                    onClick={resetCredentialForm}
                    className="text-[11px] text-amber-300 underline hover:text-white"
                  >
                    Cancel Edit
                  </button>
                )}
              </div>
              {editingCredId && (
                <div className="rounded-lg border border-amber-500/35 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-200">
                  Leave secret fields blank to keep the existing {editingOrigType === 'password' ? 'password' : 'private key'}.
                </div>
              )}
              <input
                type="text"
                required
                placeholder="Label (e.g., Prod Bastion Key)"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
              />

              <div className="grid grid-cols-2 gap-1.5">
                {(
                  [
                    { id: 'key', label: 'Import Private Key' },
                    { id: 'password', label: 'Password' },
                  ] as const
                ).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setMode(t.id)}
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

              {mode === 'key' ? (
                <>
                  <textarea
                    required={!editingCredId || editingOrigType !== 'key'}
                    rows={5}
                    placeholder={
                      editingCredId && editingOrigType === 'key'
                        ? 'Leave blank to keep existing private key, or paste a new key...'
                        : '-----BEGIN OPENSSH PRIVATE KEY-----'
                    }
                    value={privateKey}
                    onChange={(e) => setPrivateKey(e.target.value)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 p-2.5 font-mono text-xs text-slate-200 focus:border-indigo-500 focus:outline-none"
                  />
                  <input
                    type="password"
                    placeholder={
                      editingCredId && editingOrigType === 'key'
                        ? 'New key passphrase (leave blank to keep existing)'
                        : 'Key passphrase (optional)'
                    }
                    value={passphrase}
                    onChange={(e) => setPassphrase(e.target.value)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
                  />
                </>
              ) : (
                <input
                  type="password"
                  required={!editingCredId || editingOrigType !== 'password'}
                  placeholder={
                    editingCredId && editingOrigType === 'password'
                      ? 'Leave blank to keep existing password, or enter new password'
                      : 'SSH Password'
                  }
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
                />
              )}

              {error && <p className="text-xs text-rose-400">{error}</p>}

              <div className="flex items-center gap-2">
                {editingCredId && (
                  <button
                    type="button"
                    onClick={resetCredentialForm}
                    className="rounded-lg border border-slate-700 bg-slate-800 px-3.5 py-2 text-sm font-medium text-slate-200 hover:bg-slate-700"
                  >
                    Cancel
                  </button>
                )}
                <button
                  type="submit"
                  className="flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-indigo-600 py-2 text-sm font-medium text-white hover:bg-indigo-500"
                >
                  {editingCredId ? (
                    <>
                      <Check className="h-4 w-4" /> Save Changes
                    </>
                  ) : (
                    <>
                      <Plus className="h-4 w-4" /> Encrypt &amp; Save
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        )}
      </div>
    </div>
  );
}
