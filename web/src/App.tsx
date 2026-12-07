import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import {
  Activity,
  ArrowLeftRight,
  ChevronDown,
  ChevronRight,
  Circle,
  CloudCog,
  CloudDownload,
  CloudUpload,
  Code2,
  Columns,
  Command,
  Download,
  Edit2,
  FileText,
  FileUp,
  Folder,
  FolderOpen,
  HardDrive,
  KeyRound,
  LayoutGrid,
  Lock,
  LogOut,
  Palette,
  Play,
  Plus,
  Radio,
  Rows,
  Search,
  Server,
  ShieldCheck,
  Square,
  Terminal as TerminalIcon,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import { api } from './api';
import { BrandLogo } from './components/BrandLogo';
import { CommandPaletteModal, type PaletteAction } from './components/CommandPaletteModal';
import { ImportConfigModal } from './components/ImportConfigModal';
import { KnownHostsModal } from './components/KnownHostsModal';
import { LoginModal } from './components/LoginModal';
import { QuickConnectModal } from './components/QuickConnectModal';
import { SessionModal } from './components/SessionModal';
import { SessionReplayModal } from './components/SessionReplayModal';
import { SftpDrawer } from './components/SftpDrawer';
import { SnippetsDrawer } from './components/SnippetsDrawer';
import { StorageSettingsModal } from './components/StorageSettingsModal';
import { TerminalAppearancePopover } from './components/TerminalAppearancePopover';
import { TerminalTab, type TerminalTabHandle } from './components/TerminalTab';
import { TunnelsDrawer } from './components/TunnelsDrawer';
import { VaultModal } from './components/VaultModal';
import { formatDuration } from './sessionRecorder';
import {
  loadTerminalSettings,
  saveTerminalSettings,
  type TerminalSettings,
} from './terminalConfig';
import type { CredentialMeta, OpenTab, Session, Snippet, TunnelItem, VaultStatus } from './types';

const COLLAPSED_FOLDERS_KEY = 'nedshell_collapsed_folders';
const TELEMETRY_ENABLED_KEY = 'nedshell_telemetry_enabled';

type LayoutMode = 'single' | 'cols' | 'rows' | 'grid';

interface TabRecordingState {
  isRecording: boolean;
  hasRecording: boolean;
  startedAtMs: number | null;
}

function maxPanesForLayout(mode: LayoutMode): number {
  if (mode === 'single') return 1;
  if (mode === 'grid') return 4;
  return 2;
}

function getSlotStyle(
  mode: LayoutMode,
  slotIndex: number,
  colSplitPct: number,
  rowSplitPct: number
): CSSProperties {
  if (mode === 'single') {
    return { position: 'absolute', inset: 0 };
  }
  if (mode === 'cols') {
    return slotIndex === 0
      ? {
          position: 'absolute',
          top: 0,
          bottom: 0,
          left: 0,
          width: `calc(${colSplitPct}% - 3px)`,
        }
      : {
          position: 'absolute',
          top: 0,
          bottom: 0,
          right: 0,
          width: `calc(${100 - colSplitPct}% - 3px)`,
        };
  }
  if (mode === 'rows') {
    return slotIndex === 0
      ? {
          position: 'absolute',
          left: 0,
          right: 0,
          top: 0,
          height: `calc(${rowSplitPct}% - 3px)`,
        }
      : {
          position: 'absolute',
          left: 0,
          right: 0,
          bottom: 0,
          height: `calc(${100 - rowSplitPct}% - 3px)`,
        };
  }

  const isLeft = slotIndex === 0 || slotIndex === 2;
  const isTop = slotIndex === 0 || slotIndex === 1;
  return {
    position: 'absolute',
    ...(isTop ? { top: 0 } : { bottom: 0 }),
    ...(isLeft ? { left: 0 } : { right: 0 }),
    width: `calc(${isLeft ? colSplitPct : 100 - colSplitPct}% - 3px)`,
    height: `calc(${isTop ? rowSplitPct : 100 - rowSplitPct}% - 3px)`,
  };
}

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

  const [terminalSettings, setTerminalSettings] = useState<TerminalSettings>(loadTerminalSettings);
  const [showAppearanceModal, setShowAppearanceModal] = useState(false);

  const [telemetryEnabled, setTelemetryEnabled] = useState<boolean>(() => {
    try {
      const raw = localStorage.getItem(TELEMETRY_ENABLED_KEY);
      return raw === null ? true : raw === 'true';
    } catch {
      return true;
    }
  });

  const [collapsedFolders, setCollapsedFolders] = useState<Record<string, boolean>>(() => {
    try {
      const raw = localStorage.getItem(COLLAPSED_FOLDERS_KEY);
      return raw ? (JSON.parse(raw) as Record<string, boolean>) : {};
    } catch {
      return {};
    }
  });

  const [tabs, setTabs] = useState<OpenTab[]>([]);
  const [activeTabId, setActiveTabId] = useState<string | null>(null);
  const [layoutMode, setLayoutMode] = useState<LayoutMode>('single');
  const [paneTabIds, setPaneTabIds] = useState<string[]>([]);
  const [colSplitPct, setColSplitPct] = useState(50);
  const [rowSplitPct, setRowSplitPct] = useState(50);

  const [recordingByTab, setRecordingByTab] = useState<Record<string, TabRecordingState>>({});
  const [nowMs, setNowMs] = useState<number>(() => performance.now());
  const [replayModal, setReplayModal] = useState<{ castData: string | null; title: string } | null>(null);

  const workspaceRef = useRef<HTMLDivElement | null>(null);
  const tabRefs = useRef<Record<string, TerminalTabHandle | null>>({});

  const [rightDrawer, setRightDrawer] = useState<'none' | 'sftp' | 'snippets' | 'tunnels'>('none');
  const [broadcastMode, setBroadcastMode] = useState(false);

  const [showPalette, setShowPalette] = useState(false);
  const [quickConnectPrefill, setQuickConnectPrefill] = useState<string | null>(null);
  const [showStorageModal, setShowStorageModal] = useState(false);
  const [showVaultModal, setShowVaultModal] = useState(false);
  const [showKnownHosts, setShowKnownHosts] = useState(false);
  const [showImportModal, setShowImportModal] = useState(false);
  const [editingSession, setEditingSession] = useState<Session | null | undefined>(undefined);
  const [toast, setToast] = useState('');

  const notify = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(''), 3000);
  };

  // Tick 1-second timer only while at least one tab is actively recording
  const anyTabRecording = useMemo(
    () => Object.values(recordingByTab).some((r) => r.isRecording),
    [recordingByTab]
  );

  useEffect(() => {
    if (!anyTabRecording) return;
    setNowMs(performance.now());
    const id = setInterval(() => setNowMs(performance.now()), 1000);
    return () => clearInterval(id);
  }, [anyTabRecording]);

  useEffect(() => {
    const onGlobalKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') {
        if (!status.authenticated || !status.unlocked) return;
        e.preventDefault();
        e.stopPropagation();
        setShowPalette((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onGlobalKeyDown, true);
    return () => window.removeEventListener('keydown', onGlobalKeyDown, true);
  }, [status.authenticated, status.unlocked]);

  const handleSettingsChange = (next: TerminalSettings) => {
    setTerminalSettings(next);
    saveTerminalSettings(next);
  };

  const toggleTelemetry = () => {
    setTelemetryEnabled((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(TELEMETRY_ENABLED_KEY, String(next));
      } catch {
        // Ignore storage quota errors
      }
      return next;
    });
  };

  const toggleFolder = (folder: string) => {
    setCollapsedFolders((prev) => {
      const next = { ...prev, [folder]: !prev[folder] };
      try {
        localStorage.setItem(COLLAPSED_FOLDERS_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage quota errors
      }
      return next;
    });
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
      setRecordingByTab({});
      setActiveTabId(null);
      setPaneTabIds([]);
      setLayoutMode('single');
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
      setRecordingByTab({});
      setActiveTabId(null);
      setPaneTabIds([]);
      setLayoutMode('single');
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

  const changeLayoutMode = (nextMode: LayoutMode) => {
    setLayoutMode(nextMode);
    if (nextMode === 'single') {
      if (activeTabId) {
        setPaneTabIds([activeTabId]);
      }
      return;
    }

    const cap = maxPanesForLayout(nextMode);
    setPaneTabIds((prev) => {
      const valid = prev.filter((id) => tabs.some((t) => t.tabId === id));
      const seeded =
        activeTabId && !valid.includes(activeTabId)
          ? [activeTabId, ...valid]
          : valid.length > 0
          ? valid
          : activeTabId
          ? [activeTabId]
          : [];

      const filled = [...seeded];
      for (const t of tabs) {
        if (filled.length >= cap) break;
        if (!filled.includes(t.tabId)) {
          filled.push(t.tabId);
        }
      }
      return filled.slice(0, cap);
    });
  };

  const selectTab = (tabId: string) => {
    setActiveTabId(tabId);
    if (layoutMode === 'single') {
      setPaneTabIds([tabId]);
      return;
    }
    const cap = maxPanesForLayout(layoutMode);
    setPaneTabIds((prev) => {
      if (prev.includes(tabId)) return prev;
      if (prev.length < cap) return [...prev, tabId];
      const idx = activeTabId ? prev.indexOf(activeTabId) : -1;
      const next = [...prev];
      if (idx !== -1) {
        next[idx] = tabId;
      } else {
        next[next.length - 1] = tabId;
      }
      return next;
    });
  };

  const openSessionTab = (session: Session) => {
    const tabId = `${session.id}_${Date.now()}`;
    setTabs((prev) => [...prev, { tabId, session }]);
    setActiveTabId(tabId);

    if (layoutMode === 'single') {
      setPaneTabIds([tabId]);
      return;
    }

    const cap = maxPanesForLayout(layoutMode);
    setPaneTabIds((prev) => {
      if (prev.length < cap) {
        return [...prev, tabId];
      }
      const idx = activeTabId ? prev.indexOf(activeTabId) : -1;
      const next = [...prev];
      if (idx !== -1) {
        next[idx] = tabId;
      } else {
        next[next.length - 1] = tabId;
      }
      return next;
    });
  };

  const removePaneFromSplit = (tabId: string) => {
    setPaneTabIds((prev) => {
      const next = prev.filter((id) => id !== tabId);
      if (next.length <= 1) {
        setLayoutMode('single');
        if (next[0]) setActiveTabId(next[0]);
      } else if (activeTabId === tabId) {
        setActiveTabId(next[0]);
      }
      return next;
    });
  };

  const maximizePane = (tabId: string) => {
    setActiveTabId(tabId);
    setPaneTabIds([tabId]);
    setLayoutMode('single');
  };

  const closeTab = (tabId: string) => {
    delete tabRefs.current[tabId];
    setRecordingByTab((prev) => {
      const next = { ...prev };
      delete next[tabId];
      return next;
    });
    setTabs((prev) => {
      const next = prev.filter((t) => t.tabId !== tabId);
      if (activeTabId === tabId) {
        setActiveTabId(next[next.length - 1]?.tabId ?? null);
      }
      if (next.length < 2) {
        setBroadcastMode(false);
        setLayoutMode('single');
      }
      return next;
    });
    setPaneTabIds((prev) => {
      const next = prev.filter((id) => id !== tabId);
      if (next.length <= 1) {
        setLayoutMode('single');
      }
      return next;
    });
  };

  const startResizeDrag = (axis: 'col' | 'row', e: React.MouseEvent) => {
    e.preventDefault();
    document.body.style.cursor = axis === 'col' ? 'col-resize' : 'row-resize';
    document.body.style.userSelect = 'none';

    const onMove = (ev: MouseEvent) => {
      if (!workspaceRef.current) return;
      const rect = workspaceRef.current.getBoundingClientRect();
      if (axis === 'col' && rect.width > 0) {
        const pct = ((ev.clientX - rect.left) / rect.width) * 100;
        setColSplitPct(Math.min(80, Math.max(20, Math.round(pct * 10) / 10)));
      } else if (axis === 'row' && rect.height > 0) {
        const pct = ((ev.clientY - rect.top) / rect.height) * 100;
        setRowSplitPct(Math.min(80, Math.max(20, Math.round(pct * 10) / 10)));
      }
    };

    const onUp = () => {
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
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

  const handleToggleTunnel = async (tun: TunnelItem) => {
    try {
      if (tun.running) {
        await api.stopTunnel(tun.id);
        notify(`Stopped tunnel "${tun.name}"`);
      } else {
        await api.startTunnel(tun.id);
        notify(`Started tunnel "${tun.name}"`);
      }
      await refreshAll();
    } catch (err) {
      notify((err as Error).message);
    }
  };

  const handleLock = async () => {
    await api.lockVault();
    setTabs([]);
    setRecordingByTab({});
    setActiveTabId(null);
    setPaneTabIds([]);
    setLayoutMode('single');
    setBroadcastMode(false);
    await refreshAll();
  };

  const handleLogout = async () => {
    const redirectTarget =
      status.auth_mode === 'proxy' && status.proxy_logout_url ? status.proxy_logout_url : '';
    await api.logout();
    setTabs([]);
    setRecordingByTab({});
    setActiveTabId(null);
    setPaneTabIds([]);
    setLayoutMode('single');
    setBroadcastMode(false);
    if (redirectTarget) {
      window.location.href = redirectTarget;
      return;
    }
    await refreshAll();
  };

  const handlePull = async () => {
    try {
      await api.syncPull();
      await refreshAll();
      notify('Pulled latest state from remote storage');
    } catch (err) {
      notify((err as Error).message);
    }
  };

  const handlePush = async () => {
    try {
      await api.syncPush();
      notify('Pushed encrypted vault & sessions to remote storage');
    } catch (err) {
      notify((err as Error).message);
    }
  };

  const activeTab = tabs.find((t) => t.tabId === activeTabId) || null;
  const activeRec = activeTab ? recordingByTab[activeTab.tabId] : undefined;

  const paletteActions = useMemo<PaletteAction[]>(() => {
    const list: PaletteAction[] = [
      {
        id: 'open-replay-modal',
        label: 'Open Session Replay Player (.cast)',
        subtitle: 'Replay a downloaded Asciinema .cast recording file in browser',
        keywords: 'asciinema play video cast replay',
        onSelect: () => setReplayModal({ castData: null, title: 'Session Replay' }),
      },
      {
        id: 'new-server',
        label: 'New Server Session',
        subtitle: 'Add a permanent server to sessions.json',
        keywords: 'create host add',
        onSelect: () => setEditingSession(null),
      },
      {
        id: 'storage-settings',
        label: 'Storage & Sync Location (Git / S3 / WebDAV)',
        subtitle: 'Configure where sessions and encrypted vault are synced',
        keywords: 'github s3 bucket google drive webdav backup',
        onSelect: () => setShowStorageModal(true),
      },
      {
        id: 'import-ssh',
        label: 'Import OpenSSH ~/.ssh/config',
        subtitle: 'Parse hosts, IdentityFiles, and ProxyJump chains',
        keywords: 'ssh config upload',
        onSelect: () => setShowImportModal(true),
      },
      {
        id: 'appearance',
        label: 'Terminal Themes & Font Settings',
        subtitle: 'Switch Deep Slate, Tokyo Night, Dracula, Nord, or Gruvbox',
        keywords: 'theme color font cursor',
        onSelect: () => setShowAppearanceModal(true),
      },
      {
        id: 'toggle-stats',
        label: telemetryEnabled ? 'Hide Host Telemetry Footer' : 'Show Host Telemetry Footer',
        subtitle: 'Toggle 5-second CPU, RAM, disk, and uptime bar',
        keywords: 'stats cpu memory',
        onSelect: toggleTelemetry,
      },
      {
        id: 'vault-modal',
        label: 'Manage Vault Keys & Passwords',
        subtitle: 'Add or remove encrypted SSH keys and passwords',
        keywords: 'credentials secrets',
        onSelect: () => setShowVaultModal(true),
      },
      {
        id: 'known-hosts',
        label: 'Trusted SSH Hosts (known_hosts)',
        subtitle: 'Inspect or revoke SHA-256 host key fingerprints',
        keywords: 'fingerprint tofu security',
        onSelect: () => setShowKnownHosts(true),
      },
      {
        id: 'lock-vault',
        label: 'Lock Vault Now',
        subtitle: 'Wipe decrypted keys from RAM and close active sessions',
        keywords: 'security sleep',
        onSelect: handleLock,
      },
    ];

    if (activeTab) {
      list.unshift({
        id: 'toggle-recording',
        label: activeRec?.isRecording
          ? `Stop Recording (${activeTab.session.name})`
          : `Start Session Recording (${activeTab.session.name})`,
        subtitle: 'Record terminal output for Asciinema .cast or plain-text .log export',
        keywords: 'record asciinema cast log capture',
        onSelect: () => {
          tabRefs.current[activeTab.tabId]?.toggleRecording();
          tabRefs.current[activeTab.tabId]?.focus();
        },
      });

      if (activeRec?.hasRecording) {
        list.unshift(
          {
            id: 'replay-current-recording',
            label: `Replay Current Recording (${activeTab.session.name})`,
            subtitle: 'Watch captured session recording in built-in Asciinema player',
            keywords: 'play watch asciinema cast replay',
            onSelect: () =>
              setReplayModal({
                castData: tabRefs.current[activeTab.tabId]?.getCastData() ?? null,
                title: activeTab.session.name,
              }),
          },
          {
            id: 'download-cast',
            label: 'Download Session Recording (.cast)',
            subtitle: 'Export Asciinema v2 replay file',
            keywords: 'export asciinema cast replay',
            onSelect: () => tabRefs.current[activeTab.tabId]?.downloadCast(),
          },
          {
            id: 'download-log',
            label: 'Download Session Transcript (.log)',
            subtitle: 'Export ANSI-stripped plain-text log file',
            keywords: 'export text log transcript',
            onSelect: () => tabRefs.current[activeTab.tabId]?.downloadLog(),
          }
        );
      }
    }

    if (tabs.length > 0) {
      list.push(
        {
          id: 'layout-single',
          label: 'Layout: Single Pane',
          subtitle: 'Focus active terminal fullscreen',
          keywords: 'maximize split',
          onSelect: () => changeLayoutMode('single'),
        },
        {
          id: 'layout-cols',
          label: 'Layout: Split Side-by-Side (Columns)',
          subtitle: 'View two terminals side-by-side',
          keywords: 'split vertical',
          onSelect: () => changeLayoutMode('cols'),
        },
        {
          id: 'layout-rows',
          label: 'Layout: Split Stacked (Rows)',
          subtitle: 'View two terminals stacked vertically',
          keywords: 'split horizontal',
          onSelect: () => changeLayoutMode('rows'),
        },
        {
          id: 'layout-grid',
          label: 'Layout: 2×2 Grid',
          subtitle: 'View up to four terminals simultaneously',
          keywords: 'split quad',
          onSelect: () => changeLayoutMode('grid'),
        }
      );
    }

    if (tabs.length >= 2) {
      list.push({
        id: 'toggle-broadcast',
        label: broadcastMode ? 'Disable Broadcast Input' : 'Enable Broadcast Input',
        subtitle: `Mirror keystrokes across all ${tabs.length} open tabs`,
        keywords: 'multicast cluster',
        onSelect: () => setBroadcastMode((v) => !v),
      });
    }

    if (status.sync_enabled) {
      list.push(
        {
          id: 'sync-pull',
          label: 'Remote Storage: Pull',
          subtitle: 'Fetch latest sessions and encrypted vault from configured storage',
          keywords: 'sync download git s3',
          onSelect: handlePull,
        },
        {
          id: 'sync-push',
          label: 'Remote Storage: Push',
          subtitle: 'Push sessions and encrypted vault to configured storage',
          keywords: 'sync upload git s3',
          onSelect: handlePush,
        }
      );
    }

    return list;
  }, [
    telemetryEnabled,
    tabs.length,
    broadcastMode,
    status.sync_enabled,
    activeTab,
    activeRec?.isRecording,
    activeRec?.hasRecording,
  ]);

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

  const activeTunnelCount = tunnels.filter((t) => t.running).length;
  const isSearching = search.trim().length > 0;
  const isSplit = layoutMode !== 'single';
  const totalSlots = maxPanesForLayout(layoutMode);

  const visiblePaneIds = useMemo(() => {
    if (!isSplit) {
      return activeTabId ? [activeTabId] : [];
    }
    const valid = paneTabIds.filter((id) => tabs.some((t) => t.tabId === id));
    if (valid.length === 0 && activeTabId) return [activeTabId];
    return valid;
  }, [isSplit, activeTabId, paneTabIds, tabs]);

  const emptySlots = useMemo(() => {
    if (!isSplit) return [];
    const slots: number[] = [];
    for (let i = visiblePaneIds.length; i < totalSlots; i++) {
      slots.push(i);
    }
    return slots;
  }, [isSplit, visiblePaneIds.length, totalSlots]);

  const unassignedTabs = useMemo(
    () => tabs.filter((t) => !visiblePaneIds.includes(t.tabId)),
    [tabs, visiblePaneIds]
  );

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-[#090d16] text-slate-200">
      <aside className="flex w-72 shrink-0 flex-col border-r border-slate-800 bg-slate-900/70">
        <div className="border-b border-slate-800 bg-gradient-to-b from-slate-900 to-slate-900/40 px-4 pt-3.5 pb-2.5">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-indigo-500/30 bg-slate-950/90 shadow-lg shadow-indigo-950/50">
              <BrandLogo size={36} />
            </div>
            <div className="min-w-0">
              <div className="flex items-baseline gap-0.5 leading-none">
                <span className="text-xl font-extrabold tracking-tight text-white">Ned</span>
                <span className="bg-gradient-to-r from-cyan-400 via-sky-400 to-indigo-400 bg-clip-text text-xl font-extrabold tracking-tight text-transparent">
                  Shell
                </span>
              </div>
              <p className="mt-1 text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-400">
                SSH &amp; Tunnel Workspace
              </p>
            </div>
          </div>

          <div className="mt-3 flex items-center justify-between rounded-lg border border-slate-800/90 bg-slate-950/70 px-1.5 py-1">
            {status.sync_enabled && (
              <>
                <button
                  onClick={handlePull}
                  className="flex flex-1 items-center justify-center rounded-md py-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
                  title="Pull from Remote Storage"
                >
                  <CloudDownload className="h-4 w-4" />
                </button>
                <button
                  onClick={handlePush}
                  className="flex flex-1 items-center justify-center rounded-md py-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
                  title="Push to Remote Storage"
                >
                  <CloudUpload className="h-4 w-4" />
                </button>
              </>
            )}
            <button
              onClick={() => setShowStorageModal(true)}
              className="flex flex-1 items-center justify-center rounded-md py-1.5 text-slate-400 hover:bg-slate-800 hover:text-emerald-400"
              title="Configure Vault & Sessions Storage (Git / S3 / WebDAV)"
            >
              <CloudCog className="h-4 w-4" />
            </button>
            <button
              onClick={() => setShowKnownHosts(true)}
              className="flex flex-1 items-center justify-center rounded-md py-1.5 text-slate-400 hover:bg-slate-800 hover:text-cyan-400"
              title="Trusted SSH Hosts (known_hosts)"
            >
              <ShieldCheck className="h-4 w-4" />
            </button>
            <button
              onClick={() => setShowVaultModal(true)}
              className="flex flex-1 items-center justify-center rounded-md py-1.5 text-slate-400 hover:bg-slate-800 hover:text-indigo-400"
              title="Manage Vault Keys & Passwords"
            >
              <KeyRound className="h-4 w-4" />
            </button>
            <button
              onClick={handleLock}
              className="flex flex-1 items-center justify-center rounded-md py-1.5 text-slate-400 hover:bg-slate-800 hover:text-amber-400"
              title="Lock Vault"
            >
              <Lock className="h-4 w-4" />
            </button>
            {status.auth_enabled && (
              <button
                onClick={handleLogout}
                className="flex flex-1 items-center justify-center rounded-md py-1.5 text-slate-400 hover:bg-slate-800 hover:text-rose-400"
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
          <div className="flex gap-1.5">
            <button
              onClick={() => setEditingSession(null)}
              className="flex flex-1 items-center justify-center gap-1 rounded-lg bg-indigo-600 py-1.5 text-xs font-medium text-white hover:bg-indigo-500"
            >
              <Plus className="h-3.5 w-3.5" /> New Server
            </button>
            <button
              onClick={() => setQuickConnectPrefill('')}
              className="flex items-center justify-center rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-xs font-medium text-amber-300 hover:bg-amber-500/20"
              title="Quick Connect (Ad-hoc SSH session)"
            >
              <Zap className="h-3.5 w-3.5" />
            </button>
            <button
              onClick={() => setShowImportModal(true)}
              className="flex items-center justify-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
              title="Import OpenSSH ~/.ssh/config"
            >
              <FileUp className="h-3.5 w-3.5" /> Import
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-2 space-y-2">
          {Object.entries(groupedSessions).map(([folder, items]) => {
            const isCollapsed = !isSearching && !!collapsedFolders[folder];
            return (
              <div key={folder}>
                <button
                  type="button"
                  onClick={() => toggleFolder(folder)}
                  className="flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left text-[11px] font-semibold uppercase tracking-wider text-slate-400 hover:bg-slate-800/60 hover:text-slate-200 transition-colors"
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    {isCollapsed ? (
                      <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-500" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-500" />
                    )}
                    {isCollapsed ? (
                      <Folder className="h-3.5 w-3.5 shrink-0 text-indigo-400/80" />
                    ) : (
                      <FolderOpen className="h-3.5 w-3.5 shrink-0 text-indigo-400" />
                    )}
                    <span className="truncate">{folder}</span>
                  </div>
                  <span className="ml-2 rounded bg-slate-800/90 px-1.5 py-0.2 text-[10px] font-mono text-slate-400">
                    {items.length}
                  </span>
                </button>

                {!isCollapsed && (
                  <div className="mt-1 space-y-0.5 pl-2">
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
                )}
              </div>
            );
          })}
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
              const focused = t.tabId === activeTabId;
              const inSplit = isSplit && visiblePaneIds.includes(t.tabId);
              const isRec = !!recordingByTab[t.tabId]?.isRecording;
              return (
                <div
                  key={t.tabId}
                  onClick={() => selectTab(t.tabId)}
                  className={`flex items-center gap-2 rounded-md px-3 py-1 text-xs cursor-pointer border ${
                    focused || broadcastMode
                      ? broadcastMode
                        ? 'border-amber-500/50 bg-slate-800 text-white'
                        : 'border-indigo-500/50 bg-slate-800 text-white'
                      : inSplit
                      ? 'border-cyan-500/30 bg-slate-800/60 text-slate-200'
                      : 'border-transparent text-slate-400 hover:bg-slate-800/40'
                  }`}
                >
                  <TerminalIcon
                    className={`h-3.5 w-3.5 ${
                      broadcastMode
                        ? 'text-amber-400'
                        : focused
                        ? 'text-emerald-400'
                        : inSplit
                        ? 'text-cyan-400'
                        : 'text-slate-500'
                    }`}
                  />
                  <span className="font-medium">{t.session.name}</span>
                  {isRec && (
                    <span
                      className="h-2 w-2 rounded-full bg-rose-500 animate-pulse"
                      title="Recording active"
                    />
                  )}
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
            <button
              onClick={() => setShowPalette(true)}
              className="flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-800/60 px-2.5 py-1 text-xs text-slate-300 hover:border-indigo-500/50 hover:text-white"
              title="Command Palette & Quick Connect (Ctrl+K)"
            >
              <Command className="h-3.5 w-3.5 text-indigo-400" />
              <span className="hidden md:inline">Palette</span>
              <kbd className="rounded bg-slate-900 px-1 py-0.2 font-mono text-[10px] text-slate-400">
                Ctrl+K
              </kbd>
            </button>

            {activeTab && (
              <div
                className="flex items-center rounded-md border border-slate-700 bg-slate-800/60 p-0.5"
                title="Terminal Split Layout"
              >
                <button
                  type="button"
                  onClick={() => changeLayoutMode('single')}
                  className={`rounded px-1.5 py-0.5 ${
                    layoutMode === 'single'
                      ? 'bg-indigo-600 text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                  title="Single Pane"
                >
                  <Square className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => changeLayoutMode('cols')}
                  className={`rounded px-1.5 py-0.5 ${
                    layoutMode === 'cols'
                      ? 'bg-indigo-600 text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                  title="Split Side-by-Side (Columns)"
                >
                  <Columns className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => changeLayoutMode('rows')}
                  className={`rounded px-1.5 py-0.5 ${
                    layoutMode === 'rows'
                      ? 'bg-indigo-600 text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                  title="Split Stacked (Rows)"
                >
                  <Rows className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => changeLayoutMode('grid')}
                  className={`rounded px-1.5 py-0.5 ${
                    layoutMode === 'grid'
                      ? 'bg-indigo-600 text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                  title="2×2 Grid (Up to 4 Panes)"
                >
                  <LayoutGrid className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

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

            {/* Session Recording Controls */}
            {activeTab && (
              <div className="flex items-center gap-1">
                <button
                  onClick={() => {
                    tabRefs.current[activeTab.tabId]?.toggleRecording();
                    tabRefs.current[activeTab.tabId]?.focus();
                  }}
                  className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs border ${
                    activeRec?.isRecording
                      ? 'border-rose-500 bg-rose-500/20 text-rose-200'
                      : 'border-slate-700 bg-slate-800/60 text-slate-300 hover:text-white'
                  }`}
                  title={
                    activeRec?.isRecording
                      ? 'Stop Session Recording'
                      : 'Record Terminal Session (.cast / .log)'
                  }
                >
                  <Circle
                    className={`h-3 w-3 ${
                      activeRec?.isRecording
                        ? 'fill-rose-500 text-rose-500 animate-pulse'
                        : 'fill-rose-500/80 text-rose-500/80'
                    }`}
                  />
                  {activeRec?.isRecording && activeRec.startedAtMs !== null
                    ? `Stop ${formatDuration((nowMs - activeRec.startedAtMs) / 1000)}`
                    : 'Rec'}
                </button>

                {activeRec?.hasRecording && (
                  <>
                    <button
                      onClick={() => tabRefs.current[activeTab.tabId]?.downloadCast()}
                      className="flex items-center gap-1 rounded-md border border-cyan-500/40 bg-cyan-500/15 px-2 py-1 font-mono text-[11px] text-cyan-300 hover:bg-cyan-500/25"
                      title="Download Asciinema v2 Recording (.cast)"
                    >
                      <Download className="h-3 w-3" /> .cast
                    </button>
                    <button
                      onClick={() => tabRefs.current[activeTab.tabId]?.downloadLog()}
                      className="flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800/80 px-2 py-1 font-mono text-[11px] text-slate-200 hover:bg-slate-700"
                      title="Download Plain-Text Session Log (.log)"
                    >
                      <FileText className="h-3 w-3" /> .log
                    </button>
                  </>
                )}
              </div>
            )}

            <button
              onClick={() =>
                setReplayModal({
                  castData:
                    activeTab && activeRec?.hasRecording
                      ? tabRefs.current[activeTab.tabId]?.getCastData() ?? null
                      : null,
                  title: activeTab ? activeTab.session.name : 'Session Replay',
                })
              }
              className="flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-800/60 px-2.5 py-1 text-xs text-slate-300 hover:text-white"
              title="Open Session Replay Player (.cast)"
            >
              <Play className="h-3.5 w-3.5 text-cyan-400" /> Replay
            </button>

            <button
              onClick={toggleTelemetry}
              className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs border ${
                telemetryEnabled
                  ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300 hover:text-white'
                  : 'border-slate-700 bg-slate-800/60 text-slate-400 hover:text-white'
              }`}
              title="Toggle Live Host Health Footer Bar"
            >
              <Activity className="h-3.5 w-3.5" /> Stats
            </button>

            <button
              onClick={() => setShowAppearanceModal(true)}
              className="flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-800/60 px-2.5 py-1 text-xs text-slate-300 hover:text-white"
              title="Terminal Themes, Font & Cursor Settings"
            >
              <Palette className="h-3.5 w-3.5 text-cyan-400" /> Theme
            </button>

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
                  onClick={() => tabRefs.current[activeTab.tabId]?.openSearch()}
                  className="flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-800/60 px-2.5 py-1 text-xs text-slate-300 hover:text-white"
                  title="Search Terminal Buffer (Ctrl+Shift+F)"
                >
                  <Search className="h-3.5 w-3.5" /> Find
                </button>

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
          <div ref={workspaceRef} className="relative flex-1 min-w-0 min-h-0 bg-[#090d16]">
            {tabs.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center text-slate-500 gap-5 select-none">
                <div className="relative flex items-center justify-center rounded-3xl border border-indigo-500/20 bg-slate-900/50 p-7 shadow-2xl shadow-indigo-950/50">
                  <div className="pointer-events-none absolute inset-0 rounded-3xl bg-gradient-to-tr from-cyan-500/10 via-transparent to-indigo-500/15" />
                  <BrandLogo size={136} />
                </div>
                <div className="text-center space-y-1">
                  <p className="text-base font-medium text-slate-300">No Active Terminal Sessions</p>
                  <p className="text-xs text-slate-500">
                    Select a server from the sidebar or press{' '}
                    <kbd className="rounded border border-slate-700 bg-slate-800 px-1.5 py-0.5 font-mono text-[11px] text-slate-300">
                      Ctrl+K
                    </kbd>{' '}
                    to search &amp; quick-connect.
                  </p>
                </div>
              </div>
            ) : (
              <>
                {emptySlots.map((slotIndex) => (
                  <div
                    key={`empty-slot-${slotIndex}`}
                    style={getSlotStyle(layoutMode, slotIndex, colSplitPct, rowSplitPct)}
                    className="flex flex-col items-center justify-center border border-dashed border-slate-800 bg-slate-950/60 p-4 text-center"
                  >
                    <p className="text-xs font-medium text-slate-300">
                      Pane {slotIndex + 1} — Empty Slot
                    </p>
                    <p className="mt-1 text-[11px] text-slate-500">
                      Click a server in the sidebar or assign an open tab:
                    </p>
                    {unassignedTabs.length > 0 && (
                      <div className="mt-3 flex flex-wrap justify-center gap-1.5">
                        {unassignedTabs.map((t) => (
                          <button
                            key={t.tabId}
                            type="button"
                            onClick={() => selectTab(t.tabId)}
                            className="rounded-md border border-indigo-500/40 bg-indigo-500/15 px-2.5 py-1 text-xs text-indigo-200 hover:bg-indigo-500/25"
                          >
                            {t.session.name}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                ))}

                {(layoutMode === 'cols' || layoutMode === 'grid') && (
                  <div
                    onMouseDown={(e) => startResizeDrag('col', e)}
                    onDoubleClick={() => setColSplitPct(50)}
                    title="Drag to resize columns (double-click to reset)"
                    style={{ left: `calc(${colSplitPct}% - 3px)` }}
                    className="absolute top-0 bottom-0 z-20 w-1.5 cursor-col-resize bg-slate-800/90 hover:bg-indigo-500 transition-colors"
                  />
                )}

                {(layoutMode === 'rows' || layoutMode === 'grid') && (
                  <div
                    onMouseDown={(e) => startResizeDrag('row', e)}
                    onDoubleClick={() => setRowSplitPct(50)}
                    title="Drag to resize rows (double-click to reset)"
                    style={{ top: `calc(${rowSplitPct}% - 3px)` }}
                    className="absolute left-0 right-0 z-20 h-1.5 cursor-row-resize bg-slate-800/90 hover:bg-indigo-500 transition-colors"
                  />
                )}

                {tabs.map((t) => {
                  const paneIndex = visiblePaneIds.indexOf(t.tabId);
                  const isVisible = paneIndex !== -1;
                  return (
                    <TerminalTab
                      key={t.tabId}
                      ref={(el) => {
                        tabRefs.current[t.tabId] = el;
                      }}
                      sessionId={t.session.id}
                      isVisible={isVisible}
                      isFocused={t.tabId === activeTabId}
                      paneStyle={
                        isVisible
                          ? getSlotStyle(layoutMode, paneIndex, colSplitPct, rowSplitPct)
                          : undefined
                      }
                      splitMode={isSplit}
                      sessionLabel={t.session.name}
                      sessionSubtitle={`${t.session.username}@${t.session.host}`}
                      settings={terminalSettings}
                      telemetryEnabled={telemetryEnabled}
                      broadcastMode={broadcastMode}
                      onBroadcastData={broadcastData}
                      onFocusPane={() => setActiveTabId(t.tabId)}
                      onMaximizePane={() => maximizePane(t.tabId)}
                      onRemovePane={() => removePaneFromSplit(t.tabId)}
                      onRecordingStateChange={(recState) =>
                        setRecordingByTab((prev) => ({ ...prev, [t.tabId]: recState }))
                      }
                    />
                  );
                })}
              </>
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

      {status.authenticated && status.unlocked && showPalette && (
        <CommandPaletteModal
          sessions={sessions}
          snippets={snippets}
          tunnels={tunnels}
          hasActiveTab={!!activeTab}
          actions={paletteActions}
          onOpenSession={openSessionTab}
          onRunSnippet={(snip) => handleRunSnippet(snip.command, snip.auto_enter, snip.name)}
          onToggleTunnel={handleToggleTunnel}
          onOpenQuickConnect={(prefill) => setQuickConnectPrefill(prefill)}
          onClose={() => setShowPalette(false)}
        />
      )}

      {status.authenticated && status.unlocked && quickConnectPrefill !== null && (
        <QuickConnectModal
          initialTarget={quickConnectPrefill}
          allSessions={sessions}
          credentials={credentials}
          onConnected={openSessionTab}
          onClose={() => setQuickConnectPrefill(null)}
        />
      )}

      {replayModal !== null && (
        <SessionReplayModal
          initialCastData={replayModal.castData}
          initialTitle={replayModal.title}
          onClose={() => setReplayModal(null)}
        />
      )}

      {status.authenticated && showStorageModal && (
        <StorageSettingsModal
          onSaved={() => {
            refreshAll();
            notify('Storage & sync settings updated');
          }}
          onClose={() => setShowStorageModal(false)}
        />
      )}

      {showAppearanceModal && (
        <TerminalAppearancePopover
          settings={terminalSettings}
          onChange={handleSettingsChange}
          onClose={() => setShowAppearanceModal(false)}
        />
      )}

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
