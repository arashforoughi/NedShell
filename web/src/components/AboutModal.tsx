import { ArrowDownToLine, BellRing, Check, Copy, KeyRound, Lock, RefreshCw, Shield, Sparkles, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api } from '../api';
import { useEscapeKey } from '../hooks/usePanelDismiss';
import { BrandLogo } from './BrandLogo';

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
  onUpdateBadgeChange?: (hasUpdate: boolean) => void;
  onClose: () => void;
}

export function AboutModal({
  version = '0.8.6',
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
    void runCheckForUpdate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleInstallUpdate = async () => {
    setUpd((prev) => ({
      ...prev,
      installing: true,
      errorMessage: '',
      statusMessage: 'Fetching latest release...',
    }));
    try {
      const res = await api.applyUpdate();
      setUpd((prev) => ({
        ...prev,
        installing: false,
        updateAvailable: false,
        statusMessage: res.download_path
          ? `Downloaded ${res.asset_name || 'update'} to ${res.download_path} and opened release page.`
          : `Opened release ${res.tag_name || ''} in browser.`,
      }));
      onUpdateBadgeChange?.(false);
    } catch (err) {
      setUpd((prev) => ({
        ...prev,
        installing: false,
        errorMessage: (err as Error).message || 'Update download failed',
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
          className="pointer-events-none absolute -top-24 left-1/2 h-48 w-96 -translate-x-1/2 rounded-full bg-gradient-to-r from-cyan-500/20 via-sky-500/15 to-indigo-500/20 blur-3xl"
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
        <div className="relative px-6 pt-7 pb-5 border-b border-slate-800/80">
          <div className="flex flex-col sm:flex-row sm:items-center gap-4">
            <div className="relative flex shrink-0 items-center justify-center drop-shadow-[0_6px_22px_rgba(44,230,245,0.2)]">
              <BrandLogo size={88} animated />
            </div>

            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-2xl font-extrabold tracking-tight text-white">
                  Ned
                  <span className="bg-gradient-to-r from-cyan-400 via-sky-400 to-indigo-400 bg-clip-text text-transparent">
                    Shell
                  </span>
                </h2>
                <span className="rounded-full border border-cyan-500/30 bg-cyan-500/10 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-cyan-300">
                  v{version}
                </span>

                <button
                  type="button"
                  disabled={upd.checking}
                  onClick={() => void runCheckForUpdate()}
                  className="inline-flex items-center gap-1 rounded-full border border-slate-700 bg-slate-800/90 px-2.5 py-0.5 text-[11px] font-semibold text-slate-200 hover:border-cyan-500/50 hover:text-cyan-200 transition-colors disabled:opacity-50"
                  title="Check GitHub for the latest release"
                >
                  <RefreshCw className={`h-3 w-3 ${upd.checking ? 'animate-spin text-cyan-400' : 'text-cyan-400'}`} />
                  <span>{upd.checking ? 'Checking...' : 'Check for Updates'}</span>
                </button>

                {upd.updateAvailable && (
                  <button
                    type="button"
                    disabled={upd.installing}
                    onClick={() => void handleInstallUpdate()}
                    className="inline-flex items-center gap-1 rounded-full border border-emerald-500/50 bg-emerald-500/20 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-200 hover:bg-emerald-500/30 transition-colors disabled:opacity-50"
                  >
                    <ArrowDownToLine className="h-3 w-3 text-emerald-300" />
                    <span>{upd.installing ? 'Updating...' : `Update to ${upd.tagName || `v${upd.latestVersion}`}`}</span>
                  </button>
                )}
              </div>

              <p className="mt-1.5 text-xs leading-relaxed text-slate-300">
                Self-hosted Web SSH, VNC/RDP, SFTP, and Port-Forwarding Workspace backed by a
                zero-knowledge encrypted credential vault.
              </p>

              {(upd.statusMessage || upd.errorMessage) && (
                <p
                  className={`mt-1.5 text-[11px] font-medium ${
                    upd.errorMessage
                      ? 'text-rose-400'
                      : upd.updateAvailable
                      ? 'text-emerald-300'
                      : 'text-cyan-300/90'
                  }`}
                >
                  {upd.errorMessage || upd.statusMessage}
                </p>
              )}

              <label className="mt-2.5 inline-flex items-center gap-2 text-[11px] text-slate-300 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={checkOnLogin}
                  onChange={(e) => toggleCheckOnLogin(e.target.checked)}
                  className="rounded border-slate-700 bg-slate-950 text-indigo-500"
                />
                <BellRing className="h-3.5 w-3.5 text-amber-400" />
                <span>Always check for latest version on login &amp; show &ldquo;1&rdquo; badge on logo</span>
              </label>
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
                  onClick={(e) => {
                    const rt = (window as unknown as { runtime?: { BrowserOpenURL?: (u: string) => void } }).runtime;
                    if (rt?.BrowserOpenURL) {
                      e.preventDefault();
                      rt.BrowserOpenURL(githubProfileUrl);
                    }
                  }}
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
                  onClick={(e) => {
                    const rt = (window as unknown as { runtime?: { BrowserOpenURL?: (u: string) => void } }).runtime;
                    if (rt?.BrowserOpenURL) {
                      e.preventDefault();
                      rt.BrowserOpenURL(linkedinProfileUrl);
                    }
                  }}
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
                onClick={(e) => {
                  const rt = (window as unknown as { runtime?: { BrowserOpenURL?: (u: string) => void } }).runtime;
                  if (rt?.BrowserOpenURL) {
                    e.preventDefault();
                    rt.BrowserOpenURL(repoUrl);
                  }
                }}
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
