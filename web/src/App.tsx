import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Activity,
  ArrowLeftRight,
  Bell,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Circle,
  CloudCog,
  CloudDownload,
  CloudUpload,
  Code2,
  Columns,
  Command,
  Copy,
  Download,
  Edit2,
  FileText,
  FileUp,
  Folder,
  FolderOpen,
  HardDrive,
  KeyRound,
  Layers,
  LayoutGrid,
  Lock,
  LogOut,
  Menu,
  MinusSquare,
  MoreVertical,
  Palette,
  PanelLeft,
  PanelLeftClose,
  Pin,
  PinOff,
  Play,
  Plus,
  Radio,
  RefreshCw,
  RotateCcw,
  Rows,
  ScrollText,
  Search,
  Server,
  ShieldCheck,
  Square,
  Star,
  Terminal as TerminalIcon,
  Trash2,
  X,
  Zap, } from 'lucide-react';
import { loadAlertSettings, saveAlertSettings, type AlertSettings } from './alertConfig';
import { api } from './api';
import { AlertSettingsModal } from './components/AlertSettingsModal';
import { AuditLogDrawer } from './components/AuditLogDrawer';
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
import { SnippetVariablesModal } from './components/SnippetVariablesModal';
import { StorageSettingsModal } from './components/StorageSettingsModal';
import { TerminalAppearancePopover } from './components/TerminalAppearancePopover';
import { TerminalTab, type TerminalTabHandle } from './components/TerminalTab';
import { TunnelsDrawer } from './components/TunnelsDrawer';
import { VaultModal } from './components/VaultModal';
import { parseSessionTags, resolveSessionTabTheme } from './envTheme';
import { formatDuration } from './sessionRecorder';
import { extractSnippetVars } from './snippetVars';
import {
  loadTerminalSettings,
  saveTerminalSettings,
  type TerminalSettings,
} from './terminalConfig';
import type { CredentialMeta, OpenTab, Session, Snippet, TunnelItem, VaultStatus } from './types';

const COLLAPSED_FOLDERS_KEY = 'nedshell_collapsed_folders';
const TELEMETRY_ENABLED_KEY = 'nedshell_telemetry_enabled';
const SIDEBAR_PINNED_KEY = 'nedshell_sidebar_pinned';
const SIDEBAR_OPEN_KEY = 'nedshell_sidebar_open';
const PINNED_TOOLBAR_KEY = 'nedshell_pinned_toolbar';

type LayoutMode = 'single' | 'cols' | 'rows' | 'grid';

type ToolbarItemId =
  | 'palette'
  | 'layout'
  | 'broadcast'
  | 'recording'
  | 'replay'
  | 'stats'
  | 'alerts'
  | 'audit'
  | 'theme'
  | 'tunnels'
  | 'find'
  | 'snippets'
  | 'sftp';

const DEFAULT_PINNED_ITEMS: ToolbarItemId[] = ['palette', 'layout', 'tunnels', 'snippets', 'sftp'];

const ALL_TOOLBAR_IDS: ToolbarItemId[] = [
  'palette',
  'layout',
  'broadcast',
  'recording',
  'replay',
  'stats',
  'alerts',
  'audit',
  'theme',
  'tunnels',
  'find',
  'snippets',
  'sftp',
];

interface TabRecordingState {
  isRecording: boolean;
  hasRecording: boolean;
  startedAtMs: number | null;
}

interface TabAlertState {
  count: number;
  kind: 'bell' | 'pattern';
  detail: string;
}

interface AlertBannerToast {
  tabId: string;
  tabTitle: string;
  kind: 'bell' | 'pattern';
  detail: string;
}

interface TabContextMenuState {
  tabId: string;
  x: number;
  y: number;
}

function loadBoolStorage(key: string, fallback: boolean): boolean {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? fallback : raw === 'true';
  } catch {
    return fallback;
  }
}

function loadPinnedToolbar(): ToolbarItemId[] {
  try {
    const raw = localStorage.getItem(PINNED_TOOLBAR_KEY);
    if (!raw) return DEFAULT_PINNED_ITEMS;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return DEFAULT_PINNED_ITEMS;
    const valid = parsed.filter((id): id is ToolbarItemId =>
      ALL_TOOLBAR_IDS.includes(id as ToolbarItemId)
    );
    if (!localStorage.getItem('nedshell_layout_default_v1')) {
      localStorage.setItem('nedshell_layout_default_v1', '1');
      if (!valid.includes('layout')) {
        const next = ALL_TOOLBAR_IDS.filter((id) => id === 'layout' || valid.includes(id));
        localStorage.setItem(PINNED_TOOLBAR_KEY, JSON.stringify(next));
        return next;
      }
    }
    return valid;
  } catch {
    return DEFAULT_PINNED_ITEMS;
  }
}

function maxPanesForLayout(mode: LayoutMode): number {
  if (mode === 'single') return 1;
  if (mode === 'grid') return Number.POSITIVE_INFINITY;
  return 2;
}

function getSlotStyle(
  mode: LayoutMode,
  slotIndex: number,
  colSplitPct: number,
  rowSplitPct: number,
  totalVisible = 2
): CSSProperties {
  if (mode === 'single' || totalVisible <= 1) {
    return { position: 'absolute', inset: 0 };
  }
  if (mode === 'cols' || (mode === 'grid' && totalVisible === 2)) {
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

  if (totalVisible <= 4) {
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

  const cols = Math.ceil(Math.sqrt(totalVisible));
  const rows = Math.ceil(totalVisible / cols);
  const col = slotIndex % cols;
  const row = Math.floor(slotIndex / cols);
  const colWidthPct = 100 / cols;
  const rowHeightPct = 100 / rows;
  const leftPad = col > 0 ? 1 : 0;
  const rightPad = col < cols - 1 ? 1 : 0;
  const topPad = row > 0 ? 1 : 0;
  const bottomPad = row < rows - 1 ? 1 : 0;

  return {
    position: 'absolute',
    left: `calc(${col * colWidthPct}% + ${leftPad}px)`,
    top: `calc(${row * rowHeightPct}% + ${topPad}px)`,
    width: `calc(${colWidthPct}% - ${leftPad + rightPad}px)`,
    height: `calc(${rowHeightPct}% - ${topPad + bottomPad}px)`,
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

  // Sidebar pin & visibility state
  const [sidebarPinned, setSidebarPinned] = useState<boolean>(() =>
    loadBoolStorage(SIDEBAR_PINNED_KEY, true)
  );
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(() =>
    loadBoolStorage(SIDEBAR_OPEN_KEY, true)
  );

  // Top bar pinned items & 3-line menu popover
  const [pinnedItems, setPinnedItems] = useState<ToolbarItemId[]>(loadPinnedToolbar);
  const [showToolsMenu, setShowToolsMenu] = useState(false);

  const [terminalSettings, setTerminalSettings] = useState<TerminalSettings>(loadTerminalSettings);
  const [showAppearanceModal, setShowAppearanceModal] = useState(false);

  // Background output alerts configuration & unread per-tab alert state
  const [alertSettings, setAlertSettings] = useState<AlertSettings>(loadAlertSettings);
  const [showAlertModal, setShowAlertModal] = useState(false);
  const [tabAlerts, setTabAlerts] = useState<Record<string, TabAlertState>>({});
  const [alertToast, setAlertToast] = useState<AlertBannerToast | null>(null);

  // Parameterized snippet prompt modal state
  const [pendingSnippetVars, setPendingSnippetVars] = useState<{
    title: string;
    command: string;
    autoEnter: boolean;
  } | null>(null);

  const [telemetryEnabled, setTelemetryEnabled] = useState<boolean>(() =>
    loadBoolStorage(TELEMETRY_ENABLED_KEY, true)
  );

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

  // Tab drag-and-drop & context menu state
  const [draggedTabId, setDraggedTabId] = useState<string | null>(null);
  const [dragOverTabId, setDragOverTabId] = useState<string | null>(null);
  const [tabContextMenu, setTabContextMenu] = useState<TabContextMenuState | null>(null);
  const [renamingTabId, setRenamingTabId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');

  const [recordingByTab, setRecordingByTab] = useState<Record<string, TabRecordingState>>({});
  const [nowMs, setNowMs] = useState<number>(() => performance.now());
  const [replayModal, setReplayModal] = useState<{ castData: string | null; title: string } | null>(
    null
  );

  const workspaceRef = useRef<HTMLDivElement | null>(null);
  const tabRefs = useRef<Record<string, TerminalTabHandle | null>>({});
  const toolsMenuRef = useRef<HTMLDivElement | null>(null);
  const toolsBtnRef = useRef<HTMLButtonElement | null>(null);
  const tabMenuRef = useRef<HTMLDivElement | null>(null);
  const alertToastTimerRef = useRef<number | null>(null);

  const [rightDrawer, setRightDrawer] = useState<'none' | 'sftp' | 'snippets' | 'tunnels' | 'audit'>('none');
  const [broadcastMode, setBroadcastMode] = useState(false);

  const [showPalette, setShowPalette] = useState(false);
  const [quickConnectPrefill, setQuickConnectPrefill] = useState<string | null>(null);
  const [showStorageModal, setShowStorageModal] = useState(false);
  const [showVaultModal, setShowVaultModal] = useState(false);
  const [showKnownHosts, setShowKnownHosts] = useState(false);
  const [showImportModal, setShowImportModal] = useState(false);
  const [selectedSessionIds, setSelectedSessionIds] = useState<string[]>([]);
  const [multiSelectMode, setMultiSelectMode] = useState(false);
  const [favoritesCollapsed, setFavoritesCollapsed] = useState(false);
  const [openSessionMenuId, setOpenSessionMenuId] = useState<string | null>(null);
  const [sessionMenuUpward, setSessionMenuUpward] = useState(false);

  useEffect(() => {
    if (!openSessionMenuId) return;
    const onMouseDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target?.closest("[data-session-menu]")) {
        setOpenSessionMenuId(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpenSessionMenuId(null);
    };
    window.addEventListener("mousedown", onMouseDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onMouseDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [openSessionMenuId]);
  const [editingSession, setEditingSession] = useState<Session | null | undefined>(undefined);
  const [toast, setToast] = useState('');

  const notify = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(''), 3000);
  };

  const clearTabAlert = useCallback((tabId: string) => {
    setTabAlerts((prev) => {
      if (!prev[tabId]) return prev;
      const next = { ...prev };
      delete next[tabId];
      return next;
    });
    setAlertToast((prev) => (prev && prev.tabId === tabId ? null : prev));
  }, []);

  const handleBackgroundAlert = useCallback(
    (tabId: string, tabTitle: string, alert: { kind: 'bell' | 'pattern'; detail: string }) => {
      setTabAlerts((prev) => ({
        ...prev,
        [tabId]: {
          count: (prev[tabId]?.count || 0) + 1,
          kind: alert.kind,
          detail: alert.detail,
        },
      }));
      setAlertToast({
        tabId,
        tabTitle,
        kind: alert.kind,
        detail: alert.detail,
      });
      if (alertToastTimerRef.current !== null) {
        window.clearTimeout(alertToastTimerRef.current);
      }
      alertToastTimerRef.current = window.setTimeout(() => {
        setAlertToast(null);
      }, 6500);
    },
    []
  );

  const updateAlertSettings = (next: AlertSettings) => {
    setAlertSettings(next);
    saveAlertSettings(next);
  };

  const updateSidebarOpen = useCallback((next: boolean) => {
    setSidebarOpen(next);
    try {
      localStorage.setItem(SIDEBAR_OPEN_KEY, String(next));
    } catch {
      // Ignore storage quota errors
    }
  }, []);

  const toggleSidebarVisibility = useCallback(() => {
    setSidebarOpen((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(SIDEBAR_OPEN_KEY, String(next));
      } catch {
        // Ignore storage quota errors
      }
      return next;
    });
  }, []);

  const toggleSidebarPin = useCallback(() => {
    setSidebarPinned((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(SIDEBAR_PINNED_KEY, String(next));
        localStorage.setItem(SIDEBAR_OPEN_KEY, 'true');
      } catch {
        // Ignore storage quota errors
      }
      setSidebarOpen(true);
      return next;
    });
  }, []);

  const togglePinnedItem = (id: ToolbarItemId) => {
    setPinnedItems((prev) => {
      const next = prev.includes(id)
        ? prev.filter((item) => item !== id)
        : ALL_TOOLBAR_IDS.filter((item) => item === id || prev.includes(item));
      try {
        localStorage.setItem(PINNED_TOOLBAR_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage quota errors
      }
      return next;
    });
  };

  const resetPinnedItems = () => {
    setPinnedItems(DEFAULT_PINNED_ITEMS);
    try {
      localStorage.setItem(PINNED_TOOLBAR_KEY, JSON.stringify(DEFAULT_PINNED_ITEMS));
    } catch {
      // Ignore storage quota errors
    }
    notify('Reset top bar pins to defaults');
  };

  // Close 3-line menu on outside click or Escape
  useEffect(() => {
    if (!showToolsMenu) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        toolsMenuRef.current &&
        !toolsMenuRef.current.contains(target) &&
        toolsBtnRef.current &&
        !toolsBtnRef.current.contains(target)
      ) {
        setShowToolsMenu(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowToolsMenu(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [showToolsMenu]);

  // Close right-click tab context menu on outside click or Escape
  useEffect(() => {
    if (!tabContextMenu) return;
    const onPointerDown = (e: MouseEvent) => {
      if (tabMenuRef.current && !tabMenuRef.current.contains(e.target as Node)) {
        setTabContextMenu(null);
        setRenamingTabId(null);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setTabContextMenu(null);
        setRenamingTabId(null);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [tabContextMenu]);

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

  // Global shortcuts: Ctrl/Cmd+K (Command Palette) & Ctrl/Cmd+B (Toggle Sidebar)
  useEffect(() => {
    const onGlobalKeyDown = (e: KeyboardEvent) => {
      if (!status.authenticated || !status.unlocked) return;
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey) {
        const k = e.key.toLowerCase();
        if (k === 'k') {
          e.preventDefault();
          e.stopPropagation();
          setShowToolsMenu(false);
          setTabContextMenu(null);
          setShowPalette((prev) => !prev);
        } else if (k === 'b') {
          e.preventDefault();
          e.stopPropagation();
          toggleSidebarVisibility();
        }
      }
    };
    window.addEventListener('keydown', onGlobalKeyDown, true);
    return () => window.removeEventListener('keydown', onGlobalKeyDown, true);
  }, [status.authenticated, status.unlocked, toggleSidebarVisibility]);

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
      setTabAlerts({});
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
      setTabAlerts({});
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
    clearTabAlert(tabId);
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

  const toggleSessionSelection = (sessionId: string) => {
    setSelectedSessionIds((prev) =>
      prev.includes(sessionId) ? prev.filter((id) => id !== sessionId) : [...prev, sessionId]
    );
  };

  const toggleFolderSelection = (folderSessions: Session[]) => {
    const folderIds = folderSessions.map((s) => s.id);
    if (folderIds.length === 0) return;
    const allSelected = folderIds.every((id) => selectedSessionIds.includes(id));
    if (allSelected) {
      setSelectedSessionIds((prev) => prev.filter((id) => !folderIds.includes(id)));
    } else {
      setSelectedSessionIds((prev) => Array.from(new Set([...prev, ...folderIds])));
    }
  };

  const openClusterSessions = (targetSessions: Session[], enableBroadcast = true) => {
    if (targetSessions.length === 0) return;
    const stamp = Date.now();
    const newTabs = targetSessions.map((session, idx) => ({
      tabId: `${session.id}_${stamp}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
      session,
    }));
    const newTabIds = newTabs.map((t) => t.tabId);

    setTabs((prev) => [...prev, ...newTabs]);
    setActiveTabId(newTabs[0].tabId);
    setLayoutMode(newTabs.length > 1 ? 'grid' : 'single');
    setPaneTabIds(newTabIds);
    setBroadcastMode(enableBroadcast && newTabs.length > 1);
    setSelectedSessionIds([]);
    setMultiSelectMode(false);

    if (!sidebarPinned) {
      updateSidebarOpen(false);
    }

    if (newTabs.length > 1) {
      notify(
        `Opened ${newTabs.length} sessions in Cluster Grid${
          enableBroadcast ? ' (Broadcast ON)' : ''
        }`
      );
    }
  };

  const openHostTerminal = (_splitPane = false) => {
    openSessionTab({
      id: '__local__',
      type: 'local',
      name: 'Localhost',
      host: 'localhost',
      port: 0,
      username: 'local',
      credential_id: '',
    });
  };

  const openSessionTab = (session: Session) => {
    const tabId = `${session.id}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    setTabs((prev) => [...prev, { tabId, session }]);
    setActiveTabId(tabId);

    // Auto-hide unpinned overlay sidebar once a host is chosen
    if (!sidebarPinned) {
      updateSidebarOpen(false);
    }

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

  const reorderTabs = (sourceTabId: string, targetTabId: string) => {
    if (sourceTabId === targetTabId) return;
    setTabs((prev) => {
      const fromIdx = prev.findIndex((t) => t.tabId === sourceTabId);
      const toIdx = prev.findIndex((t) => t.tabId === targetTabId);
      if (fromIdx === -1 || toIdx === -1) return prev;
      const next = [...prev];
      const [moved] = next.splice(fromIdx, 1);
      next.splice(toIdx, 0, moved);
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
    clearTabAlert(tabId);
    setPaneTabIds([tabId]);
    setLayoutMode('single');
  };

  const closeManyTabs = (idsToClose: string[]) => {
    if (idsToClose.length === 0) return;
    const closeSet = new Set(idsToClose);
    for (const id of idsToClose) {
      delete tabRefs.current[id];
    }
    setRecordingByTab((prev) => {
      const next = { ...prev };
      for (const id of idsToClose) delete next[id];
      return next;
    });
    setTabAlerts((prev) => {
      const next = { ...prev };
      for (const id of idsToClose) delete next[id];
      return next;
    });
    setTabs((prev) => {
      const next = prev.filter((t) => !closeSet.has(t.tabId));
      if (activeTabId && closeSet.has(activeTabId)) {
        setActiveTabId(next[next.length - 1]?.tabId ?? null);
      }
      if (next.length < 2) {
        setBroadcastMode(false);
        setLayoutMode('single');
      }
      return next;
    });
    setPaneTabIds((prev) => {
      const next = prev.filter((id) => !closeSet.has(id));
      if (next.length <= 1) {
        setLayoutMode('single');
      }
      return next;
    });
  };

  const closeTab = (tabId: string) => {
    closeManyTabs([tabId]);
  };

  const closeOtherTabs = (keepTabId: string) => {
    const toClose = tabs.filter((t) => t.tabId !== keepTabId).map((t) => t.tabId);
    closeManyTabs(toClose);
    setActiveTabId(keepTabId);
    setPaneTabIds([keepTabId]);
    setLayoutMode('single');
  };

  const closeTabsToRight = (anchorTabId: string) => {
    const idx = tabs.findIndex((t) => t.tabId === anchorTabId);
    if (idx === -1) return;
    const toClose = tabs.slice(idx + 1).map((t) => t.tabId);
    closeManyTabs(toClose);
  };

  const applyTabRename = (tabId: string, nextTitle: string) => {
    const trimmed = nextTitle.trim();
    setTabs((prev) =>
      prev.map((t) =>
        t.tabId === tabId ? { ...t, customTitle: trimmed || undefined } : t
      )
    );
    setRenamingTabId(null);
    setTabContextMenu(null);
  };

  const splitSideBySideWithTab = (tabId: string) => {
    setLayoutMode('cols');
    setPaneTabIds((prev) => {
      if (prev.includes(tabId) && prev.length >= 2) return prev.slice(0, 2);
      const other =
        (activeTabId && activeTabId !== tabId ? activeTabId : null) ||
        tabs.find((t) => t.tabId !== tabId)?.tabId;
      return other ? [other, tabId] : [tabId];
    });
    setActiveTabId(tabId);
    clearTabAlert(tabId);
    setTabContextMenu(null);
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

  const broadcastTargetIds = useMemo(() => {
    if (layoutMode === 'single') {
      return tabs.map((t) => t.tabId);
    }
    const valid = paneTabIds.filter((id) => tabs.some((t) => t.tabId === id));
    if (valid.length === 0 && activeTabId) return [activeTabId];
    return valid;
  }, [layoutMode, paneTabIds, activeTabId, tabs]);

  const broadcastData = useCallback(
    (raw: string) => {
      for (const id of broadcastTargetIds) {
        tabRefs.current[id]?.sendRaw(raw);
      }
    },
    [broadcastTargetIds]
  );

  const executeResolvedSnippet = (command: string, autoEnter: boolean, label: string) => {
    const normalized = command.replace(/\r?\n/g, '\r');
    const payload = autoEnter ? normalized + '\r' : normalized;

    if (broadcastMode && broadcastTargetIds.length > 0) {
      broadcastData(payload);
      notify(`Broadcast "${label}" to ${broadcastTargetIds.length} ${isSplit ? 'panes' : 'tabs'}`);
    } else if (activeTabId) {
      tabRefs.current[activeTabId]?.sendRaw(payload);
      tabRefs.current[activeTabId]?.focus();
    }
  };

  const handleRunSnippet = (command: string, autoEnter: boolean, label: string) => {
    const vars = extractSnippetVars(command);
    if (vars.length > 0) {
      setPendingSnippetVars({
        title: label,
        command,
        autoEnter,
      });
      return;
    }
    executeResolvedSnippet(command, autoEnter, label);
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
    setTabAlerts({});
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
    setTabAlerts({});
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
  const isLocalhostTab =
    !!activeTab &&
    (activeTab.session.id === '__host__' ||
      activeTab.session.id === '__local__' ||
      activeTab.session.type === 'local');
  const activeTabTitle = activeTab ? activeTab.customTitle || activeTab.session.name : '';
  const activeRec = activeTab ? recordingByTab[activeTab.tabId] : undefined;
  const totalUnreadAlerts = useMemo(
    () => Object.values(tabAlerts).reduce((acc, item) => acc + item.count, 0),
    [tabAlerts]
  );

  const paletteActions = useMemo<PaletteAction[]>(() => {
    const list: PaletteAction[] = [
      {
        id: 'toggle-sidebar',
        label: sidebarOpen ? 'Hide Session Manager Sidebar' : 'Show Session Manager Sidebar',
        subtitle: 'Toggle left session panel visibility (Ctrl+B)',
        keywords: 'sidebar panel hide show drawer',
        onSelect: toggleSidebarVisibility,
      },
      {
        id: 'pin-sidebar',
        label: sidebarPinned
          ? 'Unpin Session Manager (Auto-Hide Slide-Over)'
          : 'Pin Session Manager Sidebar',
        subtitle: sidebarPinned
          ? 'Expand terminal full-width and reveal sidebar on left-edge hover'
          : 'Dock session manager permanently beside terminals',
        keywords: 'pin unpin dock float sidebar',
        onSelect: toggleSidebarPin,
      },
      {
        id: 'open-audit-log',
        label: 'View Activity & Connection Audit Log',
        subtitle: 'Inspect timestamped SSH connections, SFTP edits, and config changes',
        keywords: 'audit history logs security trail',
        onSelect: () => setRightDrawer('audit'),
      },
      {
        id: 'output-alerts',
        label: 'Configure Background Output Alerts & Bell',
        subtitle: 'Notify when background tabs emit a bell or match error keywords',
        keywords: 'bell alert notify pattern error oomkilled',
        onSelect: () => setShowAlertModal(true),
      },
      {
        id: 'open-replay-modal',
        label: 'Open Session Replay Player (.cast)',
        subtitle: 'Replay a downloaded Asciinema .cast recording file in browser',
        keywords: 'asciinema play video cast replay',
        onSelect: () => setReplayModal({ castData: null, title: 'Session Replay' }),
      },
      {
        id: 'open-host-terminal',
        label: 'Open Localhost Terminal',
        subtitle: 'Open a direct shell on the host machine without a saved session',
        keywords: 'laptop macbook host local terminal shell',
        onSelect: () => openHostTerminal(false),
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

    if (totalUnreadAlerts > 0) {
      list.unshift({
        id: 'clear-tab-alerts',
        label: `Clear All Unread Tab Alerts (${totalUnreadAlerts})`,
        subtitle: 'Dismiss background terminal bell and pattern badges',
        keywords: 'dismiss clear bell alerts',
        onSelect: () => {
          setTabAlerts({});
          setAlertToast(null);
        },
      });
    }

    if (activeTab) {
      list.unshift(
        {
          id: 'reconnect-active',
          label: `Reconnect Active Session (${activeTabTitle})`,
          subtitle: 'Re-establish SSH WebSocket connection in current tab',
          keywords: 'reconnect reload refresh ssh',
          onSelect: () => tabRefs.current[activeTab.tabId]?.reconnect(),
        },
        {
          id: 'toggle-tmux-bar',
          label: `Toggle Graphical tmux Control Bar (${activeTabTitle})`,
          subtitle: 'Show or hide one-click tmux split, window, zoom & scroll buttons',
          keywords: 'tmux multiplexer split pane window detach',
          onSelect: () => tabRefs.current[activeTab.tabId]?.toggleTmuxBar(),
        },
        {
          id: 'duplicate-active',
          label: `Duplicate Tab (${activeTabTitle})`,
          subtitle: 'Open a second terminal session to the same host',
          keywords: 'clone duplicate tab',
          onSelect: () => openSessionTab(activeTab.session),
        },
        {
          id: 'toggle-recording',
          label: activeRec?.isRecording
            ? `Stop Recording (${activeTabTitle})`
            : `Start Session Recording (${activeTabTitle})`,
          subtitle: 'Record terminal output for Asciinema .cast or plain-text .log export',
          keywords: 'record asciinema cast log capture',
          onSelect: () => {
            tabRefs.current[activeTab.tabId]?.toggleRecording();
            tabRefs.current[activeTab.tabId]?.focus();
          },
        }
      );

      if (activeRec?.hasRecording) {
        list.unshift(
          {
            id: 'replay-current-recording',
            label: `Replay Current Recording (${activeTabTitle})`,
            subtitle: 'Watch captured session recording in built-in Asciinema player',
            keywords: 'play watch asciinema cast replay',
            onSelect: () =>
              setReplayModal({
                castData: tabRefs.current[activeTab.tabId]?.getCastData() ?? null,
                title: activeTabTitle,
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
    sidebarOpen,
    sidebarPinned,
    toggleSidebarVisibility,
    toggleSidebarPin,
    telemetryEnabled,
    tabs.length,
    broadcastMode,
    status.sync_enabled,
    activeTab,
    activeTabTitle,
    activeRec?.isRecording,
    activeRec?.hasRecording,
    totalUnreadAlerts,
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

  const favoriteSessions = useMemo(() => {
    const q = search.toLowerCase();
    return sessions.filter(
      (s) =>
        !!s.favorite &&
        (s.name.toLowerCase().includes(q) ||
          s.host.toLowerCase().includes(q) ||
          (s.folder_id || '').toLowerCase().includes(q))
    );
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
    const targetCount = layoutMode === 'grid' ? Math.min(2, totalSlots) : totalSlots;
    const slots: number[] = [];
    for (let i = visiblePaneIds.length; i < targetCount; i++) {
      slots.push(i);
    }
    return slots;
  }, [isSplit, layoutMode, visiblePaneIds.length, totalSlots]);

  const validSelectedSessions = useMemo(() => {
    const validSet = new Set(selectedSessionIds);
    return sessions.filter((s) => validSet.has(s.id));
  }, [sessions, selectedSessionIds]);

  const unassignedTabs = useMemo(
    () => tabs.filter((t) => !visiblePaneIds.includes(t.tabId)),
    [tabs, visiblePaneIds]
  );

  const isPinned = (id: ToolbarItemId) => pinnedItems.includes(id);

  const renderRecordingControls = () => {
    if (!activeTab) return null;
    return (
      <div className="flex items-center gap-1 shrink-0">
        <button
          onClick={() => {
            tabRefs.current[activeTab.tabId]?.toggleRecording();
            tabRefs.current[activeTab.tabId]?.focus();
          }}
          className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs border whitespace-nowrap ${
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
              className="flex items-center gap-1 rounded-md border border-cyan-500/40 bg-cyan-500/15 px-2 py-1 font-mono text-[11px] text-cyan-300 hover:bg-cyan-500/25 whitespace-nowrap"
              title="Download Asciinema v2 Recording (.cast)"
            >
              <Download className="h-3 w-3" /> .cast
            </button>
            <button
              onClick={() => tabRefs.current[activeTab.tabId]?.downloadLog()}
              className="flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800/80 px-2 py-1 font-mono text-[11px] text-slate-200 hover:bg-slate-700 whitespace-nowrap"
              title="Download Plain-Text Session Log (.log)"
            >
              <FileText className="h-3 w-3" /> .log
            </button>
            <button
              onClick={() =>
                setReplayModal({
                  castData: tabRefs.current[activeTab.tabId]?.getCastData() ?? null,
                  title: activeTabTitle,
                })
              }
              className="flex items-center gap-1 rounded-md border border-emerald-500/40 bg-emerald-500/15 px-2 py-1 text-[11px] font-medium text-emerald-300 hover:bg-emerald-500/25 whitespace-nowrap"
              title="Replay Recorded Session in Browser"
            >
              <Play className="h-3 w-3" /> Replay
            </button>
          </>
        )}
      </div>
    );
  };

  const menuSections: Array<{
    title: string;
    items: Array<{
      id: ToolbarItemId;
      label: string;
      subtitle: string;
      icon: ReactNode;
      active?: boolean;
      disabled?: boolean;
      badge?: string;
      onTrigger: () => void;
    }>;
  }> = [
    {
      title: 'Layout & Multi-Tab',
      items: [
        {
          id: 'layout',
          label: 'Split Pane Layout',
          subtitle: `Current: ${
            layoutMode === 'single'
              ? 'Single Pane'
              : layoutMode === 'cols'
              ? 'Columns (2)'
              : layoutMode === 'rows'
              ? 'Rows (2)'
              : '2×2 Grid (4)'
          }`,
          icon: <LayoutGrid className="h-4 w-4 text-indigo-400" />,
          active: layoutMode !== 'single',
          disabled: !activeTab,
          onTrigger: () => {
            const order: LayoutMode[] = ['single', 'cols', 'rows', 'grid'];
            const next = order[(order.indexOf(layoutMode) + 1) % order.length];
            changeLayoutMode(next);
          },
        },
        {
          id: 'broadcast',
          label: 'Broadcast Input',
          subtitle: 'Mirror keystrokes to all open SSH tabs',
          icon: <Radio className="h-4 w-4 text-amber-400" />,
          active: broadcastMode,
          disabled: !activeTab || tabs.length < 2,
          badge: broadcastMode ? `${tabs.length} tabs` : undefined,
          onTrigger: () => {
            setBroadcastMode((v) => !v);
            setShowToolsMenu(false);
          },
        },
        {
          id: 'stats',
          label: 'Host Telemetry Footer',
          subtitle: '5-second CPU, RAM, disk & uptime bar',
          icon: <Activity className="h-4 w-4 text-emerald-400" />,
          active: telemetryEnabled,
          badge: telemetryEnabled ? 'ON' : 'OFF',
          onTrigger: () => {
            toggleTelemetry();
            setShowToolsMenu(false);
          },
        },
      ],
    },
    {
      title: 'Session & Network Tools',
      items: [
        {
          id: 'tunnels',
          label: 'SSH Port Forwarding & SOCKS5',
          subtitle: 'Manage Local (-L), Remote (-R) & SOCKS5 (-D)',
          icon: <ArrowLeftRight className="h-4 w-4 text-cyan-400" />,
          active: rightDrawer === 'tunnels' || activeTunnelCount > 0,
          badge: activeTunnelCount > 0 ? `${activeTunnelCount} active` : undefined,
          onTrigger: () => {
            setRightDrawer((d) => (d === 'tunnels' ? 'none' : 'tunnels'));
            setShowToolsMenu(false);
          },
        },
        {
          id: 'snippets',
          label: 'Command Snippets',
          subtitle: 'Saved multi-line commands & {{var}} templates',
          icon: <Code2 className="h-4 w-4 text-indigo-400" />,
          active: rightDrawer === 'snippets',
          disabled: !activeTab,
          onTrigger: () => {
            setRightDrawer((d) => (d === 'snippets' ? 'none' : 'snippets'));
            setShowToolsMenu(false);
          },
        },
        {
          id: 'sftp',
          label: 'SFTP File Browser & Editor',
          subtitle: 'Edit remote configs, drag-drop upload & browse files',
          icon: <HardDrive className="h-4 w-4 text-sky-400" />,
          active: rightDrawer === 'sftp',
          disabled: !activeTab || isLocalhostTab,
          onTrigger: () => {
            setRightDrawer((d) => (d === 'sftp' ? 'none' : 'sftp'));
            setShowToolsMenu(false);
          },
        },
        {
          id: 'recording',
          label: activeRec?.isRecording ? 'Stop Session Recording' : 'Record Terminal Session',
          subtitle: 'Capture output for .cast or .log export',
          icon: (
            <Circle
              className={`h-4 w-4 ${
                activeRec?.isRecording
                  ? 'fill-rose-500 text-rose-500 animate-pulse'
                  : 'fill-rose-500/80 text-rose-500/80'
              }`}
            />
          ),
          active: !!activeRec?.isRecording,
          disabled: !activeTab,
          badge:
            activeRec?.isRecording && activeRec.startedAtMs !== null
              ? formatDuration((nowMs - activeRec.startedAtMs) / 1000)
              : undefined,
          onTrigger: () => {
            if (!activeTab) return;
            tabRefs.current[activeTab.tabId]?.toggleRecording();
            tabRefs.current[activeTab.tabId]?.focus();
            setShowToolsMenu(false);
          },
        },
        {
          id: 'replay',
          label: 'Session Replay Player (.cast)',
          subtitle: 'Play recorded sessions or open .cast files',
          icon: <Play className="h-4 w-4 text-emerald-400" />,
          onTrigger: () => {
            setReplayModal({
              castData:
                activeTab && activeRec?.hasRecording
                  ? tabRefs.current[activeTab.tabId]?.getCastData() ?? null
                  : null,
              title: activeTab ? activeTabTitle : 'Session Replay',
            });
            setShowToolsMenu(false);
          },
        },
        {
          id: 'find',
          label: 'Find in Terminal Buffer',
          subtitle: 'Search active terminal scrollback (Ctrl+Shift+F)',
          icon: <Search className="h-4 w-4 text-slate-300" />,
          disabled: !activeTab,
          onTrigger: () => {
            if (!activeTab) return;
            tabRefs.current[activeTab.tabId]?.openSearch();
            setShowToolsMenu(false);
          },
        },
      ],
    },
    {
      title: 'Workspace & Appearance',
      items: [
        {
          id: 'audit',
          label: 'Activity & Connection Audit Log',
          subtitle: 'Timestamped SSH, SFTP & configuration history',
          icon: <ScrollText className="h-4 w-4 text-emerald-400" />,
          active: rightDrawer === 'audit',
          onTrigger: () => {
            setRightDrawer((d) => (d === 'audit' ? 'none' : 'audit'));
            setShowToolsMenu(false);
          },
        },
        {
          id: 'alerts',
          label: 'Background Output Alerts',
          subtitle: 'Terminal bell & error keyword notifications',
          icon: <Bell className="h-4 w-4 text-amber-400" />,
          active: alertSettings.enabled,
          badge: totalUnreadAlerts > 0 ? `${totalUnreadAlerts} new` : alertSettings.enabled ? 'ON' : 'OFF',
          onTrigger: () => {
            setShowAlertModal(true);
            setShowToolsMenu(false);
          },
        },
        {
          id: 'theme',
          label: 'Terminal Theme & Font',
          subtitle: 'Color schemes, font family, size & cursor',
          icon: <Palette className="h-4 w-4 text-cyan-400" />,
          onTrigger: () => {
            setShowAppearanceModal(true);
            setShowToolsMenu(false);
          },
        },
        {
          id: 'palette',
          label: 'Command Palette & Quick Connect',
          subtitle: 'Fuzzy launcher & ephemeral SSH (Ctrl+K)',
          icon: <Command className="h-4 w-4 text-indigo-400" />,
          onTrigger: () => {
            setShowPalette(true);
            setShowToolsMenu(false);
          },
        },
      ],
    },
  ];

  const menuHasActiveBadge =
    totalUnreadAlerts > 0 ||
    (!isPinned('tunnels') && activeTunnelCount > 0) ||
    (!isPinned('recording') && !!activeRec?.isRecording) ||
    (!isPinned('broadcast') && broadcastMode);

  const contextTab = tabContextMenu
    ? tabs.find((t) => t.tabId === tabContextMenu.tabId) ?? null
    : null;
  const contextTabIdx = contextTab
    ? tabs.findIndex((t) => t.tabId === contextTab.tabId)
    : -1;

  useEffect(() => {
    // nedshell-menus-esc
    if (!showToolsMenu && !tabContextMenu) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setShowToolsMenu(false);
        setTabContextMenu(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [showToolsMenu, tabContextMenu]);

  const handleToggleFavorite = async (sess: Session) => {
    const nextFav = !sess.favorite;
    try {
      await api.saveSession({
        ...sess,
        favorite: nextFav,
      });
      await refreshAll();
      notify(
        nextFav
          ? `Pinned "${sess.name}" to Favorites`
          : `Removed "${sess.name}" from Favorites`
      );
    } catch (err) {
      notify(`Failed to update favorite: ${(err as Error).message}`);
    }
  };

  const handleDuplicateSession = async (sess: Session) => {
    try {
      const existingNames = new Set(sessions.map((s) => s.name));
      let copyName = `${sess.name} (Copy)`;
      let counter = 2;
      while (existingNames.has(copyName)) {
        copyName = `${sess.name} (Copy ${counter})`;
        counter += 1;
      }
      await api.saveSession({
        ...sess,
        id: "",
        name: copyName,
        favorite: false,
      });
      await refreshAll();
      notify(`Duplicated "${sess.name}" as "${copyName}"`);
    } catch (err) {
      notify(`Duplicate failed: ${(err as Error).message}`);
    }
  };

  return (
    <div className="relative flex h-screen w-screen overflow-hidden bg-[#090d16] text-slate-200">
      {/* Unpinned left-edge hover trigger strip */}
      {!sidebarPinned && !sidebarOpen && status.authenticated && status.unlocked && (
        <div
          onMouseEnter={() => updateSidebarOpen(true)}
          title="Hover or press Ctrl+B to open Session Manager"
          className="fixed inset-y-0 left-0 z-30 w-1.5 cursor-e-resize bg-transparent hover:bg-indigo-500/40 transition-colors"
        />
      )}

      {/* Session Manager Sidebar */}
      {sidebarOpen && (
        <aside
          onMouseLeave={() => {
            if (
              !sidebarPinned &&
              document.activeElement?.tagName !== 'INPUT' &&
              editingSession === undefined &&
              !showStorageModal &&
              !showKnownHosts &&
              !showVaultModal &&
              !showImportModal &&
              quickConnectPrefill === null
            ) {
              updateSidebarOpen(false);
            }
          }}
          className={
            sidebarPinned
              ? 'flex w-72 shrink-0 flex-col border-r border-slate-800 bg-slate-900/70'
              : 'fixed inset-y-0 left-0 z-40 flex w-72 flex-col border-r border-slate-700/90 bg-slate-900/98 shadow-2xl shadow-black/80 backdrop-blur-md'
          }
        >
          <div className="border-b border-slate-800 bg-gradient-to-b from-slate-900 to-slate-900/40 px-4 pt-3.5 pb-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-indigo-500/30 bg-slate-950/90 shadow-lg shadow-indigo-950/50">
                  <BrandLogo size={32} />
                </div>
                <div className="min-w-0">
                  <div className="flex items-baseline gap-0.5 leading-none">
                    <span className="text-lg font-extrabold tracking-tight text-white">Ned</span>
                    <span className="bg-gradient-to-r from-cyan-400 via-sky-400 to-indigo-400 bg-clip-text text-lg font-extrabold tracking-tight text-transparent">
                      Shell
                    </span>
                  </div>
                  <p className="mt-1 text-[9px] font-semibold uppercase tracking-[0.14em] text-slate-400 truncate">
                    SSH &amp; Tunnel Workspace
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={toggleSidebarPin}
                  className={`rounded-md p-1.5 transition-colors ${
                    sidebarPinned
                      ? 'bg-indigo-500/20 text-indigo-300 hover:bg-indigo-500/30'
                      : 'text-slate-400 hover:bg-slate-800 hover:text-white'
                  }`}
                  title={
                    sidebarPinned
                      ? 'Unpin Sidebar (Auto-hide slide-over mode)'
                      : 'Pin Sidebar (Dock permanently)'
                  }
                >
                  {sidebarPinned ? <Pin className="h-3.5 w-3.5" /> : <PinOff className="h-3.5 w-3.5" />}
                </button>
                <button
                  type="button"
                  onClick={() => updateSidebarOpen(false)}
                  className="rounded-md p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white transition-colors"
                  title="Hide Session Manager (Ctrl+B)"
                >
                  <PanelLeftClose className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            {status.auth_mode === 'proxy' && status.auth_user && (
              <div
                className="mt-2 flex items-center justify-between rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-[11px] text-emerald-300"
                title="Authenticated via Trusted Reverse Proxy SSO"
              >
                <span className="truncate font-mono">SSO: {status.auth_user}</span>
                <span className="ml-1.5 shrink-0 rounded bg-emerald-500/20 px-1 py-0.2 text-[9px] font-semibold uppercase">
                  Proxy
                </span>
              </div>
            )}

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
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setEditingSession(null)}
                className="flex flex-1 min-w-0 items-center justify-center gap-1 rounded-lg bg-indigo-600 px-2 py-1.5 text-[11px] font-medium text-white hover:bg-indigo-500"
                title="New Server"
              >
                <Plus className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">New Server</span>
              </button>
              <button
                type="button"
                onClick={() => setQuickConnectPrefill('')}
                className="flex shrink-0 items-center justify-center rounded-lg border border-amber-500/40 bg-amber-500/10 px-2 py-1.5 text-[11px] font-medium text-amber-300 hover:bg-amber-500/20"
                title="Quick Connect (Ad-hoc SSH session)"
              >
                <Zap className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setShowImportModal(true)}
                className="flex shrink-0 items-center justify-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2 py-1.5 text-[11px] font-medium text-slate-200 hover:bg-slate-700"
                title="Import OpenSSH ~/.ssh/config"
              >
                <FileUp className="h-3.5 w-3.5 shrink-0" />
                <span>Import</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMultiSelectMode((v) => {
                    if (v) setSelectedSessionIds([]);
                    return !v;
                  });
                }}
                className={`flex shrink-0 items-center justify-center rounded-lg border px-2 py-1.5 text-[11px] font-medium transition-colors ${
                  multiSelectMode || validSelectedSessions.length > 0
                    ? 'border-indigo-500 bg-indigo-500/20 text-indigo-200'
                    : 'border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700 hover:text-white'
                }`}
                title="Multi-Select Servers to Open Together (cssh Cluster Mode)"
              >
                <CheckSquare className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-2 space-y-2">
            {(() => {
              const showCheckboxes = multiSelectMode || validSelectedSessions.length > 0;
              const renderSessionRow = (sess: Session, menuKey: string, showFolderHint = false) => {
                const customTags = parseSessionTags(sess.tags);
                const isChecked = selectedSessionIds.includes(sess.id);
                const isMenuOpen = openSessionMenuId === menuKey;
                return (
                  <div
                    key={menuKey}
                    className={`group relative flex items-center justify-between gap-1.5 rounded-lg px-2.5 py-2 cursor-pointer transition-colors ${
                      isChecked
                        ? 'bg-indigo-500/15 ring-1 ring-indigo-500/40'
                        : isMenuOpen
                        ? 'bg-slate-800/80'
                        : 'hover:bg-slate-800/80'
                    }`}
                    onClick={() => {
                      if (showCheckboxes) {
                        toggleSessionSelection(sess.id);
                      } else {
                        openSessionTab(sess);
                      }
                    }}
                  >
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleSessionSelection(sess.id);
                        }}
                        className={`shrink-0 transition-opacity ${
                          showCheckboxes || isChecked
                            ? 'opacity-100'
                            : 'opacity-0 group-hover:opacity-100'
                        } ${isChecked ? 'text-indigo-400' : 'text-slate-500 hover:text-slate-200'}`}
                        title="Select for multi-open"
                      >
                        {isChecked ? (
                          <CheckSquare className="h-3.5 w-3.5" />
                        ) : (
                          <Square className="h-3.5 w-3.5" />
                        )}
                      </button>
                      <div className="relative shrink-0">
                        <Server className="h-4 w-4 text-indigo-400" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 min-w-0">
                          {sess.favorite && (
                            <Star className="h-3 w-3 shrink-0 text-amber-400 fill-amber-400" />
                          )}
                          <span className="text-xs font-medium text-slate-200 truncate">
                            {sess.name}
                          </span>
                          {customTags.map((tag) => (
                            <span
                              key={tag.raw}
                              className={`shrink-0 rounded border px-1.5 py-0 text-[9px] font-medium leading-4 ${tag.badgeClass}`}
                            >
                              {tag.label}
                            </span>
                          ))}
                        </div>
                        <div className="mt-0.5 text-[11px] font-mono text-slate-500 truncate">
                          {sess.username}@{sess.host}
                          {showFolderHint && sess.folder_id ? ` • ${sess.folder_id}` : ''}
                          {sess.jump_host_ids?.length
                            ? ` (${sess.jump_host_ids.length} ${sess.jump_host_ids.length === 1 ? 'hop' : 'hops'})`
                            : ''}{sess.agent_forward ? ' • -A' : ''}
                        </div>
                      </div>
                    </div>

                    <div
                      data-session-menu="true"
                      className="relative shrink-0"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        onClick={(e) => {
                          const rect = e.currentTarget.getBoundingClientRect();
                          setSessionMenuUpward(rect.bottom > window.innerHeight - 175);
                          setOpenSessionMenuId((prev) => (prev === menuKey ? null : menuKey));
                        }}
                        className={`flex h-6 w-6 items-center justify-center rounded-md transition-colors ${
                          isMenuOpen
                            ? 'bg-slate-700 text-white opacity-100'
                            : 'text-slate-400 opacity-50 group-hover:opacity-100 hover:bg-slate-700/80 hover:text-white'
                        }`}
                        title="Session actions"
                        aria-label={`Actions for ${sess.name}`}
                      >
                        <MoreVertical className="h-3.5 w-3.5" />
                      </button>

                      {isMenuOpen && (
                        <div
                          className={`absolute right-0 z-50 w-44 rounded-lg border border-slate-700/90 bg-slate-900/98 p-1 text-xs shadow-xl shadow-black/80 backdrop-blur-md ${
                            sessionMenuUpward ? 'bottom-7' : 'top-7'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              setOpenSessionMenuId(null);
                              void handleToggleFavorite(sess);
                            }}
                            className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-slate-200 hover:bg-slate-800"
                          >
                            <Star
                              className={`h-3.5 w-3.5 ${
                                sess.favorite
                                  ? 'text-amber-400 fill-amber-400'
                                  : 'text-amber-400'
                              }`}
                            />
                            <span>{sess.favorite ? 'Unpin Favorite' : 'Pin to Favorites'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setOpenSessionMenuId(null);
                              setEditingSession(sess);
                            }}
                            className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-slate-200 hover:bg-slate-800"
                          >
                            <Edit2 className="h-3.5 w-3.5 text-indigo-400" />
                            <span>Edit</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setOpenSessionMenuId(null);
                              void handleDuplicateSession(sess);
                            }}
                            className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-slate-200 hover:bg-slate-800"
                          >
                            <Copy className="h-3.5 w-3.5 text-cyan-400" />
                            <span>Duplicate</span>
                          </button>
                          <div className="my-1 border-t border-slate-800" />
                          <button
                            type="button"
                            onClick={async () => {
                              setOpenSessionMenuId(null);
                              await api.deleteSession(sess.id);
                              refreshAll();
                            }}
                            className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-rose-300 hover:bg-rose-500/15"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            <span>Delete</span>
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              };

              const isFavCollapsed = !isSearching && favoritesCollapsed;
              const selectedInFavs = favoriteSessions.filter((s) =>
                selectedSessionIds.includes(s.id)
              ).length;
              const allFavSelected =
                favoriteSessions.length > 0 && selectedInFavs === favoriteSessions.length;
              const someFavSelected = selectedInFavs > 0 && !allFavSelected;

              return (
                <>
                  {favoriteSessions.length > 0 && (
                    <div className="pb-1.5 border-b border-slate-800/80">
                      <div className="group/folder flex items-center justify-between rounded-md px-1.5 py-1 hover:bg-slate-800/60 transition-colors">
                        <button
                          type="button"
                          onClick={() => setFavoritesCollapsed((v) => !v)}
                          className="flex flex-1 items-center gap-1.5 min-w-0 py-0.5 text-left text-[11px] font-semibold uppercase tracking-wider text-amber-300/90 hover:text-amber-200"
                        >
                          {showCheckboxes && (
                            <span
                              role="checkbox"
                              aria-checked={allFavSelected}
                              onClick={(e) => {
                                e.stopPropagation();
                                toggleFolderSelection(favoriteSessions);
                              }}
                              className="shrink-0 text-amber-400 hover:text-amber-300"
                              title="Select all favorite servers"
                            >
                              {allFavSelected ? (
                                <CheckSquare className="h-3.5 w-3.5" />
                              ) : someFavSelected ? (
                                <MinusSquare className="h-3.5 w-3.5" />
                              ) : (
                                <Square className="h-3.5 w-3.5 text-slate-500" />
                              )}
                            </span>
                          )}
                          {isFavCollapsed ? (
                            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-500" />
                          ) : (
                            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-500" />
                          )}
                          <Star className="h-3.5 w-3.5 shrink-0 text-amber-400 fill-amber-400" />
                          <span className="truncate">Favorites</span>
                        </button>

                        <div className="flex items-center gap-1 shrink-0 ml-1">
                          {favoriteSessions.length >= 2 && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                openClusterSessions(favoriteSessions, true);
                              }}
                              className="opacity-0 group-hover/folder:opacity-100 focus:opacity-100 inline-flex items-center gap-1 rounded border border-amber-500/40 bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-200 hover:bg-amber-500/30 transition-opacity"
                              title={`Open all ${favoriteSessions.length} favorite servers in Cluster Grid + Broadcast`}
                            >
                              <Layers className="h-2.5 w-2.5" />
                              <span>Open All</span>
                            </button>
                          )}
                          <span className="rounded bg-amber-500/15 px-1.5 py-0.2 text-[10px] font-mono text-amber-300">
                            {favoriteSessions.length}
                          </span>
                        </div>
                      </div>

                      {!isFavCollapsed && (
                        <div className="mt-1 space-y-0.5 pl-2">
                          {favoriteSessions.map((sess) =>
                            renderSessionRow(sess, `fav:${sess.id}`, true)
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  {Object.entries(groupedSessions).map(([folder, items]) => {
                    const isCollapsed = !isSearching && !!collapsedFolders[folder];
                    const selectedInFolder = items.filter((s) =>
                      selectedSessionIds.includes(s.id)
                    ).length;
                    const allFolderSelected = items.length > 0 && selectedInFolder === items.length;
                    const someFolderSelected = selectedInFolder > 0 && !allFolderSelected;

                    return (
                      <div key={folder}>
                        <div className="group/folder flex items-center justify-between rounded-md px-1.5 py-1 hover:bg-slate-800/60 transition-colors">
                          <button
                            type="button"
                            onClick={() => toggleFolder(folder)}
                            className="flex flex-1 items-center gap-1.5 min-w-0 py-0.5 text-left text-[11px] font-semibold uppercase tracking-wider text-slate-400 hover:text-slate-200"
                          >
                            {showCheckboxes && (
                              <span
                                role="checkbox"
                                aria-checked={allFolderSelected}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  toggleFolderSelection(items);
                                }}
                                className="shrink-0 text-indigo-400 hover:text-indigo-300"
                                title={`Select all ${items.length} server(s) in ${folder}`}
                              >
                                {allFolderSelected ? (
                                  <CheckSquare className="h-3.5 w-3.5" />
                                ) : someFolderSelected ? (
                                  <MinusSquare className="h-3.5 w-3.5" />
                                ) : (
                                  <Square className="h-3.5 w-3.5 text-slate-500" />
                                )}
                              </span>
                            )}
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
                          </button>

                          <div className="flex items-center gap-1 shrink-0 ml-1">
                            {items.length >= 2 && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openClusterSessions(items, true);
                                }}
                                className="opacity-0 group-hover/folder:opacity-100 focus:opacity-100 inline-flex items-center gap-1 rounded border border-indigo-500/40 bg-indigo-500/15 px-1.5 py-0.5 text-[10px] font-medium text-indigo-200 hover:bg-indigo-500/30 transition-opacity"
                                title={`Open all ${items.length} servers in "${folder}" in Cluster Grid + Broadcast`}
                              >
                                <Layers className="h-2.5 w-2.5" />
                                <span>Open All</span>
                              </button>
                            )}
                            <span className="rounded bg-slate-800/90 px-1.5 py-0.2 text-[10px] font-mono text-slate-400">
                              {items.length}
                            </span>
                          </div>
                        </div>

                        {!isCollapsed && (
                          <div className="mt-1 space-y-0.5 pl-2">
                            {items.map((sess) =>
                              renderSessionRow(sess, `folder:${folder}:${sess.id}`, false)
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </>
              );
            })()}
          </div>

          {validSelectedSessions.length > 0 && (
            <div className="border-t border-indigo-500/30 bg-slate-950/95 p-2.5 space-y-2 shrink-0">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-semibold text-indigo-300">
                  {validSelectedSessions.length} server{validSelectedSessions.length === 1 ? '' : 's'} selected
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedSessionIds([]);
                    setMultiSelectMode(false);
                  }}
                  className="inline-flex items-center gap-0.5 text-slate-400 hover:text-white"
                >
                  <X className="h-3 w-3" />
                  <span>Clear</span>
                </button>
              </div>
              <div className="flex flex-col gap-1.5">
                <button
                  type="button"
                  onClick={() => openClusterSessions(validSelectedSessions, true)}
                  className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-indigo-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500 transition-colors"
                >
                  <Layers className="h-3.5 w-3.5" />
                  <span>
                    Open {validSelectedSessions.length} Tiled + Broadcast
                  </span>
                </button>
                {validSelectedSessions.length > 1 && (
                  <button
                    type="button"
                    onClick={() => openClusterSessions(validSelectedSessions, false)}
                    className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/90 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:bg-slate-700 transition-colors"
                  >
                    <Play className="h-3 w-3 text-emerald-400" />
                    <span>Open {validSelectedSessions.length} Tiled Only</span>
                  </button>
                )}
              </div>
            </div>
          )}

          {toast && (
            <div className="border-t border-slate-800 bg-slate-950 px-3 py-2 text-[11px] text-indigo-300">
              {toast}
            </div>
          )}
        </aside>
      )}

      <main className="flex flex-1 flex-col min-w-0">
        <header className="relative flex h-10 items-center justify-between border-b border-slate-800 bg-slate-900/40 px-2 gap-2">
          {/* Left: Sidebar reveal button + Draggable Single-Line Tabs */}
          <div className="flex flex-1 items-center gap-1.5 min-w-0">
            {(!sidebarOpen || !sidebarPinned) && (
              <button
                type="button"
                onClick={() => updateSidebarOpen(!sidebarOpen)}
                onMouseEnter={() => {
                  if (!sidebarPinned) updateSidebarOpen(true);
                }}
                className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md border transition-colors ${
                  sidebarOpen
                    ? 'border-indigo-500/50 bg-indigo-500/20 text-indigo-300'
                    : 'border-slate-700/80 bg-slate-800/70 text-slate-300 hover:border-indigo-500/50 hover:text-white'
                }`}
                title={
                  sidebarPinned
                    ? 'Show Session Manager (Ctrl+B)'
                    : 'Open Session Manager (Auto-hide mode)'
                }
              >
                <PanelLeft className="h-3.5 w-3.5" />
              </button>
            )}

            <div className="nedshell-tabs-scroll flex flex-1 items-center gap-1 overflow-x-auto min-w-0 py-0.5">
              {tabs.map((t) => {
                const focused = t.tabId === activeTabId;
                const inSplit = isSplit && visiblePaneIds.includes(t.tabId);
                const isRec = !!recordingByTab[t.tabId]?.isRecording;
                const tabAlert = tabAlerts[t.tabId];
                const label = t.customTitle || t.session.name;
                const tabTheme = resolveSessionTabTheme(t.session);
                const isDropTarget = dragOverTabId === t.tabId && draggedTabId !== t.tabId;

                return (
                  <div
                    key={t.tabId}
                    draggable
                    onDragStart={(e) => {
                      setDraggedTabId(t.tabId);
                      e.dataTransfer.effectAllowed = 'move';
                      e.dataTransfer.setData('text/plain', t.tabId);
                    }}
                    onDragOver={(e) => {
                      e.preventDefault();
                      e.dataTransfer.dropEffect = 'move';
                      if (dragOverTabId !== t.tabId) {
                        setDragOverTabId(t.tabId);
                      }
                    }}
                    onDragLeave={() => {
                      if (dragOverTabId === t.tabId) {
                        setDragOverTabId(null);
                      }
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      const srcId = draggedTabId || e.dataTransfer.getData('text/plain');
                      if (srcId) reorderTabs(srcId, t.tabId);
                      setDraggedTabId(null);
                      setDragOverTabId(null);
                    }}
                    onDragEnd={() => {
                      setDraggedTabId(null);
                      setDragOverTabId(null);
                    }}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      setShowToolsMenu(false);
                      setRenamingTabId(null);
                      setRenameDraft(label);
                      const clampedX = Math.min(e.clientX, window.innerWidth - 220);
                      const clampedY = Math.min(e.clientY, window.innerHeight - 280);
                      setTabContextMenu({ tabId: t.tabId, x: clampedX, y: clampedY });
                    }}
                    onClick={() => selectTab(t.tabId)}
                    title={
                      tabAlert
                        ? `${label} — Alert: ${tabAlert.detail}`
                        : `${label} (${t.session.username}@${t.session.host}) — Right-click for tab options, drag to reorder`
                    }
                    className={`flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 py-1 text-xs cursor-pointer border transition-colors select-none ${isDropTarget ? 'border-l-2 border-l-cyan-400' : ''} ${
                      draggedTabId === t.tabId ? 'opacity-50' : ''
                    } ${
                      focused || broadcastMode
                        ? broadcastMode
                          ? 'border-amber-500/50 bg-slate-800 text-white'
                          : tabTheme
                          ? tabTheme.tabFocusedClass
                          : 'border-indigo-500/50 bg-slate-800 text-white'
                        : tabAlert
                        ? 'border-amber-500/60 bg-amber-500/10 text-amber-100'
                        : tabTheme
                        ? tabTheme.tabUnfocusedClass
                        : inSplit
                        ? 'border-cyan-500/30 bg-slate-800/60 text-slate-200'
                        : 'border-transparent text-slate-400 hover:bg-slate-800/40 hover:text-slate-200'
                    }`}
                  >
                    <TerminalIcon
                      className={`h-3.5 w-3.5 shrink-0 ${
                        broadcastMode
                          ? 'text-amber-400'
                          : tabTheme
                          ? tabTheme.tabIconClass
                          : focused
                          ? 'text-emerald-400'
                          : tabAlert
                          ? 'text-amber-400'
                          : inSplit
                          ? 'text-cyan-400'
                          : 'text-slate-500'
                      }`}
                    />
                    <span className="font-medium whitespace-nowrap">{label}</span>
                    {tabAlert && (
                      <span
                        className={`inline-flex items-center gap-0.5 rounded-full px-1.5 py-0 font-mono text-[9px] font-bold animate-pulse ${
                          tabAlert.kind === 'pattern'
                            ? 'bg-rose-500/30 text-rose-200 border border-rose-500/50'
                            : 'bg-amber-500/30 text-amber-200 border border-amber-500/50'
                        }`}
                      >
                        <Bell className="h-2.5 w-2.5" />
                        {tabAlert.count}
                      </span>
                    )}
                    {isRec && (
                      <span
                        className="h-2 w-2 shrink-0 rounded-full bg-rose-500 animate-pulse"
                        title="Recording active"
                      />
                    )}
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        closeTab(t.tabId);
                      }}
                      className="ml-0.5 shrink-0 text-slate-500 hover:text-white"
                      title="Close Tab"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                );
              })}

              {/* Tabby-style New Localhost (+) and Command Palette buttons */}
              <div className="flex shrink-0 items-center gap-0.5 pl-0.5">
                <button
                  type="button"
                  onClick={() => openHostTerminal(false)}
                  className="flex h-7 w-7 items-center justify-center rounded-md text-slate-400 hover:bg-slate-800/80 hover:text-white transition-colors"
                  title="New Localhost Terminal"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setShowPalette(true)}
                  className="flex h-7 w-7 items-center justify-center rounded-md text-slate-400 hover:bg-slate-800/80 hover:text-indigo-300 transition-colors"
                  title="Command Palette & Quick Connect (Ctrl+K)"
                >
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.75"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="h-3.5 w-3.5"
                    aria-hidden="true"
                  >
                    <rect x="6" y="3" width="15" height="14" rx="2.5" />
                    <path d="M6 7.5h15" />
                    <circle cx="9" cy="5.25" r="0.65" fill="currentColor" stroke="none" />
                    <circle cx="11.5" cy="5.25" r="0.65" fill="currentColor" stroke="none" />
                    <path d="M3 8v10.5A2.5 2.5 0 0 0 5.5 21H17" />
                  </svg>
                </button>
              </div>
            </div>
          </div>

          {/* Right: Pinned Toolbar Items + Active State Auto-Pills + 3-Line Menu */}
          <div className="flex items-center gap-1.5 shrink-0">

            {isPinned('layout') && activeTab && (
              <div
                className="flex items-center rounded-md border border-slate-700 bg-slate-800/60 p-0.5 shrink-0"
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
                  title="Cluster Grid (Unlimited Tiled Panes)"
                >
                  <LayoutGrid className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            {activeTab &&
              tabs.length >= 2 &&
              (isPinned('broadcast') || broadcastMode) && (
                <button
                  onClick={() => setBroadcastMode((v) => !v)}
                  className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs border whitespace-nowrap ${
                    broadcastMode
                      ? 'border-amber-500 bg-amber-500/20 text-amber-300'
                      : 'border-slate-700 bg-slate-800/60 text-slate-300 hover:text-white'
                  }`}
                  title="Send keystrokes and snippets to all open tabs simultaneously"
                >
                  <Radio className="h-3.5 w-3.5" />
                  {broadcastMode ? `Broadcast (${broadcastTargetIds.length})` : 'Broadcast'}
                </button>
              )}

            {activeTab &&
              (isPinned('recording') || activeRec?.isRecording || activeRec?.hasRecording) &&
              renderRecordingControls()}

            {isPinned('replay') && (
              <button
                onClick={() =>
                  setReplayModal({
                    castData:
                      activeTab && activeRec?.hasRecording
                        ? tabRefs.current[activeTab.tabId]?.getCastData() ?? null
                        : null,
                    title: activeTab ? activeTabTitle : 'Session Replay',
                  })
                }
                className="flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-800/60 px-2.5 py-1 text-xs text-slate-300 hover:text-white whitespace-nowrap"
                title="Open Session Replay Player (.cast)"
              >
                <Play className="h-3.5 w-3.5 text-cyan-400" /> Replay
              </button>
            )}

            {isPinned('stats') && (
              <button
                onClick={toggleTelemetry}
                className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs border whitespace-nowrap ${
                  telemetryEnabled
                    ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300 hover:text-white'
                    : 'border-slate-700 bg-slate-800/60 text-slate-400 hover:text-white'
                }`}
                title="Toggle Live Host Health Footer Bar"
              >
                <Activity className="h-3.5 w-3.5" /> Stats
              </button>
            )}

            {isPinned('alerts') && (
              <button
                onClick={() => setShowAlertModal(true)}
                className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs border whitespace-nowrap ${
                  alertSettings.enabled
                    ? 'border-amber-500/40 bg-amber-500/15 text-amber-300 hover:text-white'
                    : 'border-slate-700 bg-slate-800/60 text-slate-400 hover:text-white'
                }`}
                title="Configure Background Tab Output Alerts & Bell"
              >
                <Bell className="h-3.5 w-3.5" /> Alerts
              </button>
            )}

            {isPinned('audit') && (
              <button
                data-drawer-toggle="true" onClick={() => setRightDrawer((d) => (d === 'audit' ? 'none' : 'audit'))}
                className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs border whitespace-nowrap ${
                  rightDrawer === 'audit'
                    ? 'border-emerald-500 bg-emerald-500/20 text-emerald-300'
                    : 'border-slate-700 bg-slate-800/60 text-slate-300 hover:text-white'
                }`}
                title="Open Activity & Connection Audit Log"
              >
                <ScrollText className="h-3.5 w-3.5 text-emerald-400" /> Audit
              </button>
            )}

            {isPinned('theme') && (
              <button
                onClick={() => setShowAppearanceModal(true)}
                className="flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-800/60 px-2.5 py-1 text-xs text-slate-300 hover:text-white whitespace-nowrap"
                title="Terminal Themes, Font & Cursor Settings"
              >
                <Palette className="h-3.5 w-3.5 text-cyan-400" /> Theme
              </button>
            )}

            {isPinned('tunnels') && (
              <button
                data-drawer-toggle="true" onClick={() => setRightDrawer((d) => (d === 'tunnels' ? 'none' : 'tunnels'))}
                className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs border whitespace-nowrap ${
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
            )}

            {isPinned('find') && activeTab && (
              <button
                onClick={() => tabRefs.current[activeTab.tabId]?.openSearch()}
                className="flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-800/60 px-2.5 py-1 text-xs text-slate-300 hover:text-white whitespace-nowrap"
                title="Search Terminal Buffer (Ctrl+Shift+F)"
              >
                <Search className="h-3.5 w-3.5" /> Find
              </button>
            )}

            {isPinned('snippets') && activeTab && (
              <button
                data-drawer-toggle="true" onClick={() => setRightDrawer((d) => (d === 'snippets' ? 'none' : 'snippets'))}
                className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs border whitespace-nowrap ${
                  rightDrawer === 'snippets'
                    ? 'border-indigo-500 bg-indigo-500/20 text-indigo-300'
                    : 'border-slate-700 bg-slate-800/60 text-slate-300 hover:text-white'
                }`}
              >
                <Code2 className="h-3.5 w-3.5" /> Snippets
              </button>
            )}

            {isPinned('sftp') && activeTab && !isLocalhostTab && (
              <button
                data-drawer-toggle="true" onClick={() => setRightDrawer((d) => (d === 'sftp' ? 'none' : 'sftp'))}
                className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs border whitespace-nowrap ${
                  rightDrawer === 'sftp'
                    ? 'border-indigo-500 bg-indigo-500/20 text-indigo-300'
                    : 'border-slate-700 bg-slate-800/60 text-slate-300 hover:text-white'
                }`}
              >
                <HardDrive className="h-3.5 w-3.5" /> SFTP
              </button>
            )}

            <button
              ref={toolsBtnRef} data-drawer-toggle="true"
              type="button"
              onClick={() => {
                setTabContextMenu(null);
                setShowToolsMenu((v) => !v);
              }}
              className={`relative flex h-7 w-8 shrink-0 items-center justify-center rounded-md border transition-colors ${
                showToolsMenu
                  ? 'border-indigo-500 bg-indigo-600/25 text-white'
                  : 'border-slate-700 bg-slate-800/70 text-slate-300 hover:border-indigo-500/50 hover:text-white'
              }`}
              title="Workspace Tools & Customize Top Bar"
              aria-label="Workspace Tools Menu"
            >
              <Menu className="h-4 w-4" />
              {menuHasActiveBadge && (
                <span className="absolute -top-0.5 -right-0.5 h-2 w-2 rounded-full bg-emerald-400 ring-2 ring-slate-900" />
              )}
            </button>
          </div>

          {/* 3-Line Dropdown Popover */}
          {showToolsMenu && (
            <div
              ref={toolsMenuRef}
              className="absolute right-2 top-11 z-50 w-80 max-h-[calc(100vh-3.5rem)] flex flex-col rounded-xl border border-slate-700/90 bg-slate-900/98 shadow-2xl shadow-black/80 backdrop-blur-md overflow-hidden"
            >
              <div className="flex items-center justify-between border-b border-slate-800 bg-slate-950/70 px-3.5 py-2.5">
                <div>
                  <div className="text-xs font-semibold text-white">Workspace Tools</div>
                  <div className="text-[10px] text-slate-400">
                    Click <span className="text-indigo-300 font-medium">Pin</span> to keep tools on
                    the top bar
                  </div>
                </div>
                <button
                  type="button"
                  onClick={resetPinnedItems}
                  className="flex items-center gap-1 rounded-md border border-slate-800 bg-slate-900 px-2 py-1 text-[10px] text-slate-400 hover:border-slate-700 hover:text-slate-200"
                  title="Restore default pinned top bar buttons"
                >
                  <RotateCcw className="h-2.5 w-2.5" /> Reset
                </button>
              </div>

              <div className="flex-1 overflow-y-auto divide-y divide-slate-800/80">
                {menuSections.map((section) => (
                  <div key={section.title} className="p-2">
                    <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                      {section.title}
                    </div>
                    <div className="space-y-0.5">
                      {section.items.map((item) => {
                        const pinned = isPinned(item.id);
                        return (
                          <div
                            key={item.id}
                            className={`flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 transition-colors ${
                              item.disabled
                                ? 'opacity-50'
                                : item.active
                                ? 'bg-indigo-500/10 hover:bg-indigo-500/15'
                                : 'hover:bg-slate-800/80'
                            }`}
                          >
                            <button
                              type="button"
                              disabled={item.disabled}
                              onClick={item.onTrigger}
                              className="flex flex-1 items-center gap-2.5 text-left min-w-0 disabled:cursor-not-allowed"
                            >
                              <span className="shrink-0">{item.icon}</span>
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1.5">
                                  <span className="text-xs font-medium text-slate-200 truncate">
                                    {item.label}
                                  </span>
                                  {item.badge && (
                                    <span className="shrink-0 rounded bg-emerald-500/20 px-1.5 py-0.2 font-mono text-[9px] font-semibold text-emerald-300">
                                      {item.badge}
                                    </span>
                                  )}
                                </div>
                                <div className="text-[10px] text-slate-400 truncate">
                                  {item.subtitle}
                                </div>
                              </div>
                            </button>

                            <button
                              type="button"
                              onClick={() => togglePinnedItem(item.id)}
                              className={`shrink-0 rounded-md p-1.5 transition-colors ${
                                pinned
                                  ? 'bg-indigo-500/20 text-indigo-300 hover:bg-indigo-500/30'
                                  : 'text-slate-500 hover:bg-slate-800 hover:text-slate-200'
                              }`}
                              title={pinned ? 'Unpin from top bar' : 'Pin to top bar'}
                            >
                              {pinned ? (
                                <Pin className="h-3.5 w-3.5" />
                              ) : (
                                <PinOff className="h-3.5 w-3.5" />
                              )}
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </header>

        {/* Right-Click Tab Context Menu */}
        {tabContextMenu && contextTab && (
          <div
            ref={tabMenuRef}
            style={{ left: tabContextMenu.x, top: tabContextMenu.y }}
            className="fixed z-50 w-56 rounded-xl border border-slate-700/90 bg-slate-900/98 p-1.5 text-xs shadow-2xl shadow-black/80 backdrop-blur-md"
          >
            {renamingTabId === contextTab.tabId ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  applyTabRename(contextTab.tabId, renameDraft);
                }}
                className="p-1 space-y-1.5"
              >
                <input
                  autoFocus
                  value={renameDraft}
                  onChange={(e) => setRenameDraft(e.target.value)}
                  placeholder={contextTab.session.name}
                  className="w-full rounded-md border border-indigo-500 bg-slate-950 px-2 py-1 text-xs text-white focus:outline-none"
                />
                <div className="flex justify-end gap-1">
                  <button
                    type="button"
                    onClick={() => applyTabRename(contextTab.tabId, '')}
                    className="rounded px-2 py-0.5 text-[11px] text-slate-400 hover:text-white"
                  >
                    Reset
                  </button>
                  <button
                    type="submit"
                    className="rounded bg-indigo-600 px-2.5 py-0.5 text-[11px] font-medium text-white hover:bg-indigo-500"
                  >
                    Save
                  </button>
                </div>
              </form>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setRenamingTabId(contextTab.tabId);
                    setRenameDraft(contextTab.customTitle || contextTab.session.name);
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-slate-200 hover:bg-slate-800"
                >
                  <Edit2 className="h-3.5 w-3.5 text-indigo-400" />
                  <span>Rename Tab</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    openSessionTab(contextTab.session);
                    setTabContextMenu(null);
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-slate-200 hover:bg-slate-800"
                >
                  <Copy className="h-3.5 w-3.5 text-cyan-400" />
                  <span>Duplicate Tab</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    tabRefs.current[contextTab.tabId]?.reconnect();
                    setTabContextMenu(null);
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-slate-200 hover:bg-slate-800"
                >
                  <RefreshCw className="h-3.5 w-3.5 text-emerald-400" />
                  <span>Reconnect Session</span>
                </button>

                {tabs.length >= 2 && (
                  <button
                    type="button"
                    onClick={() => splitSideBySideWithTab(contextTab.tabId)}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-slate-200 hover:bg-slate-800"
                  >
                    <Columns className="h-3.5 w-3.5 text-indigo-400" />
                    <span>Split Side-by-Side</span>
                  </button>
                )}

                <div className="my-1 border-t border-slate-800" />

                <button
                  type="button"
                  disabled={tabs.length <= 1}
                  onClick={() => {
                    closeOtherTabs(contextTab.tabId);
                    setTabContextMenu(null);
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-slate-300 hover:bg-slate-800 disabled:opacity-40"
                >
                  <span>Close Other Tabs</span>
                </button>

                <button
                  type="button"
                  disabled={contextTabIdx === -1 || contextTabIdx >= tabs.length - 1}
                  onClick={() => {
                    closeTabsToRight(contextTab.tabId);
                    setTabContextMenu(null);
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-slate-300 hover:bg-slate-800 disabled:opacity-40"
                >
                  <span>Close Tabs to the Right</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    closeTab(contextTab.tabId);
                    setTabContextMenu(null);
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-rose-300 hover:bg-rose-500/15"
                >
                  <X className="h-3.5 w-3.5" />
                  <span>Close Tab</span>
                </button>
              </>
            )}
          </div>
        )}

        {broadcastMode && tabs.length >= 2 && (
          <div className="flex items-center justify-between border-b border-amber-500/30 bg-amber-950/50 px-3 py-1 text-xs text-amber-200">
            <span>
              <strong>Broadcast Input Active:</strong> Keystrokes are being sent to all{' '}
              {broadcastTargetIds.length} active {isSplit ? 'tiled panes' : 'open tabs'} simultaneously.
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
                    style={getSlotStyle(layoutMode, slotIndex, colSplitPct, rowSplitPct, visiblePaneIds.length + emptySlots.length)}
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
                            {t.customTitle || t.session.name}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                ))}

                {(layoutMode === 'cols' || (layoutMode === 'grid' && visiblePaneIds.length + emptySlots.length >= 2 && visiblePaneIds.length + emptySlots.length <= 4)) && (
                  <div
                    onMouseDown={(e) => startResizeDrag('col', e)}
                    onDoubleClick={() => setColSplitPct(50)}
                    title="Drag to resize columns (double-click to reset)"
                    style={{ left: `calc(${colSplitPct}% - 3px)` }}
                    className="absolute top-0 bottom-0 z-20 w-1.5 cursor-col-resize bg-slate-800/90 hover:bg-indigo-500 transition-colors"
                  />
                )}

                {(layoutMode === 'rows' || (layoutMode === 'grid' && visiblePaneIds.length + emptySlots.length >= 3 && visiblePaneIds.length + emptySlots.length <= 4)) && (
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
                  const label = t.customTitle || t.session.name;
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
                          ? getSlotStyle(layoutMode, paneIndex, colSplitPct, rowSplitPct, visiblePaneIds.length + emptySlots.length)
                          : undefined
                      }
                      splitMode={isSplit}
                      sessionLabel={label}
                      sessionSubtitle={`${t.session.username}@${t.session.host}`}
                      settings={terminalSettings}
                      alertSettings={alertSettings}
                      telemetryEnabled={telemetryEnabled}
                      broadcastMode={broadcastMode}
                      onBroadcastData={broadcastData}
                      onBackgroundAlert={(alert) => handleBackgroundAlert(t.tabId, label, alert)}
                      onFocusPane={() => {
                        setActiveTabId(t.tabId);
                        clearTabAlert(t.tabId);
                      }}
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

            {/* Background Tab Alert Jump Toast */}
            {alertToast && (
              <div className="fixed bottom-11 right-5 z-40 flex items-center gap-3 rounded-xl border border-amber-500/40 bg-slate-900/95 px-3.5 py-2.5 shadow-2xl shadow-black/80 backdrop-blur-md max-w-md">
                <div
                  className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border ${
                    alertToast.kind === 'pattern'
                      ? 'border-rose-500/40 bg-rose-500/15 text-rose-300'
                      : 'border-amber-500/40 bg-amber-500/15 text-amber-300'
                  }`}
                >
                  <Bell className="h-4 w-4 animate-bounce" />
                </div>
                <div className="min-w-0 flex-1 text-xs">
                  <div className="font-semibold text-white truncate">{alertToast.tabTitle}</div>
                  <div className="font-mono text-[11px] text-slate-300 truncate">
                    {alertToast.detail}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => selectTab(alertToast.tabId)}
                  className="shrink-0 rounded-lg bg-indigo-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-indigo-500"
                >
                  Switch
                </button>
                <button
                  type="button"
                  onClick={() => setAlertToast(null)}
                  className="shrink-0 text-slate-400 hover:text-white"
                  title="Dismiss"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
          </div>

          {rightDrawer === 'audit' && (
            <AuditLogDrawer onClose={() => setRightDrawer('none')} />
          )}

          {rightDrawer === 'tunnels' && (
            <TunnelsDrawer
              sessions={sessions}
              tunnels={tunnels}
              onChanged={refreshAll}
              onClose={() => setRightDrawer('none')}
            />
          )}

          {activeTab && !isLocalhostTab && rightDrawer === 'sftp' && (
            <SftpDrawer
              sessionId={activeTab.session.id}
              sessions={sessions}
              onClose={() => setRightDrawer('none')}
            />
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

      {pendingSnippetVars && (
        <SnippetVariablesModal
          title={pendingSnippetVars.title}
          commandTemplate={pendingSnippetVars.command}
          autoEnter={pendingSnippetVars.autoEnter}
          broadcastMode={broadcastMode}
          openTabCount={tabs.length}
          onExecute={(resolved, sendEnter) => {
            const title = pendingSnippetVars.title;
            setPendingSnippetVars(null);
            executeResolvedSnippet(resolved, sendEnter, title);
          }}
          onClose={() => setPendingSnippetVars(null)}
        />
      )}

      {showAlertModal && (
        <AlertSettingsModal
          settings={alertSettings}
          onChange={updateAlertSettings}
          onClose={() => setShowAlertModal(false)}
        />
      )}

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
          onCredentialsChanged={refreshAll}
          onSaved={refreshAll}
          onClose={() => setEditingSession(undefined)}
        />
      )}
    </div>
  );
}
