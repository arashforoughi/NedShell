import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  CloudDownload,
  CloudUpload,
  Code2,
  Edit2,
  FileUp,
  FolderOpen,
  HardDrive,
  KeyRound,
  Lock,
  LogOut,
  Plus,
  Radio,
  Search,
  Server,
  ShieldCheck,
  Terminal as TerminalIcon,
  Trash2,
  X,
} from 'lucide-react';
import { api } from './api';
import { BrandLogo } from './components/BrandLogo';
import { ImportConfigModal } from './components/ImportConfigModal';
import { KnownHostsModal } from './components/KnownHostsModal';
import { LoginModal } from './components/LoginModal';
import { SessionModal } from './components/SessionModal';
import { SftpDrawer } from './components/SftpDrawer';
import { SnippetsDrawer } from './components/SnippetsDrawer';
import { TerminalTab, type TerminalTabHandle } from './components/TerminalTab';
import { TunnelsDrawer } from './components/TunnelsDrawer';
import { VaultModal } from './components/VaultModal';
import type { CredentialMeta, OpenTab, Session, Snippet, TunnelItem, VaultStatus } from './types';

export default function App() {
  const [status, setStatus] = useState<VaultStatus>({
    auth_enabled: false,
    authenticated: true,
    initialized: false,
    unlocked: false,
    sync_enabled: false,
    auto_lock_minutes: 0,
  });
  const [sessions, setSessions] = useState<Session[]>([]);
  const [snippets, setSnippets] = useState<Snippet[]>([]);
  const [tunnels, setTunnels] = useState<TunnelItem[]>([]);
  const [credentials, setCredentials] = useState<CredentialMeta[]>([]);
  const [search, setSearch] = useState('');

  const [tabs, setTabs] = useState<OpenTab[]>([]);
  const [activeTabId, setActiveTabId] = useState<string | null>(null);
  const tabRefs = useRef<Record<string, TerminalTabHandle | null>>({});

  const [rightDrawer, setRightDrawer] = useState<'none' | 'sftp' | 'snippets' | 'tunnels'>('none');
  const [broadcastMode, setBroadcastMode] = useState(false);

  const [showVaultModal, setShowVaultModal] = useState(false);
  const [showKnownHosts, setShowKnownHosts] = useState(false);
  const [showImportModal, setShowImportModal] = useState(false);
  const [editingSession, setEditingSession] = useState<Session | null | undefined>(undefined);
  const [toast, setToast] = useState('');

  const notify = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(''), 3000);
  };

  const refreshAll = useCallback(async () => {
    const st = await api.getStatus();
    setStatus(st);
    if (!st.authenticated) {
      setSessions([]);
      setSnippets([]);
      setTunnels([]);
      setCredentials([]);
      setTabs([]);
      setActiveTabId(null);
      return;
    }
    const [sessRes, snipRes, tunRes] = await Promise.all([
      api.getSessions(),
      api.getSnippets(),
      api.getTunnels(),
    ]);
    setSessions(sessRes.sessions || []);
    setSnippets(snipRes || []);
    setTunnels(tunRes || []);
    if (st.unlocked) {
      const creds = await api.getCredentials();
      setCredentials(creds || []);
    } else {
      setCredentials([]);
      setTabs([]);
      setActiveTabId(null);
    }
  }, []);

  useEffect(() => {
    refreshAll();
  }, [refreshAll]);

  useEffect(() => {
    if (!status.authenticated || !status.unlocked || status.auto_lock_minutes <= 0) {
      return;
    }
    const timer = setInterval(async () => {
      try {
        const st = await api.getStatus();
        if (!st.unlocked || !st.authenticated) {
          await refreshAll();
          notify('Vault locked due to inactivity');
        }
      } catch {
        // Ignore transient network errors during poll
      }
    }, 15000);
    return () => clearInterval(timer);
  }, [status.authenticated, status.unlocked, status.auto_lock_minutes, refreshAll]);

  const openSessionTab = (session: Session) => {
    const tabId = `${session.id}_${Date.now()}`;
    setTabs((prev) => [...prev, { tabId, session }]);
    setActiveTabId(tabId);
  };

  const closeTab = (tabId: string) => {
    delete tabRefs.current[tabId];
    setTabs((prev) => {
      const next = prev.filter((t) => t.tabId !== tabId);
      if (activeTabId === tabId) {
        setActiveTabId(next[next.length - 1]?.tabId ?? null);
      }
      if (next.length < 2) {
        setBroadcastMode(false);
      }
      return next;
    });
  };

  const broadcastData = useCallback(
    (raw: string) => {
      for (const t of tabs) {
        tabRefs.current[t.tabId]?.sendRaw(raw);
      }
    },
    [tabs]
  );

  const handleRunSnippet = (command: string, autoEnter: boolean, label: string) => {
    const normalized = command.replace(/\r?\n/g, '\r');
    const payload = autoEnter ? normalized + '\r' : normalized;

    if (broadcastMode && tabs.length > 0) {
      broadcastData(payload);
      notify(`Broadcast "${label}" to ${tabs.length} tabs`);
    } else if (activeTabId) {
      tabRefs.current[activeTabId]?.sendRaw(payload);
      tabRefs.current[activeTabId]?.focus();
    }
  };

  const handleLock = async () => {
    await api.lockVault();
    setTabs([]);
    setActiveTabId(null);
    setBroadcastMode(false);
    await refreshAll();
  };

  const handleLogout = async () => {
    await api.logout();
    setTabs([]);
    setActiveTabId(null);
    setBroadcastMode(false);
    await refreshAll();
  };

  const handlePull = async () => {
    try {
      await api.syncPull();
      await refreshAll();
      notify('Pulled latest state from GitHub');
    } catch (err) {
      notify((err as Error).message);
    }
  };

  const handlePush = async () => {
    try {
      await api.syncPush();
      notify('Pushed encrypted vault & sessions to GitHub');
    } catch (err) {
      notify((err as Error).message);
    }
  };

  const groupedSessions = useMemo(() => {
    const q = search.toLowerCase();
    const filtered = sessions.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        s.host.toLowerCase().includes(q) ||
        (s.folder_id || '').toLowerCase().includes(q)
    );
    const groups: Record<string, Session[]> = {};
    for (const s of filtered) {
      const key = s.folder_id || 'General';
      (groups[key] ||= []).push(s);
    }
    return groups;
  }, [sessions, search]);

  const activeTab = tabs.find((t) => t.tabId === activeTabId) || null;
  const activeTunnelCount = tunnels.filter((t) => t.running).length;

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-[#090d16] text-slate-200">
      <aside className="flex w-72 shrink-0 flex-col border-r border-slate-800 bg-slate-900/70">
        <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
          <div className="flex items-center gap-2.5">
            <BrandLogo size={28} />
            <span className="font-semibold tracking-tight text-white">NedShell</span>
          </div>
          <div className="flex items-center gap-1">
            {status.sync_enabled && (
              <>
                <button
                  onClick={handlePull}
                  className="rounded p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
                  title="Git Pull"
                >
                  <CloudDownload className="h-4 w-4" />
                </button>
                <button
                  onClick={handlePush}
                  className="rounded p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
                  title="Git Push"
                >
                  <CloudUpload className="h-4 w-4" />
                </button>
              </>
            )}
            <button
              onClick={() => setShowKnownHosts(true)}
              className="rounded p-1.5 text-slate-400 hover:bg-slate-800 hover:text-cyan-400"
              title="Trusted SSH Hosts (known_hosts)"
            >
              <ShieldCheck className="h-4 w-4" />
            </button>
            <button
              onClick={() => setShowVaultModal(true)}
              className="rounded p-1.5 text-slate-400 hover:bg-slate-800 hover:text-indigo-400"
              title="Manage Vault Keys & Passwords"
            >
              <KeyRound className="h-4 w-4" />
            </button>
            <button
              onClick={handleLock}
              className="rounded p-1.5 text-slate-400 hover:bg-slate-800 hover:text-amber-400"
              title="Lock Vault"
            >
              <Lock className="h-4 w-4" />
            </button>
            {status.auth_enabled && (
              <button
                onClick={handleLogout}
                className="rounded p-1.5 text-slate-400 hover:bg-slate-800 hover:text-rose-400"
                title="Sign Out"
              >
                <LogOut className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>

        <div className="p-3 space-y-2 border-b border-slate-800/80">
          <div className="relative">
            <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-500" />
            <input
              placeholder="Filter servers..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full rounded-lg border border-slate-800 bg-slate-950 pl-8 pr-3 py-1.5 text-xs text-white focus:border-indigo-500 focus:outline-none"
            />
          </div>
          <div className="flex gap-2">
            <button
              onClick={() => setEditingSession(null)}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-indigo-600 py-1.5 text-xs font-medium text-white hover:bg-indigo-500"
            >
              <Plus className="h-3.5 w-3.5" /> New Server
            </button>
            <button
              onClick={() => setShowImportModal(true)}
              className="flex items-center justify-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
              title="Import OpenSSH ~/.ssh/config"
            >
              <FileUp className="h-3.5 w-3.5" /> Import
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-2 space-y-4">
          {Object.entries(groupedSessions).map(([folder, items]) => (
            <div key={folder}>
              <div className="flex items-center gap-1.5 px-2 py-1 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                <FolderOpen className="h-3.5 w-3.5" />
                <span>{folder}</span>
              </div>
              <div className="mt-1 space-y-0.5">
                {items.map((sess) => (
                  <div
                    key={sess.id}
                    className="group flex items-center justify-between rounded-lg px-2.5 py-2 hover:bg-slate-800/80 cursor-pointer"
                    onClick={() => openSessionTab(sess)}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Server className="h-4 w-4 shrink-0 text-indigo-400" />
                      <div className="truncate">
                        <div className="text-xs font-medium text-slate-200 truncate">
                          {sess.name}
                        </div>
                        <div className="text-[11px] font-mono text-slate-500 truncate">
                          {sess.username}@{sess.host}
                          {sess.jump_host_ids?.length
                            ? ` (${sess.jump_host_ids.length} hop)`
                            : ''}
                        </div>
                      </div>
                    </div>

                    <div
                      className="hidden group-hover:flex items-center gap-1"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        onClick={() => setEditingSession(sess)}
                        className="p-1 text-slate-400 hover:text-white"
                        title="Edit"
                      >
                        <Edit2 className="h-3 w-3" />
                      </button>
                      <button
                        onClick={async () => {
                          await api.deleteSession(sess.id);
                          refreshAll();
                        }}
                        className="p-1 text-slate-400 hover:text-rose-400"
                        title="Delete"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>

        {toast && (
          <div className="border-t border-slate-800 bg-slate-950 px-3 py-2 text-[11px] text-indigo-300">
            {toast}
          </div>
        )}
      </aside>

      <main className="flex flex-1 flex-col min-w-0">
        <header className="flex h-10 items-center justify-between border-b border-slate-800 bg-slate-900/40 px-2 gap-2">
          <div className="flex items-center gap-1 overflow-x-auto">
            {tabs.map((t) => {
              const active = t.tabId === activeTabId;
              return (
                <div
                  key={t.tabId}
                  onClick={() => setActiveTabId(t.tabId)}
                  className={`flex items-center gap-2 rounded-md px-3 py-1 text-xs cursor-pointer border ${
                    active || broadcastMode
                      ? broadcastMode
                        ? 'border-amber-500/50 bg-slate-800 text-white'
                        : 'border-indigo-500/40 bg-slate-800 text-white'
                      : 'border-transparent text-slate-400 hover:bg-slate-800/40'
                  }`}
                >
                  <TerminalIcon
                    className={`h-3.5 w-3.5 ${
                      broadcastMode ? 'text-amber-400' : 'text-emerald-400'
                    }`}
                  />
                  <span className="font-medium">{t.session.name}</span>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      closeTab(t.tabId);
                    }}
                    className="ml-1 text-slate-500 hover:text-white"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              );
            })}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {activeTab && tabs.length >= 2 && (
              <button
                onClick={() => setBroadcastMode((v) => !v)}
                className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs border ${
                  broadcastMode
                    ? 'border-amber-500 bg-amber-500/20 text-amber-300'
                    : 'border-slate-700 bg-slate-800/60 text-slate-300 hover:text-white'
                }`}
                title="Send keystrokes and snippets to all open tabs simultaneously"
              >
                <Radio className="h-3.5 w-3.5" />
                {broadcastMode ? `Broadcast (${tabs.length})` : 'Broadcast'}
              </button>
            )}

            <button
              onClick={() => setRightDrawer((d) => (d === 'tunnels' ? 'none' : 'tunnels'))}
              className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs border ${
                rightDrawer === 'tunnels'
                  ? 'border-cyan-500 bg-cyan-500/20 text-cyan-300'
                  : activeTunnelCount > 0
                  ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300 hover:text-white'
                  : 'border-slate-700 bg-slate-800/60 text-slate-300 hover:text-white'
              }`}
            >
              <ArrowLeftRight className="h-3.5 w-3.5" />
              {activeTunnelCount > 0 ? `Tunnels (${activeTunnelCount})` : 'Tunnels'}
            </button>

            {activeTab && (
              <>
                <button
                  onClick={() => setRightDrawer((d) => (d === 'snippets' ? 'none' : 'snippets'))}
                  className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs border ${
                    rightDrawer === 'snippets'
                      ? 'border-indigo-500 bg-indigo-500/20 text-indigo-300'
                      : 'border-slate-700 bg-slate-800/60 text-slate-300 hover:text-white'
                  }`}
                >
                  <Code2 className="h-3.5 w-3.5" /> Snippets
                </button>

                <button
                  onClick={() => setRightDrawer((d) => (d === 'sftp' ? 'none' : 'sftp'))}
                  className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs border ${
                    rightDrawer === 'sftp'
                      ? 'border-indigo-500 bg-indigo-500/20 text-indigo-300'
                      : 'border-slate-700 bg-slate-800/60 text-slate-300 hover:text-white'
                  }`}
                >
                  <HardDrive className="h-3.5 w-3.5" /> SFTP
                </button>
              </>
            )}
          </div>
        </header>

        {broadcastMode && tabs.length >= 2 && (
          <div className="flex items-center justify-between border-b border-amber-500/30 bg-amber-950/50 px-3 py-1 text-xs text-amber-200">
            <span>
              <strong>Broadcast Input Active:</strong> Keystrokes are being sent to all{' '}
              {tabs.length} open SSH tabs simultaneously.
            </span>
            <button
              onClick={() => setBroadcastMode(false)}
              className="rounded bg-amber-500/20 px-2 py-0.5 text-[11px] font-medium text-amber-200 hover:bg-amber-500/30"
            >
              Disable
            </button>
          </div>
        )}

        <div className="flex flex-1 min-h-0">
          <div className="relative flex-1 min-w-0 bg-[#090d16]">
            {tabs.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center text-slate-500 gap-3">
                <BrandLogo size={52} />
                <p className="text-sm">Select a server from the sidebar to open an SSH tab.</p>
              </div>
            ) : (
              tabs.map((t) => (
                <TerminalTab
                  key={t.tabId}
                  ref={(el) => {
                    tabRefs.current[t.tabId] = el;
                  }}
                  sessionId={t.session.id}
                  isActive={t.tabId === activeTabId}
                  broadcastMode={broadcastMode}
                  onBroadcastData={broadcastData}
                />
              ))
            )}
          </div>

          {rightDrawer === 'tunnels' && (
            <TunnelsDrawer
              sessions={sessions}
              tunnels={tunnels}
              onChanged={refreshAll}
              onClose={() => setRightDrawer('none')}
            />
          )}

          {activeTab && rightDrawer === 'sftp' && (
            <SftpDrawer sessionId={activeTab.session.id} onClose={() => setRightDrawer('none')} />
          )}

          {activeTab && rightDrawer === 'snippets' && (
            <SnippetsDrawer
              snippets={snippets}
              broadcastMode={broadcastMode}
              openTabCount={tabs.length}
              onRunCommand={handleRunSnippet}
              onChanged={refreshAll}
              onClose={() => setRightDrawer('none')}
            />
          )}
        </div>
      </main>

      {status.auth_enabled && !status.authenticated && <LoginModal onLoggedIn={refreshAll} />}

      {status.authenticated && (!status.unlocked || showVaultModal) && (
        <VaultModal
          initialized={status.initialized}
          unlocked={status.unlocked}
          credentials={credentials}
          onUnlocked={refreshAll}
          onCredentialsChanged={refreshAll}
          onClose={status.unlocked ? () => setShowVaultModal(false) : undefined}
        />
      )}

      {status.authenticated && showKnownHosts && (
        <KnownHostsModal onClose={() => setShowKnownHosts(false)} />
      )}

      {status.authenticated && showImportModal && (
        <ImportConfigModal
          credentials={credentials}
          onImported={(count) => {
            refreshAll();
            notify(`Imported ${count} SSH session(s)`);
          }}
          onClose={() => setShowImportModal(false)}
        />
      )}

      {status.authenticated && editingSession !== undefined && (
        <SessionModal
          initial={editingSession}
          allSessions={sessions}
          credentials={credentials}
          onSaved={refreshAll}
          onClose={() => setEditingSession(undefined)}
        />
      )}
    </div>
  );
}
