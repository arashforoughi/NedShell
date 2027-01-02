import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Edit2,
  KeyRound,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  Shield,
  ShieldCheck,
  Square,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../api';
import { useEscapeKey, useOutsideClick } from '../hooks/usePanelDismiss';
import { SearchableSelect } from './SearchableSelect';
import type { Session, VpnProfile, VpnStatus } from '../types';

interface VpnDrawerProps {
  sessions: Session[];
  status: VpnStatus | null;
  onStatusChange: (status: VpnStatus) => void;
  onProfilesChange?: (profiles: VpnProfile[]) => void;
  onClose: () => void;
}

function resolveSessionChainLabels(sessionId: string, sessions: Session[]): string[] {
  const byId = new Map(sessions.map((s) => [s.id, s]));
  const done = new Set<string>();
  const inStack = new Set<string>();
  const out: string[] = [];

  const visit = (id: string) => {
    if (done.has(id) || inStack.has(id)) return;
    inStack.add(id);
    const s = byId.get(id);
    if (s) {
      for (const jid of s.jump_host_ids ?? []) {
        visit(jid);
      }
      out.push(`${s.name} (${s.host}${s.port && s.port !== 22 ? `:${s.port}` : ''})`);
    }
    inStack.delete(id);
    done.add(id);
  };

  visit(sessionId);
  return out;
}

function formatElapsed(startedAt?: string): string {
  if (!startedAt) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(startedAt).getTime()) / 1000));
  const h = Math.floor(diffSec / 3600);
  const m = Math.floor((diffSec % 3600) / 60);
  const s = diffSec % 60;
  if (h > 0) return `${h}h ${m}m ${s}s`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

export function VpnDrawer({
  sessions,
  status,
  onStatusChange,
  onProfilesChange,
  onClose,
}: VpnDrawerProps) {
  useEscapeKey(onClose);
  const drawerRef = useRef<HTMLElement | null>(null);
  useOutsideClick(drawerRef, onClose);

  const sshSessions = useMemo(
    () => sessions.filter((s) => (s.protocol ?? 'ssh') === 'ssh'),
    [sessions]
  );

  const [profiles, setProfiles] = useState<VpnProfile[]>([]);
  const [loadingProfiles, setLoadingProfiles] = useState(true);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Add/Edit form state
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [sessionId, setSessionId] = useState('');
  const [routeMode, setRouteMode] = useState<'full' | 'split'>('full');
  const [subnetsDraft, setSubnetsDraft] = useState('10.0.0.0/8, 172.16.0.0/12');
  const [excludesDraft, setExcludesDraft] = useState('');
  const [dns, setDns] = useState(true);
  const [compression, setCompression] = useState(true);
  const [extraArgs, setExtraArgs] = useState('');

  // In-app sudo prompt (never persisted)
  const [pendingStartProfile, setPendingStartProfile] = useState<VpnProfile | null>(null);
  const [sudoPassword, setSudoPassword] = useState('');
  const [showSudoersHelp, setShowSudoersHelp] = useState(false);
  const [copiedSudoers, setCopiedSudoers] = useState(false);

  // Logs viewer
  const [showLogs, setShowLogs] = useState(true);
  const [copiedLogs, setCopiedLogs] = useState(false);
  const [, setTick] = useState(0);

  const refreshData = useCallback(async () => {
    try {
      const [st, profs] = await Promise.all([api.getVpnStatus(), api.getVpnProfiles()]);
      onStatusChange(st);
      const list = profs || [];
      setProfiles(list);
      onProfilesChange?.(list);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load VPN status');
    } finally {
      setLoadingProfiles(false);
    }
  }, [onStatusChange, onProfilesChange]);

  useEffect(() => {
    void refreshData();
  }, [refreshData]);

  // Poll status while drawer is open
  useEffect(() => {
    const interval = window.setInterval(async () => {
      try {
        const st = await api.getVpnStatus();
        onStatusChange(st);
      } catch {
        // ignore transient poll errors
      }
      setTick((t) => t + 1);
    }, status?.state === 'connecting' ? 1000 : 2500);
    return () => window.clearInterval(interval);
  }, [onStatusChange, status?.state]);

  const openCreateForm = () => {
    setEditingId(null);
    setName('');
    setSessionId(sshSessions[0]?.id ?? '');
    setRouteMode('full');
    setSubnetsDraft('10.0.0.0/8, 172.16.0.0/12');
    setExcludesDraft('');
    setDns(true);
    setCompression(true);
    setExtraArgs('');
    setErrorMsg(null);
    setShowForm(true);
  };

  const openEditForm = (p: VpnProfile) => {
    setEditingId(p.id);
    setName(p.name);
    setSessionId(p.session_id);
    const isFull = p.subnets.length === 1 && (p.subnets[0] === '0/0' || p.subnets[0] === '0.0.0.0/0');
    setRouteMode(isFull ? 'full' : 'split');
    setSubnetsDraft(isFull ? '10.0.0.0/8, 172.16.0.0/12' : p.subnets.join(', '));
    setExcludesDraft((p.exclude_ips ?? []).join(', '));
    setDns(p.dns);
    setCompression(p.compression);
    setExtraArgs(p.extra_args ?? '');
    setErrorMsg(null);
    setShowForm(true);
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    const parsedSubnets =
      routeMode === 'full'
        ? ['0/0']
        : subnetsDraft
            .split(/[\s,]+/)
            .map((s) => s.trim())
            .filter(Boolean);
    if (parsedSubnets.length === 0) {
      setErrorMsg('Enter at least one CIDR subnet for Split Tunnel mode.');
      return;
    }
    const parsedExcludes = excludesDraft
      .split(/[\s,]+/)
      .map((s) => s.trim())
      .filter(Boolean);

    const chosenSession = sshSessions.find((s) => s.id === sessionId);
    const finalName = name.trim() || (chosenSession ? `${chosenSession.name} VPN` : 'SSH VPN');

    setBusy(true);
    try {
      await api.saveVpnProfile({
        id: editingId ?? undefined,
        name: finalName,
        session_id: sessionId,
        subnets: parsedSubnets,
        exclude_ips: parsedExcludes,
        dns,
        compression,
        extra_args: extraArgs.trim(),
      });
      setShowForm(false);
      setEditingId(null);
      await refreshData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save VPN profile');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteProfile = async (id: string) => {
    setBusy(true);
    setErrorMsg(null);
    try {
      await api.deleteVpnProfile(id);
      await refreshData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to delete VPN profile');
    } finally {
      setBusy(false);
    }
  };

  const executeStart = async (profile: VpnProfile, pw: string) => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const st = await api.startVpn({
        profile_id: profile.id,
        sudo_password: pw,
      });
      setPendingStartProfile(null);
      setSudoPassword('');
      setShowLogs(true);
      onStatusChange(st);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to start VPN');
    } finally {
      setBusy(false);
    }
  };

  const requestStartProfile = (profile: VpnProfile) => {
    setErrorMsg(null);
    if (status?.passwordless_sudo) {
      void executeStart(profile, '');
    } else {
      setSudoPassword('');
      setPendingStartProfile(profile);
    }
  };

  const handleStop = async () => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const st = await api.stopVpn();
      onStatusChange(st);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to stop VPN');
    } finally {
      setBusy(false);
    }
  };

  const formChainPreview = useMemo(
    () => (sessionId ? resolveSessionChainLabels(sessionId, sshSessions) : []),
    [sessionId, sshSessions]
  );

  const isConnected = status?.state === 'connected';
  const isConnecting = status?.state === 'connecting';
  const isActive = isConnected || isConnecting;

  const sessionOptions = useMemo(
    () =>
      sshSessions.map((s) => {
        const jumps = s.jump_host_ids?.length ?? 0;
        return {
          value: s.id,
          label: s.name,
          sublabel: `${s.username}@${s.host}:${s.port || 22}${jumps > 0 ? ` • ${jumps} jump${jumps > 1 ? 's' : ''}` : ''}`,
        };
      }),
    [sshSessions]
  );

  return (
    <aside
      ref={drawerRef}
      className="fixed inset-y-0 right-0 z-40 flex w-full max-w-md flex-col border-l border-slate-800 bg-slate-950/95 shadow-2xl shadow-black/70 backdrop-blur-md"
    >
      {/* Header */}
      <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
        <div className="flex items-center gap-2.5">
          <div
            className={`flex h-8 w-8 items-center justify-center rounded-lg border ${
              isConnected
                ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-400'
                : isConnecting
                ? 'border-amber-500/40 bg-amber-500/15 text-amber-400'
                : 'border-indigo-500/40 bg-indigo-500/15 text-indigo-400'
            }`}
          >
            {isConnected ? <ShieldCheck className="h-4 w-4" /> : <Shield className="h-4 w-4" />}
          </div>
          <div>
            <h2 className="text-sm font-semibold text-white">SSH VPN (sshuttle)</h2>
            <p className="text-[11px] text-slate-400">
              Transparent system-wide & split-tunnel VPN over SSH
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => void refreshData()}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
            title="Refresh VPN status"
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
            aria-label="Close VPN drawer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {/* Platform / Install guard */}
        {status && !status.supported && (
          <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-3 text-xs text-amber-200">
            <div className="font-semibold text-amber-100">
              {status.in_container
                ? 'Unavailable inside container'
                : `Not supported on ${status.platform}`}
            </div>
            <p className="mt-1 text-[11px] text-amber-200/80">
              {status.in_container
                ? 'sshuttle modifies the local OS firewall and must run from the native Linux or macOS NedShell installation.'
                : status.install_hint || 'sshuttle VPN requires Linux or macOS.'}
            </p>
          </div>
        )}

        {status?.supported && !status.installed && (
          <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-3 text-xs text-amber-100 space-y-2">
            <div className="font-semibold">sshuttle is not installed yet</div>
            <p className="text-[11px] text-amber-200/85">
              Install it once on your {status.platform === 'darwin' ? 'Mac' : 'Linux machine'}, then click Refresh:
            </p>
            <code className="block rounded-lg bg-slate-950/90 px-2.5 py-2 font-mono text-[11px] text-emerald-300 select-all">
              {status.install_hint}
            </code>
          </div>
        )}

        {/* Active / Status Banner */}
        <div
          className={`rounded-xl border p-3.5 ${
            isConnected
              ? 'border-emerald-500/40 bg-emerald-500/10'
              : isConnecting
              ? 'border-amber-500/40 bg-amber-500/10'
              : status?.state === 'error'
              ? 'border-rose-500/40 bg-rose-500/10'
              : 'border-slate-800 bg-slate-900/70'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span
                className={`h-2.5 w-2.5 shrink-0 rounded-full ${
                  isConnected
                    ? 'bg-emerald-400 animate-pulse'
                    : isConnecting
                    ? 'bg-amber-400 animate-pulse'
                    : status?.state === 'error'
                    ? 'bg-rose-400'
                    : 'bg-slate-600'
                }`}
              />
              <div className="min-w-0">
                <div className="text-xs font-semibold text-white truncate">
                  {isConnected
                    ? `Connected — ${status?.active_profile_name || 'VPN'}`
                    : isConnecting
                    ? `Connecting — ${status?.active_profile_name || 'VPN'}...`
                    : status?.state === 'error'
                    ? 'VPN Connection Failed'
                    : 'VPN Disconnected'}
                </div>
                {isActive && status?.started_at && (
                  <div className="text-[11px] text-slate-300">
                    Active for {formatElapsed(status.started_at)}
                    {status.dns ? ' • DNS tunneled' : ''}
                    {status.compression ? ' • Compressed' : ''}
                  </div>
                )}
              </div>
            </div>

            {isActive && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleStop()}
                className="flex items-center gap-1.5 rounded-lg bg-rose-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-rose-500 disabled:opacity-50 shrink-0"
              >
                <Square className="h-3 w-3 fill-current" />
                Disconnect
              </button>
            )}
          </div>

          {status?.resolved_route && (isActive || status.state === 'error') && (
            <div className="mt-2 rounded-lg bg-slate-950/70 px-2.5 py-1.5 font-mono text-[10px] text-slate-300 break-all">
              {status.resolved_route}
            </div>
          )}

          {status?.error && status.state === 'error' && (
            <div className="mt-2 text-[11px] text-rose-300 break-words">{status.error}</div>
          )}
        </div>

        {errorMsg && (
          <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200 break-words">
            {errorMsg}
          </div>
        )}

        {/* In-App Local Sudo Prompt */}
        {pendingStartProfile && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void executeStart(pendingStartProfile, sudoPassword);
            }}
            className="rounded-xl border border-indigo-500/45 bg-slate-900 p-3.5 space-y-3 shadow-lg"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-xs font-semibold text-white">
                <KeyRound className="h-3.5 w-3.5 text-indigo-400" />
                Local sudo password ({status?.current_user || 'local user'})
              </div>
              <button
                type="button"
                onClick={() => {
                  setPendingStartProfile(null);
                  setSudoPassword('');
                }}
                className="text-slate-400 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            <p className="text-[11px] text-slate-400 leading-relaxed">
              Required by <code className="text-slate-300">sshuttle</code> to add temporary local firewall rules for{' '}
              <span className="text-slate-200 font-medium">{pendingStartProfile.name}</span>. Never saved to disk.
            </p>
            <input
              type="password"
              autoFocus
              value={sudoPassword}
              onChange={(e) => setSudoPassword(e.target.value)}
              placeholder="Enter laptop password (leave empty if sudoers configured)"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
            />
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setShowSudoersHelp((v) => !v)}
                className="text-[11px] text-indigo-400 hover:text-indigo-300"
              >
                {showSudoersHelp ? 'Hide' : 'Passwordless setup?'}
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setPendingStartProfile(null);
                    setSudoPassword('');
                  }}
                  className="rounded-lg border border-slate-700 px-2.5 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
                >
                  {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
                  Connect VPN
                </button>
              </div>
            </div>

            {showSudoersHelp && status?.sudoers_hint && (
              <div className="rounded-lg border border-slate-800 bg-slate-950/90 p-2.5 space-y-1.5">
                <div className="flex items-center justify-between text-[10px] text-slate-400">
                  <span>Run once in terminal for 1-click passwordless VPN:</span>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(status.sudoers_hint || '').then(() => {
                        setCopiedSudoers(true);
                        window.setTimeout(() => setCopiedSudoers(false), 1800);
                      }).catch(() => {});
                    }}
                    className="flex items-center gap-1 text-indigo-400 hover:text-indigo-300"
                  >
                    {copiedSudoers ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                    {copiedSudoers ? 'Copied' : 'Copy'}
                  </button>
                </div>
                <code className="block font-mono text-[10px] text-emerald-300 break-all">
                  {status.sudoers_hint}
                </code>
              </div>
            )}
          </form>
        )}

        {/* Saved Profiles Section */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              VPN Profiles ({profiles.length})
            </h3>
            {status?.supported && !showForm && (
              <button
                type="button"
                onClick={openCreateForm}
                className="flex items-center gap-1 rounded-lg bg-indigo-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-indigo-500"
              >
                <Plus className="h-3.5 w-3.5" />
                New Profile
              </button>
            )}
          </div>

          {showForm && (
            <form
              onSubmit={(e) => void handleSaveProfile(e)}
              className="rounded-xl border border-slate-700 bg-slate-900/90 p-3.5 space-y-3"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-white">
                  {editingId ? 'Edit VPN Profile' : 'New VPN Profile'}
                </span>
                <button
                  type="button"
                  onClick={() => setShowForm(false)}
                  className="text-slate-400 hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>

              <div className="space-y-1">
                <label className="text-[11px] text-slate-400">Profile Name</label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Europe Full Tunnel"
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
                />
              </div>

              <div className="space-y-1">
                <label className="text-[11px] text-slate-400">Target SSH Server (Jump Chains Auto-Resolved)</label>
                <SearchableSelect
                  size="sm"
                  value={sessionId}
                  onChange={setSessionId}
                  options={sessionOptions}
                  placeholder="Select an SSH session..."
                  searchPlaceholder="Search SSH sessions..."
                />
                {formChainPreview.length > 0 && (
                  <div className="mt-1 rounded-md border border-slate-800 bg-slate-950/80 px-2 py-1 font-mono text-[10px] text-slate-400 break-all">
                    Chain: {formChainPreview.join(' -> ')}
                  </div>
                )}
              </div>

              <div className="space-y-1.5">
                <label className="text-[11px] text-slate-400">Routing Mode</label>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => setRouteMode('full')}
                    className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium ${
                      routeMode === 'full'
                        ? 'border-indigo-500 bg-indigo-600/20 text-white'
                        : 'border-slate-700 bg-slate-950 text-slate-400 hover:text-white'
                    }`}
                  >
                    Full Tunnel (0/0)
                  </button>
                  <button
                    type="button"
                    onClick={() => setRouteMode('split')}
                    className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium ${
                      routeMode === 'split'
                        ? 'border-indigo-500 bg-indigo-600/20 text-white'
                        : 'border-slate-700 bg-slate-950 text-slate-400 hover:text-white'
                    }`}
                  >
                    Split Tunnel (CIDRs)
                  </button>
                </div>
                {routeMode === 'split' && (
                  <input
                    type="text"
                    value={subnetsDraft}
                    onChange={(e) => setSubnetsDraft(e.target.value)}
                    placeholder="10.0.0.0/8, 172.16.0.0/12, 192.168.100.0/24"
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-[11px] text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
                  />
                )}
              </div>

              <div className="space-y-1">
                <label className="text-[11px] text-slate-400">
                  Extra Exclude IPs/Subnets <span className="text-slate-500">(first jump hop is auto-excluded)</span>
                </label>
                <input
                  type="text"
                  value={excludesDraft}
                  onChange={(e) => setExcludesDraft(e.target.value)}
                  placeholder="Optional: e.g. 192.168.1.0/24"
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-[11px] text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
                />
              </div>

              <div className="flex flex-wrap items-center gap-4 pt-0.5">
                <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={dns}
                    onChange={(e) => setDns(e.target.checked)}
                    className="rounded border-slate-600 bg-slate-900 text-indigo-500"
                  />
                  Tunnel DNS (<code className="text-[10px] text-slate-400">--dns</code>)
                </label>
                <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={compression}
                    onChange={(e) => setCompression(e.target.checked)}
                    className="rounded border-slate-600 bg-slate-900 text-indigo-500"
                  />
                  SSH Compression (<code className="text-[10px] text-slate-400">-C</code>)
                </label>
              </div>

              <div className="space-y-1">
                <label className="text-[11px] text-slate-400">Extra sshuttle Flags (optional)</label>
                <input
                  type="text"
                  value={extraArgs}
                  onChange={(e) => setExtraArgs(e.target.value)}
                  placeholder="e.g. --no-latency-control"
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-[11px] text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
                />
              </div>

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setShowForm(false)}
                  className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy || !sessionId}
                  className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
                >
                  {editingId ? 'Save Changes' : 'Save Profile'}
                </button>
              </div>
            </form>
          )}

          {loadingProfiles ? (
            <div className="flex items-center justify-center py-6 text-xs text-slate-400 gap-2">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading VPN profiles...
            </div>
          ) : profiles.length === 0 && !showForm ? (
            <div className="rounded-xl border border-dashed border-slate-800 p-5 text-center space-y-2">
              <p className="text-xs text-slate-400">
                No VPN profiles yet. Pick any SSH server (including multi-hop jump chains) to create a one-click sshuttle tunnel.
              </p>
              {status?.supported && (
                <button
                  type="button"
                  onClick={openCreateForm}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Create First VPN Profile
                </button>
              )}
            </div>
          ) : (
            <div className="space-y-2">
              {profiles.map((p) => {
                const chain = resolveSessionChainLabels(p.session_id, sshSessions);
                const isThisActive = isActive && status?.active_profile_id === p.id;
                const isFull =
                  p.subnets.length === 1 && (p.subnets[0] === '0/0' || p.subnets[0] === '0.0.0.0/0');

                return (
                  <div
                    key={p.id}
                    className={`rounded-xl border p-3 transition-colors ${
                      isThisActive
                        ? 'border-emerald-500/45 bg-emerald-500/10'
                        : 'border-slate-800 bg-slate-900/60 hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-semibold text-white truncate">{p.name}</span>
                          <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
                            {isFull ? '0/0 Full' : `${p.subnets.length} CIDR${p.subnets.length > 1 ? 's' : ''}`}
                          </span>
                          {p.dns && (
                            <span className="rounded bg-indigo-500/15 px-1.5 py-0.5 text-[10px] text-indigo-300">
                              DNS
                            </span>
                          )}
                        </div>
                        <div className="mt-1 font-mono text-[10px] text-slate-400 break-all">
                          {chain.length > 0 ? chain.join(' -> ') : 'Missing session'}
                        </div>
                        {!isFull && (
                          <div className="mt-1 font-mono text-[10px] text-slate-500 break-all">
                            Subnets: {p.subnets.join(', ')}
                          </div>
                        )}
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        {isThisActive ? (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleStop()}
                            className="flex items-center gap-1 rounded-lg bg-rose-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-rose-500 disabled:opacity-50"
                          >
                            <Square className="h-3 w-3 fill-current" />
                            Stop
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={busy || !status?.supported || !status?.installed || chain.length === 0}
                            onClick={() => requestStartProfile(p)}
                            className="flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-emerald-500 disabled:opacity-40"
                          >
                            <Play className="h-3 w-3 fill-current" />
                            Connect
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => openEditForm(p)}
                          className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
                          title="Edit profile"
                        >
                          <Edit2 className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteProfile(p.id)}
                          className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-rose-400"
                          title="Delete profile"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Live Connection Log */}
        {status && status.logs && status.logs.length > 0 && (
          <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-3">
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setShowLogs((v) => !v)}
                className="flex items-center gap-1.5 text-xs font-medium text-slate-300 hover:text-white"
              >
                <Terminal className="h-3.5 w-3.5 text-indigo-400" />
                <span>{showLogs ? '▾' : '▸'} VPN Log ({status.logs.length})</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const txt = status.logs
                    .map((l) => `[${l.ts}] [${l.level.toUpperCase()}] ${l.message}`)
                    .join('\n');
                  navigator.clipboard?.writeText(txt).then(() => {
                    setCopiedLogs(true);
                    window.setTimeout(() => setCopiedLogs(false), 1800);
                  }).catch(() => {});
                }}
                className="rounded border border-slate-700 bg-slate-800 px-2 py-0.5 text-[10px] text-slate-300 hover:bg-slate-700 hover:text-white"
              >
                {copiedLogs ? 'Copied' : 'Copy Log'}
              </button>
            </div>
            {showLogs && (
              <div className="mt-2 max-h-52 overflow-y-auto rounded-lg border border-slate-800 bg-slate-950 p-2.5 font-mono text-[11px] leading-relaxed select-text">
                {status.logs.map((entry, i) => (
                  <div key={i} className="flex gap-2">
                    <span className="text-slate-500 shrink-0">{entry.ts}</span>
                    <span
                      className={
                        entry.level === 'error'
                          ? 'text-rose-400 break-all'
                          : entry.level === 'warn'
                          ? 'text-amber-300 break-all'
                          : entry.level === 'ok'
                          ? 'text-emerald-400 break-all'
                          : 'text-slate-300 break-all'
                      }
                    >
                      {entry.message}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </aside>
  );
}
