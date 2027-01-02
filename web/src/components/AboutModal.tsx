import { ArrowDownToLine, Check, Copy, KeyRound, Lock, RefreshCw, Shield, Sparkles, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api, type UpdateProgress } from '../api';
import { useEscapeKey } from '../hooks/usePanelDismiss';
import { BrandLogo } from './BrandLogo';

export function formatUpdateBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function formatUpdateETA(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '';
  if (seconds < 60) return `~${Math.round(seconds)}s left`;
  const m = Math.floor(seconds / 60);
  const s = Math.round(seconds % 60);
  return `~${m}m ${s}s left`;
}

export const AUTO_UPDATE_ON_LOGIN_KEY = 'nedshell_check_update_on_login';

export function loadCheckUpdateOnLogin(): boolean {
  try {
    const raw = localStorage.getItem(AUTO_UPDATE_ON_LOGIN_KEY);
    return raw === null ? true : raw === 'true';
  } catch {
    return true;
  }
}

export function saveCheckUpdateOnLogin(enabled: boolean): void {
  try {
    localStorage.setItem(AUTO_UPDATE_ON_LOGIN_KEY, String(enabled));
  } catch {
    // Ignore storage errors
  }
}

interface UpdateCheckState {
  checking: boolean;
  installing: boolean;
  latestVersion: string | null;
  tagName: string | null;
  htmlUrl: string | null;
  updateAvailable: boolean;
  statusMessage: string;
  errorMessage: string;
}

interface AboutModalProps {
  version?: string;
  updateProgress?: UpdateProgress | null;
  onStartUpdate?: () => void | Promise<void>;
  onCancelUpdate?: () => void | Promise<void>;
  onUpdateBadgeChange?: (hasUpdate: boolean) => void;
  onClose: () => void;
}

export function AboutModal({
  version = '0.9.15',
  updateProgress = null,
  onStartUpdate,
  onCancelUpdate,
  onUpdateBadgeChange,
  onClose,
}: AboutModalProps) {
  useEscapeKey(onClose, true);
  const [copiedRepo, setCopiedRepo] = useState(false);
  const [checkOnLogin, setCheckOnLogin] = useState<boolean>(() => loadCheckUpdateOnLogin());
  const [upd, setUpd] = useState<UpdateCheckState>({
    checking: false,
    installing: false,
    latestVersion: null,
    tagName: null,
    htmlUrl: null,
    updateAvailable: false,
    statusMessage: '',
    errorMessage: '',
  });

  const repoUrl = 'https://github.com/arashforoughi/NedShell';
  const openExternalLink = (e: React.MouseEvent, targetUrl: string) => {
    e.preventDefault();
    void api.openExternalURL(targetUrl).catch(() => {
      const rt = (window as unknown as { runtime?: { BrowserOpenURL?: (u: string) => void } }).runtime;
      if (rt?.BrowserOpenURL) {
        rt.BrowserOpenURL(targetUrl);
      } else {
        window.open(targetUrl, '_blank', 'noopener,noreferrer');
      }
    });
  };
  const githubProfileUrl = 'https://github.com/arashforoughi';
  const linkedinProfileUrl = 'https://www.linkedin.com/in/arashforoughi/';

  const runCheckForUpdate = async () => {
    setUpd((prev) => ({
      ...prev,
      checking: true,
      errorMessage: '',
      statusMessage: 'Checking GitHub releases...',
    }));
    try {
      const res = await api.checkForUpdate();
      setUpd((prev) => ({
        ...prev,
        checking: false,
        latestVersion: res.latest_version || null,
        tagName: res.tag_name || null,
        htmlUrl: res.html_url || `${repoUrl}/releases`,
        updateAvailable: Boolean(res.update_available),
        statusMessage: res.update_available
          ? `Update available: ${res.tag_name || `v${res.latest_version}`}`
          : `You are on the latest version (v${res.current_version || version})`,
        errorMessage: '',
      }));
      onUpdateBadgeChange?.(Boolean(res.update_available));
    } catch (err) {
      setUpd((prev) => ({
        ...prev,
        checking: false,
        statusMessage: '',
        errorMessage: (err as Error).message || 'Could not reach GitHub releases',
      }));
    }
  };

  useEffect(() => {
    if (updateProgress?.active) return;
    void runCheckForUpdate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const isBgBusy = Boolean(updateProgress?.active || upd.installing);
  const bgError = updateProgress?.phase === 'error' ? updateProgress.error || '' : '';
  const bgDoneMsg = updateProgress?.phase === 'completed' ? updateProgress.message || '' : '';
  const displayError = bgError || upd.errorMessage;
  const pct = updateProgress && updateProgress.percent >= 0 ? Math.min(100, updateProgress.percent) : null;

  const handleInstallUpdate = async () => {
    setUpd((prev) => ({ ...prev, errorMessage: '' }));
    if (onStartUpdate) {
      await onStartUpdate();
      return;
    }
    setUpd((prev) => ({
      ...prev,
      installing: true,
      errorMessage: '',
      statusMessage: 'Starting update download...',
    }));
    try {
      const res = await api.applyUpdate();
      setUpd((prev) => ({
        ...prev,
        installing: Boolean(res.relaunching || res.progress?.active),
        statusMessage: res.message || 'Downloading update in background...',
      }));
    } catch (err) {
      setUpd((prev) => ({
        ...prev,
        installing: false,
        errorMessage: (err as Error).message || 'Update failed',
      }));
    }
  };

  const toggleCheckOnLogin = (next: boolean) => {
    setCheckOnLogin(next);
    saveCheckUpdateOnLogin(next);
  };

  const copyRepoUrl = async () => {
    try {
      await navigator.clipboard.writeText(repoUrl);
      setCopiedRepo(true);
      setTimeout(() => setCopiedRepo(false), 1800);
    } catch {
      // Ignore clipboard permission errors
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 backdrop-blur-md p-4"
      data-modal-backdrop="true"
      onMouseDown={onClose}
    >
      <div
        className="relative w-full max-w-xl overflow-hidden rounded-2xl border border-slate-800/90 bg-slate-900 shadow-[0_24px_70px_rgba(0,0,0,0.85)]"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-24 left-1/2 h-48 w-96 -translate-x-1/2 rounded-full bg-gradient-to-r from-purple-500/22 via-indigo-500/15 to-cyan-500/15 blur-3xl"
        />

        <button
          type="button"
          onClick={onClose}
          className="absolute top-4 right-4 z-10 rounded-lg border border-slate-800 bg-slate-950/70 p-1.5 text-slate-400 transition-colors hover:border-slate-700 hover:text-white"
          title="Close (Esc)"
          aria-label="Close About NedShell"
        >
          <X className="h-4 w-4" />
        </button>

        {/* Hero Section */}
        <div className="relative border-b border-slate-800/80 px-6 py-5">
          <div className="flex flex-col sm:flex-row sm:items-center gap-4 pr-8">
            <div className="relative flex shrink-0 items-center justify-center drop-shadow-[0_6px_22px_rgba(168,85,247,0.3)]">
              <BrandLogo size={78} animated />
            </div>

            <div className="min-w-0 flex-1 space-y-2.5">
              {/* Row 1: Brand & Version */}
              <div className="flex flex-wrap items-center gap-2.5">
                <h2 className="text-3xl font-extrabold tracking-tight text-white leading-none">
                  Ned
                  <span className="bg-gradient-to-r from-cyan-400 via-sky-400 to-indigo-400 bg-clip-text text-transparent">
                    Shell
                  </span>
                </h2>
                <span className="rounded-full border border-purple-400/35 bg-purple-500/12 px-2.5 py-0.5 font-mono text-xs font-bold text-purple-200">
                  v{version}
                </span>
              </div>

              {/* Row 2: Compact Update Status + Auto-Check Toggle */}
              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  disabled={upd.checking || isBgBusy}
                  onClick={() => void runCheckForUpdate()}
                  title="Click to check GitHub for the latest release"
                  className="group inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-slate-700/80 bg-slate-800/75 px-3 py-1 text-xs font-medium text-slate-200 transition-all hover:border-purple-400/45 hover:bg-slate-800 hover:text-white active:scale-[0.98] disabled:cursor-default disabled:opacity-60"
                >
                  {upd.checking || isBgBusy ? (
                    <RefreshCw className="h-3.5 w-3.5 animate-spin text-cyan-400" />
                  ) : upd.updateAvailable ? (
                    <span className="h-2 w-2 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.8)]" />
                  ) : upd.errorMessage ? (
                    <span className="h-2 w-2 rounded-full bg-rose-400" />
                  ) : (
                    <Check className="h-3.5 w-3.5 text-emerald-400" />
                  )}
                  <span>
                    {isBgBusy
                      ? updateProgress?.phase === 'downloading' && pct !== null
                        ? `Downloading ${pct}%`
                        : updateProgress?.phase === 'relaunching'
                        ? 'Relaunching...'
                        : 'Installing...'
                      : upd.checking
                      ? 'Checking...'
                      : upd.updateAvailable
                      ? `Update ${upd.tagName || `v${upd.latestVersion}`}`
                      : upd.errorMessage
                      ? 'Retry check'
                      : 'Up to date'}
                  </span>
                  {!upd.checking && !isBgBusy && (
                    <RefreshCw className="ml-0.5 h-3 w-3 text-slate-400 transition-transform duration-300 group-hover:rotate-180 group-hover:text-cyan-300" />
                  )}
                </button>

                <label
                  className="inline-flex cursor-pointer items-center gap-2 rounded-full border border-slate-800/90 bg-slate-950/45 px-2.5 py-1 text-xs text-slate-400 transition-colors hover:border-slate-700 hover:text-slate-200 select-none"
                  title="Always check for latest version on login"
                >
                  <input
                    type="checkbox"
                    checked={checkOnLogin}
                    onChange={(e) => toggleCheckOnLogin(e.target.checked)}
                    className="sr-only"
                  />
                  <span
                    aria-hidden="true"
                    className={`relative inline-flex h-4 w-7 shrink-0 items-center rounded-full transition-colors ${
                      checkOnLogin ? 'bg-purple-500/85' : 'bg-slate-700'
                    }`}
                  >
                    <span
                      className={`inline-block h-3 w-3 transform rounded-full bg-white shadow transition-transform ${
                        checkOnLogin ? 'translate-x-3.5' : 'translate-x-0.5'
                      }`}
                    />
                  </span>
                  <span>Auto-check</span>
                </label>
              </div>

              {/* Conditional Update / Live Background Progress Bar */}
              {(upd.updateAvailable || displayError || bgDoneMsg || updateProgress?.active || (upd.installing && upd.statusMessage)) && (
                <div className="space-y-2 pt-0.5">
                  {upd.updateAvailable && !isBgBusy && (
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handleInstallUpdate()}
                        className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-emerald-500/45 bg-emerald-500/18 px-3 py-1 text-xs font-semibold text-emerald-200 transition-colors hover:bg-emerald-500/28"
                      >
                        <ArrowDownToLine className="h-3.5 w-3.5 text-emerald-300" />
                        <span>{`Install ${upd.tagName || `v${upd.latestVersion}`}`}</span>
                      </button>
                      {upd.htmlUrl && (
                        <a
                          href={upd.htmlUrl}
                          onClick={(e) => openExternalLink(e, upd.htmlUrl!)}
                          className="text-xs font-medium text-cyan-300 hover:text-cyan-200 hover:underline"
                        >
                          Release notes
                        </a>
                      )}
                    </div>
                  )}

                  {updateProgress?.active && (
                    <div className="rounded-xl border border-cyan-500/30 bg-slate-950/75 p-2.5 space-y-1.5">
                      <div className="flex items-center justify-between gap-2 text-[11px]">
                        <span className="font-medium text-cyan-200 truncate">
                          {updateProgress.phase === 'checking' && 'Preparing download...'}
                          {updateProgress.phase === 'downloading' &&
                            `Downloading ${updateProgress.asset_name || updateProgress.tag_name || 'update'}`}
                          {updateProgress.phase === 'installing' &&
                            (updateProgress.message || 'Installing update...')}
                          {updateProgress.phase === 'relaunching' &&
                            (updateProgress.message || 'Relaunching NedShell...')}
                        </span>
                        <span className="font-mono font-semibold text-cyan-300 shrink-0">
                          {updateProgress.phase === 'downloading'
                            ? pct !== null
                              ? `${pct}%`
                              : '...'
                            : '100%'}
                        </span>
                      </div>

                      <div className="h-2 w-full overflow-hidden rounded-full bg-slate-800/90">
                        {updateProgress.phase === 'downloading' && pct === null ? (
                          <div className="h-full w-1/3 animate-pulse rounded-full bg-gradient-to-r from-cyan-500 via-sky-400 to-emerald-400" />
                        ) : (
                          <div
                            className="h-full rounded-full bg-gradient-to-r from-cyan-500 via-sky-400 to-emerald-400 transition-[width] duration-200 ease-out"
                            style={{
                              width: `${updateProgress.phase === 'checking' ? 8 : pct ?? 100}%`,
                            }}
                          />
                        )}
                      </div>

                      <div className="flex items-center justify-between gap-2 text-[10px] text-slate-400">
                        <span className="font-mono truncate">
                          {updateProgress.phase === 'downloading' ? (
                            <>
                              {formatUpdateBytes(updateProgress.downloaded_bytes)}
                              {updateProgress.total_bytes > 0
                                ? ` / ${formatUpdateBytes(updateProgress.total_bytes)}`
                                : ''}
                              {updateProgress.speed_bps > 0
                                ? ` • ${formatUpdateBytes(updateProgress.speed_bps)}/s`
                                : ''}
                              {updateProgress.eta_seconds > 0
                                ? ` • ${formatUpdateETA(updateProgress.eta_seconds)}`
                                : ''}
                            </>
                          ) : (
                            'Safe to close — runs in the background'
                          )}
                        </span>
                        <div className="flex items-center gap-2 shrink-0">
                          {updateProgress.phase === 'downloading' && (
                            <span className="hidden sm:inline text-slate-500">
                              Runs in background
                            </span>
                          )}
                          {updateProgress.phase === 'downloading' && onCancelUpdate && (
                            <button
                              type="button"
                              onClick={() => void onCancelUpdate()}
                              className="cursor-pointer rounded border border-slate-700 bg-slate-800/80 px-1.5 py-0.5 text-[10px] font-medium text-slate-300 hover:border-rose-500/50 hover:text-rose-200"
                            >
                              Cancel
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  )}

                  {!updateProgress?.active && bgDoneMsg && (
                    <span className="block text-xs text-emerald-300">{bgDoneMsg}</span>
                  )}
                  {!updateProgress?.active && upd.installing && upd.statusMessage && (
                    <span className="block text-xs text-cyan-300">{upd.statusMessage}</span>
                  )}
                  {displayError && (
                    <span className="block text-xs text-rose-400">{displayError}</span>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Core Capabilities Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 px-6 py-4 bg-slate-950/35 border-b border-slate-800/80">
          <div className="flex items-start gap-2.5 rounded-xl border border-slate-800/80 bg-slate-900/75 p-3">
            <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-cyan-500/25 bg-cyan-500/10 text-cyan-300">
              <Shield className="h-3.5 w-3.5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-xs font-semibold text-slate-100">Zero-Knowledge Vault</h3>
              <p className="mt-0.5 text-[11px] leading-snug text-slate-400">
                Argon2id key derivation + AES-256-GCM encryption with session-preserving lock.
              </p>
            </div>
          </div>

          <div className="flex items-start gap-2.5 rounded-xl border border-slate-800/80 bg-slate-900/75 p-3">
            <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-indigo-500/25 bg-indigo-500/10 text-indigo-300">
              <KeyRound className="h-3.5 w-3.5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-xs font-semibold text-slate-100">Multi-Hop &amp; Tunnels</h3>
              <p className="mt-0.5 text-[11px] leading-snug text-slate-400">
                Bastion jump chains and supervised Local, Remote, and SOCKS5 port forwarding.
              </p>
            </div>
          </div>

          <div className="flex items-start gap-2.5 rounded-xl border border-slate-800/80 bg-slate-900/75 p-3">
            <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-sky-500/25 bg-sky-500/10 text-sky-300">
              <Sparkles className="h-3.5 w-3.5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-xs font-semibold text-slate-100">Multi-Pane Workspace</h3>
              <p className="mt-0.5 text-[11px] leading-snug text-slate-400">
                Split-pane xterm.js terminals, SFTP file manager, noVNC/RDP, and session replay.
              </p>
            </div>
          </div>

          <div className="flex items-start gap-2.5 rounded-xl border border-slate-800/80 bg-slate-900/75 p-3">
            <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-emerald-500/25 bg-emerald-500/10 text-emerald-300">
              <Lock className="h-3.5 w-3.5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-xs font-semibold text-slate-100">Encrypted Cloud Sync</h3>
              <p className="mt-0.5 text-[11px] leading-snug text-slate-400">
                Portable encrypted backup &amp; sync across Git, Amazon S3, and Google Drive.
              </p>
            </div>
          </div>
        </div>

        {/* Creator / Powered By Section */}
        <div className="px-6 py-5 space-y-4">
          <div className="rounded-xl border border-indigo-500/25 bg-gradient-to-br from-slate-950/95 via-slate-900/95 to-indigo-950/35 p-4 shadow-inner">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
              <div className="min-w-0">
                <div className="text-[10px] font-bold uppercase tracking-[0.18em] text-cyan-400">
                  Powered by
                </div>
                <div className="mt-1 text-lg font-extrabold tracking-tight text-white">
                  Arash Foroughi
                </div>
                <div className="mt-0.5 text-xs text-slate-300">
                  Cloud DevOps &amp; Infrastructure Engineer
                </div>
                <div className="text-[11px] font-medium text-indigo-300/90">
                  Creator of NedShell
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-2 sm:self-center">
                <a
                  href={githubProfileUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(e) => openExternalLink(e, githubProfileUrl)}
                  className="inline-flex items-center gap-2 rounded-lg border border-slate-700/90 bg-slate-950/90 px-3.5 py-2 text-xs font-semibold text-slate-100 shadow-sm transition-all hover:border-cyan-400/60 hover:bg-slate-800 hover:text-white"
                  title="Arash Foroughi on GitHub"
                >
                  <svg viewBox="0 0 24 24" className="h-4 w-4 fill-current text-slate-200" aria-hidden="true">
                    <path
                      fillRule="evenodd"
                      clipRule="evenodd"
                      d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0112 6.844c.85.004 1.705.115 2.504.337 1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 0022 12.017C22 6.484 17.522 2 12 2z"
                    />
                  </svg>
                  <span>GitHub</span>
                </a>

                <a
                  href={linkedinProfileUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(e) => openExternalLink(e, linkedinProfileUrl)}
                  className="inline-flex items-center gap-2 rounded-lg border border-sky-500/40 bg-sky-500/15 px-3.5 py-2 text-xs font-semibold text-sky-200 shadow-sm transition-all hover:border-sky-400/70 hover:bg-sky-500/25 hover:text-white"
                  title="Arash Foroughi on LinkedIn"
                >
                  <svg viewBox="0 0 24 24" className="h-4 w-4 fill-current text-sky-400" aria-hidden="true">
                    <path d="M19 3a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h14m-.5 15.5v-5.3a3.26 3.26 0 0 0-3.26-3.26c-.85 0-1.84.52-2.28 1.3v-1.11h-2.79v8.37h2.79v-4.93c0-.77.62-1.4 1.39-1.4a1.4 1.4 0 0 1 1.4 1.4v4.93h2.75M6.88 8.56a1.68 1.68 0 0 0 1.68-1.68c0-.93-.75-1.69-1.68-1.69a1.69 1.69 0 0 0-1.69 1.69c0 .93.76 1.68 1.69 1.68m1.39 9.94v-8.37H5.5v8.37h2.77z" />
                  </svg>
                  <span>LinkedIn</span>
                </a>
              </div>
            </div>

            {/* Project Repository Bar */}
            <div className="mt-3.5 flex items-center justify-between gap-2 rounded-lg border border-slate-800/90 bg-slate-950/75 px-3 py-2">
              <a
                href={repoUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(e) => openExternalLink(e, repoUrl)}
                className="truncate font-mono text-[11px] text-cyan-300/90 hover:text-cyan-200 hover:underline transition-colors"
              >
                github.com/arashforoughi/NedShell
              </a>
              <button
                type="button"
                onClick={() => void copyRepoUrl()}
                className="inline-flex shrink-0 items-center gap-1 rounded border border-slate-700/80 bg-slate-900 px-2 py-0.5 text-[11px] text-slate-300 hover:border-cyan-500/50 hover:text-white"
                title="Copy repository URL"
              >
                {copiedRepo ? (
                  <>
                    <Check className="h-3 w-3 text-emerald-400" />
                    <span className="text-emerald-300">Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3 w-3" />
                    <span>Copy</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Footer */}
          <div className="flex items-center justify-between text-[11px] text-slate-500">
            <span>© {new Date().getFullYear()} Arash Foroughi</span>
            <span>
              Press{' '}
              <kbd className="rounded border border-slate-700 bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
                Esc
              </kbd>{' '}
              to close
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
