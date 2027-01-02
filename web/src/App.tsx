import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type ComponentType,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import {
  DEFAULT_SHORTCUTS,
  SHORTCUT_DEFINITIONS,
  formatBindingFromEvent,
  loadShortcuts,
  saveShortcuts,
  matchesShortcut,
  loadTabJumpModifier,
  saveTabJumpModifier,
  type ShortcutActionId,
  type ShortcutBinding,
  type ShortcutMap,
  type TabJumpModifier,
  mergeShortcutsMap,
} from './shortcutConfig';
import {
  ClipboardList,
  EyeOff,
  Eye, Maximize2, Minimize2, Activity,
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
  Terminal,
  FileUp,
  Folder,
  FolderOpen,
  FolderPlus,
  HardDrive,
  KeyRound,
  Layers,
  LayoutGrid,
  Lock,
  Unlock,
  LogOut,
  Menu,
  MinusSquare,
  Monitor,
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
  Shield,
  ShieldCheck,
  Square,
  Star,
  Terminal as TerminalIcon,
  Trash2,
  X,
  Zap,   Clock,
  Keyboard,
  MonitorDown,
  Home,
  Network,
  ExternalLink,
  PanelTop,
  Sparkles,
} from 'lucide-react';
import { loadAlertSettings, saveAlertSettings, type AlertSettings } from './alertConfig';
import { api, type UpdateProgress } from './api';
import { BrandLogo } from './components/BrandLogo';
import { WeatherWidget } from './components/WeatherWidget';
import { NetworkInfoCard } from './components/NetworkInfoCard';
import { AboutModal, formatUpdateBytes, formatUpdateETA, loadCheckUpdateOnLogin } from './components/AboutModal';
import type { PaletteAction } from './components/CommandPaletteModal';
import { LoginModal } from './components/LoginModal';
import { SearchableSelect } from './components/SearchableSelect';
import { TerminalTab, type TerminalTabHandle } from './components/TerminalTab';

function lazyNamed<T extends ComponentType<any>>(
  loader: () => Promise<{ default: T }>,
  fallback: ReactNode = null
) {
  const Comp = lazy(loader);
  return function SuspendedLazy(props: ComponentProps<T>) {
    return (
      <Suspense fallback={fallback}>
        <Comp {...props} />
      </Suspense>
    );
  };
}

const remoteViewerFallback = (
  <div className="flex flex-1 items-center justify-center bg-slate-950 text-xs text-slate-400">
    Loading remote display viewer...
  </div>
);

const AlertSettingsModal = lazyNamed(() =>
  import('./components/AlertSettingsModal').then((m) => ({ default: m.AlertSettingsModal }))
);
const AuditLogDrawer = lazyNamed(() =>
  import('./components/AuditLogDrawer').then((m) => ({ default: m.AuditLogDrawer }))
);
const CommandPaletteModal = lazyNamed(() =>
  import('./components/CommandPaletteModal').then((m) => ({ default: m.CommandPaletteModal }))
);
const ExportSessionsModal = lazyNamed(() =>
  import('./components/ExportSessionsModal').then((m) => ({ default: m.ExportSessionsModal }))
);
const ImportConfigModal = lazyNamed(() =>
  import('./components/ImportConfigModal').then((m) => ({ default: m.ImportConfigModal }))
);
const KnownHostsModal = lazyNamed(() =>
  import('./components/KnownHostsModal').then((m) => ({ default: m.KnownHostsModal }))
);
const QuickConnectModal = lazyNamed(() =>
  import('./components/QuickConnectModal').then((m) => ({ default: m.QuickConnectModal }))
);
const SessionModal = lazyNamed(() =>
  import('./components/SessionModal').then((m) => ({ default: m.SessionModal }))
);
const SessionReplayModal = lazyNamed(() =>
  import('./components/SessionReplayModal').then((m) => ({ default: m.SessionReplayModal }))
);
const SftpDrawer = lazyNamed(() =>
  import('./components/SftpDrawer').then((m) => ({ default: m.SftpDrawer }))
);
const SnippetsDrawer = lazyNamed(() =>
  import('./components/SnippetsDrawer').then((m) => ({ default: m.SnippetsDrawer }))
);
const SnippetVariablesModal = lazyNamed(() =>
  import('./components/SnippetVariablesModal').then((m) => ({ default: m.SnippetVariablesModal }))
);
const StorageSettingsModal = lazyNamed(() =>
  import('./components/StorageSettingsModal').then((m) => ({ default: m.StorageSettingsModal }))
);
const ClipboardHistoryModal = lazyNamed(() =>
  import('./components/ClipboardHistoryModal').then((m) => ({ default: m.ClipboardHistoryModal }))
);
const TerminalAppearancePopover = lazyNamed(() =>
  import('./components/TerminalAppearancePopover').then((m) => ({
    default: m.TerminalAppearancePopover,
  }))
);
const RdpTab = lazyNamed(
  () => import('./components/RdpTab').then((m) => ({ default: m.RdpTab })),
  remoteViewerFallback
);
const VncTab = lazyNamed(
  () => import('./components/VncTab').then((m) => ({ default: m.VncTab })),
  remoteViewerFallback
);
const TunnelsDrawer = lazyNamed(() =>
  import('./components/TunnelsDrawer').then((m) => ({ default: m.TunnelsDrawer }))
);
const VpnDrawer = lazyNamed(() =>
  import('./components/VpnDrawer').then((m) => ({ default: m.VpnDrawer }))
);
const TopologyMapModal = lazyNamed(() =>
  import('./components/TopologyMapModal').then((m) => ({ default: m.TopologyMapModal }))
);
const VaultModal = lazyNamed(() =>
  import('./components/VaultModal').then((m) => ({ default: m.VaultModal }))
);
import { parseSessionTags, resolveSessionTabTheme } from './envTheme';
import { formatDuration } from './sessionRecorder';
import { extractSnippetVars } from './snippetVars';
import {
  loadTerminalSettings,
  parseTerminalSettingsObject,
  saveTerminalSettings,
  type TerminalSettings,
} from './terminalConfig';
import type { CredentialMeta, Folder as FolderItem, OpenTab, Session, Snippet, TunnelItem, VaultStatus, VpnProfile, VpnStatus,
} from './types';

const COLLAPSED_FOLDERS_KEY = 'nedshell_collapsed_folders';
const RECENT_SESSIONS_KEY = 'nedshell_recent_sessions';
const RECENT_FOLDERS_KEY = 'nedshell_recent_folders';
const RECENT_TUNNELS_KEY = 'nedshell_recent_tunnels';

const FOLDER_PALETTES = [
  {
    iconClosed: 'text-amber-400/90',
    iconOpen: 'text-amber-400',
    iconWrap: 'bg-amber-500/12 border-amber-500/30',
    headerBg: 'bg-amber-500/[0.05] hover:bg-amber-500/[0.10] border-amber-500/20',
    badge: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  },
  {
    iconClosed: 'text-cyan-400/90',
    iconOpen: 'text-cyan-400',
    iconWrap: 'bg-cyan-500/12 border-cyan-500/30',
    headerBg: 'bg-cyan-500/[0.05] hover:bg-cyan-500/[0.10] border-cyan-500/20',
    badge: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30',
  },
  {
    iconClosed: 'text-emerald-400/90',
    iconOpen: 'text-emerald-400',
    iconWrap: 'bg-emerald-500/12 border-emerald-500/30',
    headerBg: 'bg-emerald-500/[0.05] hover:bg-emerald-500/[0.10] border-emerald-500/20',
    badge: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  },
  {
    iconClosed: 'text-violet-400/90',
    iconOpen: 'text-violet-400',
    iconWrap: 'bg-violet-500/12 border-violet-500/30',
    headerBg: 'bg-violet-500/[0.05] hover:bg-violet-500/[0.10] border-violet-500/20',
    badge: 'bg-violet-500/15 text-violet-300 border-violet-500/30',
  },
  {
    iconClosed: 'text-sky-400/90',
    iconOpen: 'text-sky-400',
    iconWrap: 'bg-sky-500/12 border-sky-500/30',
    headerBg: 'bg-sky-500/[0.05] hover:bg-sky-500/[0.10] border-sky-500/20',
    badge: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
  },
  {
    iconClosed: 'text-teal-400/90',
    iconOpen: 'text-teal-400',
    iconWrap: 'bg-teal-500/12 border-teal-500/30',
    headerBg: 'bg-teal-500/[0.05] hover:bg-teal-500/[0.10] border-teal-500/20',
    badge: 'bg-teal-500/15 text-teal-300 border-teal-500/30',
  },
];

function getFolderStyle(folder: string) {
  if (folder === 'General') {
    return {
      iconClosed: 'text-sky-400/90',
      iconOpen: 'text-sky-400',
      iconWrap: 'bg-sky-500/10 border-sky-500/25',
      headerBg: 'bg-slate-800/50 hover:bg-slate-800/80 border-slate-700/60',
      badge: 'bg-slate-800/95 text-slate-300 border-slate-700/80',
    };
  }
  let hash = 0;
  for (let i = 0; i < folder.length; i++) {
    hash = (hash * 31 + folder.charCodeAt(i)) >>> 0;
  }
  return FOLDER_PALETTES[hash % FOLDER_PALETTES.length];
}

const FOLDER_COLORS_KEY = 'nedshell_folder_colors_v1';
const FOLDER_COLOR_LABELS = [
  'Indigo',
  'Cyan',
  'Emerald',
  'Amber',
  'Rose',
  'Violet',
  'Orange',
  'Teal',
];

function loadFolderColors(): Record<string, number> {
  try {
    const raw = localStorage.getItem(FOLDER_COLORS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, number>) : {};
  } catch {
    return {};
  }
}

function resolveFolderPalette(folder: string, customColors: Record<string, number>) {
  const idx = customColors[folder];
  if (typeof idx === 'number' && idx >= 0 && idx < FOLDER_PALETTES.length) {
    return FOLDER_PALETTES[idx];
  }
  return getFolderStyle(folder);
}
const TELEMETRY_ENABLED_KEY = 'nedshell_telemetry_enabled';
const SIDEBAR_PINNED_KEY = 'nedshell_sidebar_pinned';
const SIDEBAR_OPEN_KEY = 'nedshell_sidebar_open';
const SIDEBAR_WIDTH_KEY = 'nedshell_sidebar_width';
const DEFAULT_SIDEBAR_WIDTH = 288;
const MIN_SIDEBAR_WIDTH = 220;
const MAX_SIDEBAR_WIDTH = 560;
const PINNED_TOOLBAR_KEY = 'nedshell_pinned_toolbar';
const TOOLBAR_LOCKED_KEY = 'nedshell_toolbar_locked_v1';
const FS_HIDE_TOPBAR_KEY = 'nedshell_fs_hide_topbar';
const FS_HIDE_SIDEBAR_KEY = 'nedshell_fs_hide_sidebar';
const RESTORE_TABS_KEY = 'nedshell_restore_tabs_v1';
const SAVED_TABS_KEY = 'nedshell_saved_tabs_v1';
const SAVED_WORKSPACES_KEY = 'nedshell_saved_workspaces_v1';

interface SavedWorkspaceTab {
  sessionId: string;
  type?: Session['type'];
  label: string;
}

interface SavedWorkspace {
  id: string;
  name: string;
  description?: string;
  layoutMode: LayoutMode;
  tabs: SavedWorkspaceTab[];
  tunnelIds: string[];
  updatedAt: string;
}

interface PersistedTabSnapshot {
  tabs: Array<{
    tabId: string;
    sessionId: string;
    type?: Session['type'];
    customTitle?: string;
  }>;
  activeTabId: string | null;
  layoutMode: LayoutMode;
  paneTabIds: string[];
}

type LayoutMode = 'single' | 'cols' | 'rows' | 'grid';

type ToolbarItemId =
  | 'layout'
  | 'theme'
  | 'shortcuts'
  | 'fullscreen'
  | 'snippets'
  | 'sftp'
  | 'tunnels'
  | 'vpn'
  | 'topology'
  | 'broadcast'
  | 'recording'
  | 'replay'
  | 'stats'
  | 'alerts'
  | 'audit'
  | 'clipboard-history'
  | 'find';

const DEFAULT_PINNED_ITEMS: ToolbarItemId[] = ['layout', 'theme', 'shortcuts', 'fullscreen', 'snippets', 'sftp'];

const ALL_TOOLBAR_IDS: ToolbarItemId[] = [
  'layout',
  'theme',
  'shortcuts',
  'fullscreen',
  'snippets',
  'sftp',
  'tunnels',
  'topology',
  'broadcast',
  'recording',
  'replay',
  'stats',
  'alerts',
  'audit',
  'clipboard-history',
  'find',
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

function sanitizePinnedToolbarList(input: unknown): ToolbarItemId[] | null {
  if (!Array.isArray(input)) return null;
  const seen = new Set<ToolbarItemId>();
  const valid: ToolbarItemId[] = [];
  for (const raw of input) {
    if (typeof raw === 'string' && ALL_TOOLBAR_IDS.includes(raw as ToolbarItemId)) {
      const id = raw as ToolbarItemId;
      if (!seen.has(id)) {
        seen.add(id);
        valid.push(id);
      }
    }
  }
  return valid;
}

function loadPinnedToolbar(): ToolbarItemId[] {
  try {
    const raw = localStorage.getItem(PINNED_TOOLBAR_KEY);
    if (!raw) return DEFAULT_PINNED_ITEMS;
    const valid = sanitizePinnedToolbarList(JSON.parse(raw));
    return valid ?? DEFAULT_PINNED_ITEMS;
  } catch {
    return DEFAULT_PINNED_ITEMS;
  }
}

function maxPanesForLayout(mode: LayoutMode): number {
  if (mode === 'single') return 1;
  return Number.POSITIVE_INFINITY;
}

function normalizeSplitWeights(weights: number[] | undefined, count: number): number[] {
  if (count <= 0) return [];
  if (weights && weights.length === count) {
    const sum = weights.reduce((acc, v) => acc + v, 0);
    if (sum > 0) return weights.map((v) => (v / sum) * 100);
  }
  return Array.from({ length: count }, () => 100 / count);
}

function getSlotStyle(
  mode: LayoutMode,
  slotIndex: number,
  colSplitPct: number,
  rowSplitPct: number,
  totalVisible = 2,
  colWeights?: number[],
  rowWeights?: number[]
): CSSProperties {
  if (mode === 'single' || totalVisible <= 1) {
    return { position: 'absolute', inset: 0 };
  }
  if (mode === 'cols' || (mode === 'grid' && totalVisible === 2)) {
    const weights =
      totalVisible === 2
        ? [colSplitPct, 100 - colSplitPct]
        : normalizeSplitWeights(colWeights, totalVisible);
    const leftPct = weights.slice(0, slotIndex).reduce((acc, v) => acc + v, 0);
    const wPct = weights[slotIndex] ?? 100 / totalVisible;
    const leftPad = slotIndex > 0 ? 3 : 0;
    const rightPad = slotIndex < totalVisible - 1 ? 3 : 0;
    return {
      position: 'absolute',
      top: 0,
      bottom: 0,
      left: `calc(${leftPct}% + ${leftPad}px)`,
      width: `calc(${wPct}% - ${leftPad + rightPad}px)`,
    };
  }
  if (mode === 'rows') {
    const weights =
      totalVisible === 2
        ? [rowSplitPct, 100 - rowSplitPct]
        : normalizeSplitWeights(rowWeights, totalVisible);
    const topPct = weights.slice(0, slotIndex).reduce((acc, v) => acc + v, 0);
    const hPct = weights[slotIndex] ?? 100 / totalVisible;
    const topPad = slotIndex > 0 ? 3 : 0;
    const bottomPad = slotIndex < totalVisible - 1 ? 3 : 0;
    return {
      position: 'absolute',
      left: 0,
      right: 0,
      top: `calc(${topPct}% + ${topPad}px)`,
      height: `calc(${hPct}% - ${topPad + bottomPad}px)`,
    };
  }

  if (totalVisible === 3) {
    if (slotIndex === 2) {
      return {
        position: 'absolute',
        bottom: 0,
        left: 0,
        right: 0,
        height: `calc(${100 - rowSplitPct}% - 3px)`,
      };
    }
    const isLeft = slotIndex === 0;
    return {
      position: 'absolute',
      top: 0,
      ...(isLeft ? { left: 0 } : { right: 0 }),
      width: `calc(${isLeft ? colSplitPct : 100 - colSplitPct}% - 3px)`,
      height: `calc(${rowSplitPct}% - 3px)`,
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

interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[];
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
  prompt(): Promise<void>;
}

export default function App() {
  const [initialStatusLoaded, setInitialStatusLoaded] = useState(false);
  const [status, setStatus] = useState<VaultStatus>({
    auth_enabled: false,
    authenticated: true,
    initialized: false,
    unlocked: false,
    sync_enabled: false,
    auto_lock_minutes: 0,
  });
  const [sessions, setSessions] = useState<Session[]>([]);
  const [folders, setFolders] = useState<FolderItem[]>([]);
  const [sshConfigSettings, setSshConfigSettings] = useState<{ hidden?: boolean; credential_id?: string }>({});
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [renamingFolder, setRenamingFolder] = useState<string | null>(null);
  const [renameFolderDraft, setRenameFolderDraft] = useState('');
  const [openFolderMenu, setOpenFolderMenu] = useState<string | null>(null);
  const [folderMenuUpward, setFolderMenuUpward] = useState(false);

  useEffect(() => {
    if (!openFolderMenu) return;
    const handleOutsideClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('[data-folder-menu="true"]')) return;
      setOpenFolderMenu(null);
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, [openFolderMenu]);
  const [togglingTunnelId, setTogglingTunnelId] = useState<string | null>(null);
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
  const [sidebarWidth, setSidebarWidth] = useState<number>(() => {
    try {
      const raw = localStorage.getItem(SIDEBAR_WIDTH_KEY);
      const parsed = raw ? Number(raw) : NaN;
      if (Number.isFinite(parsed) && parsed >= MIN_SIDEBAR_WIDTH && parsed <= MAX_SIDEBAR_WIDTH) {
        return Math.round(parsed);
      }
    } catch {
      // ignore storage errors
    }
    return DEFAULT_SIDEBAR_WIDTH;
  });
  const [isResizingSidebar, setIsResizingSidebar] = useState(false);

  useEffect(() => {
    if (!isResizingSidebar) return;
    const prevCursor = document.body.style.cursor;
    const prevUserSelect = document.body.style.userSelect;
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';

    let latestWidth = sidebarWidth;
    let moved = false;
    let saveTimer: number | null = null;

    const persistWidth = (w: number) => {
      void api.savePreferences({ ui_state: { sidebar_width: w } }).catch(() => {});
    };

    const handleMouseMove = (e: MouseEvent) => {
      const maxAllowed = Math.max(
        MIN_SIDEBAR_WIDTH,
        Math.min(MAX_SIDEBAR_WIDTH, window.innerWidth - 320)
      );
      const next = Math.min(maxAllowed, Math.max(MIN_SIDEBAR_WIDTH, Math.round(e.clientX)));
      latestWidth = next;
      moved = true;
      setSidebarWidth(next);
      try {
        localStorage.setItem(SIDEBAR_WIDTH_KEY, String(next));
      } catch {
        // ignore storage quota errors
      }
      if (saveTimer !== null) window.clearTimeout(saveTimer);
      saveTimer = window.setTimeout(() => {
        saveTimer = null;
        persistWidth(latestWidth);
      }, 180);
    };

    const handleFinishResize = () => {
      if (saveTimer !== null) {
        window.clearTimeout(saveTimer);
        saveTimer = null;
      }
      setIsResizingSidebar(false);
      if (moved) {
        persistWidth(latestWidth);
      }
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleFinishResize);
    window.addEventListener('blur', handleFinishResize);
    return () => {
      if (saveTimer !== null) window.clearTimeout(saveTimer);
      document.body.style.cursor = prevCursor;
      document.body.style.userSelect = prevUserSelect;
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleFinishResize);
      window.removeEventListener('blur', handleFinishResize);
    };
  }, [isResizingSidebar]);

  // Top bar pinned items, drag lock, drag-and-drop reorder & 3-line menu popover
  const [pinnedItems, setPinnedItems] = useState<ToolbarItemId[]>(loadPinnedToolbar);
  const [toolbarLocked, setToolbarLocked] = useState<boolean>(() =>
    loadBoolStorage(TOOLBAR_LOCKED_KEY, false)
  );
  const [draggedToolbarId, setDraggedToolbarId] = useState<ToolbarItemId | null>(null);
  const [dragOverToolbarId, setDragOverToolbarId] = useState<ToolbarItemId | null>(null);
  const [hoveredRailServer, setHoveredRailServer] = useState<{
    tabId: string;
    label: string;
    session: Session;
    tabIndex: number;
    top: number;
  } | null>(null);

  // Restore sidebar_width after auth/unlock (covers pre-auth 401 on initial desktop mount)
  useEffect(() => {
    if (!status.authenticated || !status.unlocked) return;
    let cancelled = false;
    api
      .getPreferences()
      .then((prefs) => {
        if (cancelled) return;
        const w = prefs?.ui_state?.sidebar_width;
        if (typeof w === 'number' && Number.isFinite(w)) {
          const clamped = Math.min(MAX_SIDEBAR_WIDTH, Math.max(MIN_SIDEBAR_WIDTH, Math.round(w)));
          setSidebarWidth(clamped);
          try {
            localStorage.setItem(SIDEBAR_WIDTH_KEY, String(clamped));
          } catch {}
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [status.authenticated, status.unlocked]);
  const [showToolsMenu, setShowToolsMenu] = useState(false);
  const [toolsSearch, setToolsSearch] = useState('');
  const [toolsActiveIdx, setToolsActiveIdx] = useState(0);
  const toolsSearchInputRef = useRef<HTMLInputElement | null>(null);
  const [windowInfo, setWindowInfo] = useState<{
    desktop: boolean;
    platform: string;
    frameless: boolean;
    maximized: boolean;
  }>(() => {
    const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
    const isMac = /Macintosh|Mac OS X/i.test(ua);
    const hasWailsRuntime =
      typeof window !== 'undefined' &&
      Boolean((window as unknown as Record<string, unknown>).runtime || (window as unknown as Record<string, unknown>).go);
    return {
      desktop: hasWailsRuntime,
      platform: isMac ? 'darwin' : '',
      frameless: false,
      maximized: false,
    };
  });

  useEffect(() => {
    let cancelled = false;
    api
      .getWindowInfo()
      .then((info) => {
        if (cancelled) return;
        setWindowInfo({
          desktop: Boolean(info.desktop),
          platform: info.platform || '',
          frameless: Boolean(info.frameless),
          maximized: Boolean(info.maximized),
        });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (showToolsMenu) {
      setToolsSearch('');
      setToolsActiveIdx(0);
      requestAnimationFrame(() => {
        toolsSearchInputRef.current?.focus();
      });
    }
  }, [showToolsMenu]);

  const handleToggleMaximizeWindow = async () => {
    try {
      const res = await api.toggleMaximizeWindow();
      setWindowInfo((prev) => ({ ...prev, maximized: Boolean(res.maximized) }));
    } catch {
      // ignore outside desktop runtime
    }
  };

  const handleTitlebarMouseDown = (e: React.MouseEvent<HTMLElement>) => {
    if (e.button !== 0 || e.detail >= 2 || isFullscreen) return;
    const target = e.target as HTMLElement | null;
    if (
      target?.closest(
        'button, a, input, select, textarea, [role="button"], [draggable="true"], [data-tab-item="true"], [data-window-controls="true"], .nedshell-titlebar-nodrag'
      )
    ) {
      return;
    }

    const winAny = window as unknown as {
      webkit?: { messageHandlers?: { external?: { postMessage?: (msg: string) => void } } };
      chrome?: { webview?: { postMessage?: (msg: string) => void } };
    };
    const hasNativeBridge = Boolean(
      winAny.webkit?.messageHandlers?.external?.postMessage || winAny.chrome?.webview?.postMessage
    );
    if (!windowInfo.desktop && !hasNativeBridge) {
      return;
    }

    const triggerNativeDrag = () => {
      if (winAny.webkit?.messageHandlers?.external?.postMessage) {
        winAny.webkit.messageHandlers.external.postMessage('drag');
        return true;
      }
      if (winAny.chrome?.webview?.postMessage) {
        winAny.chrome.webview.postMessage('drag');
        return true;
      }
      return false;
    };

    const isLinux = windowInfo.platform === 'linux';
    e.preventDefault();
    const startClientX = e.clientX;
    const startClientY = e.clientY;
    const startScreenX = e.screenX;
    const startScreenY = e.screenY;
    let dragStarted = false;
    let nativeSent = false;
    let fallbackChecking = false;
    let fallbackBase: { x: number; y: number } | null = null;
    let initialWinPos: { x: number; y: number } | null = null;
    let pendingMove = false;
    let latestTarget: { x: number; y: number } | null = null;

    if (isLinux && windowInfo.desktop) {
      void api
        .getWindowPosition()
        .then((pos) => {
          if (pos.supported) {
            initialWinPos = { x: pos.x, y: pos.y };
          }
        })
        .catch(() => {});
    }

    const flushFallbackMove = () => {
      if (pendingMove || !latestTarget) return;
      const next = latestTarget;
      latestTarget = null;
      pendingMove = true;
      void api
        .setWindowPosition(next.x, next.y)
        .catch(() => {})
        .finally(() => {
          pendingMove = false;
          if (latestTarget) flushFallbackMove();
        });
    };

    const cleanup = () => {
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', cleanup);
      window.removeEventListener('blur', cleanup);
    };

    const onMouseMove = (ev: MouseEvent) => {
      if ((ev.buttons & 1) === 0) {
        cleanup();
        return;
      }
      const dx = ev.clientX - startClientX;
      const dy = ev.clientY - startClientY;

      if (!dragStarted) {
        if (Math.abs(dx) < 3 && Math.abs(dy) < 3) {
          return;
        }
        dragStarted = true;
        if (triggerNativeDrag()) {
          nativeSent = true;
          // On macOS/Windows, native drag grabs the pointer immediately.
          // On Linux, keep listening briefly in case the WM ignores begin_move_drag.
          if (!isLinux) {
            cleanup();
          }
          return;
        }
        void api
          .getWindowPosition()
          .then((pos) => {
            if (pos.supported) {
              fallbackBase = { x: pos.x, y: pos.y };
            }
          })
          .catch(() => {});
        return;
      }

      if (nativeSent && !fallbackBase) {
        if (fallbackChecking || (Math.abs(dx) < 10 && Math.abs(dy) < 10)) {
          return;
        }
        fallbackChecking = true;
        void api
          .getWindowPosition()
          .then((pos) => {
            if (!pos.supported) {
              cleanup();
              return;
            }
            if (
              initialWinPos &&
              (Math.abs(pos.x - initialWinPos.x) >= 2 || Math.abs(pos.y - initialWinPos.y) >= 2)
            ) {
              // Native GTK/WM drag is moving the window; don't interfere.
              cleanup();
              return;
            }
            fallbackBase = initialWinPos || { x: pos.x, y: pos.y };
            latestTarget = {
              x: Math.round(fallbackBase.x + (ev.screenX - startScreenX)),
              y: Math.round(fallbackBase.y + (ev.screenY - startScreenY)),
            };
            flushFallbackMove();
          })
          .catch(() => cleanup());
        return;
      }

      if (fallbackBase) {
        latestTarget = {
          x: Math.round(fallbackBase.x + (ev.screenX - startScreenX)),
          y: Math.round(fallbackBase.y + (ev.screenY - startScreenY)),
        };
        flushFallbackMove();
      }
    };

    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', cleanup);
    window.addEventListener('blur', cleanup);
  };

  const [fsHideTopBar, setFsHideTopBar] = useState<boolean>(() =>
    loadBoolStorage(FS_HIDE_TOPBAR_KEY, false)
  );
  const [fsHideSidebar, setFsHideSidebar] = useState<boolean>(() =>
    loadBoolStorage(FS_HIDE_SIDEBAR_KEY, false)
  );
  const [restoreTabsOnStartup, setRestoreTabsOnStartup] = useState<boolean>(() =>
    loadBoolStorage(RESTORE_TABS_KEY, true)
  );
  const restoredTabsOnceRef = useRef(false);
  const tabsReadyToPersistRef = useRef(false);
  const [showTopologyModal, setShowTopologyModal] = useState(false);

  const toggleFsHideTopBar = useCallback(() => {
    setFsHideTopBar((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(FS_HIDE_TOPBAR_KEY, String(next));
      } catch {}
      void api.savePreferences({ ui_state: { fs_hide_topbar: next } }).catch(() => {});
      return next;
    });
  }, []);

  const toggleFsHideSidebar = useCallback(() => {
    setFsHideSidebar((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(FS_HIDE_SIDEBAR_KEY, String(next));
      } catch {}
      void api.savePreferences({ ui_state: { fs_hide_sidebar: next } }).catch(() => {});
      return next;
    });
  }, []);

  const toggleRestoreTabsOnStartup = useCallback(() => {
    setRestoreTabsOnStartup((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(RESTORE_TABS_KEY, String(next));
      } catch {}
      void api.savePreferences({ ui_state: { restore_tabs_on_startup: next } }).catch(() => {});
      return next;
    });
  }, []);

  const toggleToolbarLock = () => {
    setToolbarLocked((prev) => {
      const next = !prev;
      setDraggedToolbarId(null);
      setDragOverToolbarId(null);
      try {
        localStorage.setItem(TOOLBAR_LOCKED_KEY, String(next));
      } catch {
        // Ignore storage quota errors
      }
      void api.savePreferences({ ui_state: { toolbar_locked: next } }).catch(() => {});
      return next;
    });
  };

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
      localStorage.removeItem(COLLAPSED_FOLDERS_KEY);
    } catch {
      // Ignore storage errors
    }
    return {};
  });

  const [folderColors, setFolderColors] = useState<Record<string, number>>(() =>
    loadFolderColors()
  );

  const handleSetFolderColor = useCallback((folderName: string, paletteIndex: number) => {
    setFolderColors((prev) => {
      const next = { ...prev, [folderName]: paletteIndex };
      try {
        localStorage.setItem(FOLDER_COLORS_KEY, JSON.stringify(next));
      void api.savePreferences({ ui_state: { folder_colors: next } }).catch(() => {});
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  }, []);

  const [recentSessionIds, setRecentSessionIds] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(RECENT_SESSIONS_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string').slice(0, 8) : [];
    } catch {
      return [];
    }
  });

  const recordRecentSession = useCallback((sessionId: string) => {
    if (!sessionId || sessionId === '__host__' || sessionId === '__local__') return;
    setRecentSessionIds((prev) => {
      const next = [sessionId, ...prev.filter((id) => id !== sessionId)].slice(0, 8);
      try {
        localStorage.setItem(RECENT_SESSIONS_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage quota errors
      }
      return next;
    });
  }, []);

  const clearRecentSessions = useCallback(() => {
    setRecentSessionIds([]);
    try {
      localStorage.removeItem(RECENT_SESSIONS_KEY);
    } catch {
      // Ignore storage errors
    }
  }, []);

  const [, setRecentFolderNames] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(RECENT_FOLDERS_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed)
        ? parsed.filter((name): name is string => typeof name === 'string').slice(0, 6)
        : [];
    } catch {
      return [];
    }
  });

  const recordRecentFolder = useCallback((folderName: string) => {
    const normalized = (folderName || 'General').trim() || 'General';
    setRecentFolderNames((prev) => {
      const next = [normalized, ...prev.filter((f) => f !== normalized)].slice(0, 6);
      try {
        localStorage.setItem(RECENT_FOLDERS_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage quota errors
      }
      return next;
    });
  }, []);

  const [recentTunnelIds, setRecentTunnelIds] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(RECENT_TUNNELS_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed)
        ? parsed.filter((id): id is string => typeof id === 'string').slice(0, 6)
        : [];
    } catch {
      return [];
    }
  });

  const recordRecentTunnel = useCallback((tunnelId: string) => {
    if (!tunnelId) return;
    setRecentTunnelIds((prev) => {
      const next = [tunnelId, ...prev.filter((id) => id !== tunnelId)].slice(0, 6);
      try {
        localStorage.setItem(RECENT_TUNNELS_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage quota errors
      }
      return next;
    });
  }, []);

  const [tabs, setTabs] = useState<OpenTab[]>([]);
  const [activeTabId, setActiveTabId] = useState<string | null>(null);
  const [showHomeOverlay, setShowHomeOverlay] = useState(false);

  useEffect(() => {
    const validIds = new Set(sessions.map((s) => s.id));
    const openServerIds = tabs
      .map((t) => t.session.id)
      .filter((id) => validIds.has(id));
    if (openServerIds.length === 0) return;

    const focusedServerId = activeTabId
      ? tabs.find((t) => t.tabId === activeTabId)?.session.id
      : undefined;

    setRecentSessionIds((prev) => {
      const next: string[] = [];
      if (focusedServerId && validIds.has(focusedServerId)) {
        next.push(focusedServerId);
      }
      for (const id of openServerIds) {
        if (!next.includes(id)) next.push(id);
      }
      for (const id of prev) {
        if (validIds.has(id) && !next.includes(id)) {
          next.push(id);
        }
      }
      const trimmed = next.slice(0, 25);
      if (trimmed.length === prev.length && trimmed.every((v, i) => v === prev[i])) {
        return prev;
      }
      try {
        localStorage.setItem(RECENT_SESSIONS_KEY, JSON.stringify(trimmed));
      } catch {
        // Ignore storage quota errors
      }
      return trimmed;
    });
  }, [tabs, activeTabId, sessions]);
  const [layoutMode, setLayoutMode] = useState<LayoutMode>('single');
  const [paneTabIds, setPaneTabIds] = useState<string[]>([]);
  const [colSplitPct, setColSplitPct] = useState(50);
  const [rowSplitPct, setRowSplitPct] = useState(50);
  const [colWeights, setColWeights] = useState<number[]>([50, 50]);
  const [rowWeights, setRowWeights] = useState<number[]>([50, 50]);
  const [activeSplitDrag, setActiveSplitDrag] = useState<'col' | 'row' | null>(null);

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

  const [rightDrawer, setRightDrawer] = useState<'none' | 'sftp' | 'snippets' | 'tunnels' | 'vpn' | 'audit'>('none');
  const [vpnStatus, setVpnStatus] = useState<VpnStatus | null>(null);
  const [vpnProfiles, setVpnProfiles] = useState<VpnProfile[]>([]);
  const [homeVpnBusyId, setHomeVpnBusyId] = useState<string | null>(null);
  const [homeVpnPromptProfile, setHomeVpnPromptProfile] = useState<VpnProfile | null>(null);
  const [homeVpnSudoPassword, setHomeVpnSudoPassword] = useState('');
  const [homeVpnError, setHomeVpnError] = useState<string | null>(null);

  useEffect(() => {
    if (rightDrawer === 'vpn') return;
    if (vpnStatus?.state !== 'connecting' && vpnStatus?.state !== 'connected') return;
    const intervalMs = vpnStatus.state === 'connecting' ? 1200 : 4000;
    const timer = window.setInterval(() => {
      void Promise.all([api.getVpnStatus(), api.getVpnProfiles()])
      .then(([vs, vp]) => {
        setVpnStatus(vs);
        setVpnProfiles(vp || []);
      })
      .catch(() => {});
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [rightDrawer, vpnStatus?.state]);

  const formatVpnChain = useCallback(
    (sessId: string): string => {
      const byId = new Map(sessions.map((s) => [s.id, s]));
      const done = new Set<string>();
      const inStack = new Set<string>();
      const parts: string[] = [];
      const visit = (id: string) => {
        if (done.has(id) || inStack.has(id)) return;
        inStack.add(id);
        const s = byId.get(id);
        if (s) {
          for (const jid of s.jump_host_ids ?? []) visit(jid);
          parts.push(s.name || s.host);
        }
        inStack.delete(id);
        done.add(id);
      };
      visit(sessId);
      return parts.join(' → ');
    },
    [sessions]
  );

  const handleHomeVpnStart = async (profile: VpnProfile, sudoPassword: string) => {
    setHomeVpnBusyId(profile.id);
    setHomeVpnError(null);
    try {
      const st = await api.startVpn({
        profile_id: profile.id,
        sudo_password: sudoPassword,
      });
      setVpnStatus(st);
      setHomeVpnPromptProfile(null);
      setHomeVpnSudoPassword('');
    } catch (err) {
      setHomeVpnError(err instanceof Error ? err.message : 'Failed to start VPN');
    } finally {
      setHomeVpnBusyId(null);
    }
  };

  const handleHomeVpnToggle = async (profile: VpnProfile) => {
    setHomeVpnError(null);
    const isThisActive =
      (vpnStatus?.state === 'connected' || vpnStatus?.state === 'connecting') &&
      vpnStatus?.active_profile_id === profile.id;
    if (isThisActive) {
      setHomeVpnBusyId(profile.id);
      try {
        const st = await api.stopVpn();
        setVpnStatus(st);
      } catch (err) {
        setHomeVpnError(err instanceof Error ? err.message : 'Failed to stop VPN');
      } finally {
        setHomeVpnBusyId(null);
      }
      return;
    }
    if (vpnStatus?.passwordless_sudo) {
      await handleHomeVpnStart(profile, '');
    } else {
      setHomeVpnSudoPassword('');
      setHomeVpnPromptProfile(profile);
    }
  };
  const [broadcastMode, setBroadcastMode] = useState(false);
  const [mutedBroadcastTabIds, setMutedBroadcastTabIds] = useState<string[]>([]);

  const [showPalette, setShowPalette] = useState(false);
  const [showShortcutsModal, setShowShortcutsModal] = useState(false);
  const [showClipboardHistory, setShowClipboardHistory] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [fsTopBarHovered, setFsTopBarHovered] = useState(false);
  const [fsSidebarHovered, setFsSidebarHovered] = useState(false);
  const fsTopBarTimerRef = useRef<number | null>(null);
  const fsSidebarTimerRef = useRef<number | null>(null);

  const handleFsTopBarEnter = useCallback(() => {
    if (fsTopBarTimerRef.current !== null) {
      window.clearTimeout(fsTopBarTimerRef.current);
      fsTopBarTimerRef.current = null;
    }
    setFsTopBarHovered(true);
  }, []);

  const handleFsTopBarLeave = useCallback(() => {
    if (fsTopBarTimerRef.current !== null) {
      window.clearTimeout(fsTopBarTimerRef.current);
    }
    fsTopBarTimerRef.current = window.setTimeout(() => {
      setFsTopBarHovered(false);
      fsTopBarTimerRef.current = null;
    }, 240);
  }, []);

  const handleFsSidebarEnter = useCallback(() => {
    if (fsSidebarTimerRef.current !== null) {
      window.clearTimeout(fsSidebarTimerRef.current);
      fsSidebarTimerRef.current = null;
    }
    setFsSidebarHovered(true);
  }, []);

  const handleFsSidebarLeave = useCallback(() => {
    if (fsSidebarTimerRef.current !== null) {
      window.clearTimeout(fsSidebarTimerRef.current);
    }
    fsSidebarTimerRef.current = window.setTimeout(() => {
      setFsSidebarHovered(false);
      fsSidebarTimerRef.current = null;
    }, 240);
  }, []);

  useEffect(() => {
    if (!isFullscreen) {
      setFsTopBarHovered(false);
      setFsSidebarHovered(false);
    }
    if (isFullscreen && fsHideTopBar) {
      setShowToolsMenu(false);
    }
    const raf = window.requestAnimationFrame(() => {
      window.dispatchEvent(new Event('resize'));
    });
    const timer = window.setTimeout(() => {
      window.dispatchEvent(new Event('resize'));
    }, 160);
    return () => {
      window.cancelAnimationFrame(raf);
      window.clearTimeout(timer);
    };
  }, [isFullscreen, fsHideTopBar, fsHideSidebar]);

  useEffect(() => {
    let cancelled = false;
    void api
      .getWindowFullscreen()
      .then((res) => {
        const r = res as { supported?: boolean; fullscreen?: boolean };
        if (!cancelled && r?.supported) {
          setIsFullscreen(Boolean(r.fullscreen));
        }
      })
      .catch(() => {});
    const syncFs = () => {
      const doc = document as Document & { webkitFullscreenElement?: Element | null };
      setIsFullscreen(Boolean(document.fullscreenElement || doc.webkitFullscreenElement));
    };
    document.addEventListener('fullscreenchange', syncFs);
    document.addEventListener('webkitfullscreenchange', syncFs);
    return () => {
      cancelled = true;
      document.removeEventListener('fullscreenchange', syncFs);
      document.removeEventListener('webkitfullscreenchange', syncFs);
    };
  }, []);

  const toggleAppFullscreen = useCallback(async () => {
    try {
      const res = (await api.toggleWindowFullscreen()) as {
        supported?: boolean;
        fullscreen?: boolean;
      };
      if (res && res.supported) {
        setIsFullscreen(Boolean(res.fullscreen));
        return;
      }
    } catch {
      // Fall back to DOM fullscreen only in regular browser mode
    }
    try {
      const doc = document as Document & {
        webkitFullscreenElement?: Element | null;
        webkitExitFullscreen?: () => Promise<void>;
      };
      const rootEl = document.documentElement as HTMLElement & {
        webkitRequestFullscreen?: () => Promise<void>;
      };
      if (document.fullscreenElement || doc.webkitFullscreenElement) {
        if (document.exitFullscreen) await document.exitFullscreen();
        else if (doc.webkitExitFullscreen) await doc.webkitExitFullscreen();
        setIsFullscreen(false);
      } else {
        if (rootEl.requestFullscreen) await rootEl.requestFullscreen();
        else if (rootEl.webkitRequestFullscreen) await rootEl.webkitRequestFullscreen();
        setIsFullscreen(true);
      }
    } catch {
      // Ignore fullscreen permission errors
    }
  }, []);
  const [shortcuts, setShortcuts] = useState<ShortcutMap>(() => loadShortcuts());
  const [tabJumpMod, setTabJumpMod] = useState<TabJumpModifier>(() => loadTabJumpModifier());
  const [recordingAction, setRecordingAction] = useState<ShortcutActionId | null>(null);
  const [draftShortcuts, setDraftShortcuts] = useState<ShortcutMap>(() => loadShortcuts());
  const [draftTabJumpMod, setDraftTabJumpMod] = useState<TabJumpModifier>(() => loadTabJumpModifier());

  useEffect(() => {
    if (showShortcutsModal) {
      setDraftShortcuts(mergeShortcutsMap(shortcuts));
      setDraftTabJumpMod(tabJumpMod);
      setRecordingAction(null);
    }
  }, [showShortcutsModal, shortcuts, tabJumpMod]);

  const persistShortcutsToBackend = useCallback((nextSc: ShortcutMap, nextJumpMod: TabJumpModifier) => {
    saveShortcuts(nextSc);
    saveTabJumpModifier(nextJumpMod);
    void api.savePreferences({
      ui_state: {
        shortcuts: nextSc,
        tab_jump_mod: nextJumpMod,
      },
    }).catch(() => {});
  }, []);

  const updateShortcutBinding = useCallback((actionId: ShortcutActionId, binding: ShortcutBinding) => {
    setShortcuts((prev) => {
      const next = { ...prev, [actionId]: binding };
      saveShortcuts(next);
      return next;
    });
  }, []);
  const [deferredInstallPrompt, setDeferredInstallPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [isStandaloneApp, setIsStandaloneApp] = useState<boolean>(() =>
    typeof window !== 'undefined' && window.matchMedia('(display-mode: standalone)').matches
  );

  useEffect(() => {
    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredInstallPrompt(e as BeforeInstallPromptEvent);
    };
    const onAppInstalled = () => {
      setDeferredInstallPrompt(null);
      setIsStandaloneApp(true);
      notify('NedShell installed as desktop app');
    };
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onAppInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onAppInstalled);
    };
  }, []);

  const triggerInstallApp = async () => {
    if (!deferredInstallPrompt) return;
    await deferredInstallPrompt.prompt();
    const choice = await deferredInstallPrompt.userChoice;
    if (choice.outcome === 'accepted') {
      setDeferredInstallPrompt(null);
    }
  };
  const [altHeld, setAltHeld] = useState(false);
  const [quickConnectPrefill, setQuickConnectPrefill] = useState<string | null>(null);
  const [showStorageModal, setShowStorageModal] = useState(false);
  const [showVaultModal, setShowVaultModal] = useState(false);
  const [vaultModalTab, setVaultModalTab] = useState<'credentials' | 'security'>('credentials');
  const [savedWorkspaces, setSavedWorkspaces] = useState<SavedWorkspace[]>(() => {
    try {
      const raw = localStorage.getItem(SAVED_WORKSPACES_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw) as unknown;
      return Array.isArray(parsed) ? (parsed as SavedWorkspace[]) : [];
    } catch {
      return [];
    }
  });
  const [workspaceModalOpen, setWorkspaceModalOpen] = useState(false);
  const [editingWorkspaceId, setEditingWorkspaceId] = useState<string | null>(null);
  const [wsNameDraft, setWsNameDraft] = useState('');
  const [wsDescDraft, setWsDescDraft] = useState('');
  const [wsLayoutDraft, setWsLayoutDraft] = useState<LayoutMode>('cols');
  const [wsTabsDraft, setWsTabsDraft] = useState<SavedWorkspaceTab[]>([]);
  const [wsTunnelIdsDraft, setWsTunnelIdsDraft] = useState<string[]>([]);
  const [launchingWorkspaceId, setLaunchingWorkspaceId] = useState<string | null>(null);

  const persistWorkspaces = useCallback((next: SavedWorkspace[]) => {
    setSavedWorkspaces(next);
    try {
      localStorage.setItem(SAVED_WORKSPACES_KEY, JSON.stringify(next));
    } catch {}
    void api.savePreferences({ ui_state: { saved_workspaces: next } }).catch(() => {});
  }, []);

  useEffect(() => {
    if (!status.authenticated || !status.unlocked) return;
    let cancelled = false;
    api
      .getPreferences()
      .then((prefs) => {
        if (cancelled) return;
        const remote = prefs?.ui_state?.saved_workspaces;
        if (Array.isArray(remote)) {
          setSavedWorkspaces(remote as SavedWorkspace[]);
          try {
            localStorage.setItem(SAVED_WORKSPACES_KEY, JSON.stringify(remote));
          } catch {}
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [status.authenticated, status.unlocked]);

  const openSaveCurrentWorkspaceModal = useCallback(() => {
    const orderedIds =
      paneTabIds.length > 0
        ? [
            ...paneTabIds,
            ...tabs.map((t) => t.tabId).filter((id) => !paneTabIds.includes(id)),
          ]
        : tabs.map((t) => t.tabId);
    const tabMap = new Map(tabs.map((t) => [t.tabId, t]));
    const capturedTabs: SavedWorkspaceTab[] = [];
    for (const tid of orderedIds) {
      const t = tabMap.get(tid);
      if (!t) continue;
      capturedTabs.push({
        sessionId: t.session.type === 'local' ? '__local__' : t.session.id,
        type: t.session.type,
        label: t.customTitle || t.session.name || 'Localhost',
      });
    }
    const activeTunnelIds = tunnels.filter((t) => t.running).map((t) => t.id);

    setEditingWorkspaceId(null);
    setWsNameDraft(
      capturedTabs.length > 0
        ? `Workspace (${capturedTabs.slice(0, 2).map((t) => t.label).join(' + ')})`
        : ''
    );
    setWsDescDraft('');
    setWsLayoutDraft(
      capturedTabs.length >= 3 ? 'grid' : capturedTabs.length === 2 ? (layoutMode === 'single' ? 'cols' : layoutMode) : layoutMode
    );
    setWsTabsDraft(capturedTabs);
    setWsTunnelIdsDraft(activeTunnelIds);
    setWorkspaceModalOpen(true);
  }, [tabs, paneTabIds, tunnels, layoutMode]);

  const openEditWorkspaceModal = useCallback((ws: SavedWorkspace) => {
    setEditingWorkspaceId(ws.id);
    setWsNameDraft(ws.name);
    setWsDescDraft(ws.description || '');
    setWsLayoutDraft(ws.layoutMode);
    setWsTabsDraft(ws.tabs);
    setWsTunnelIdsDraft(ws.tunnelIds || []);
    setWorkspaceModalOpen(true);
  }, []);

  const handleSaveWorkspaceSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = wsNameDraft.trim();
    if (!cleanName) {
      notify('Enter a workspace name first');
      return;
    }
    if (wsTabsDraft.length === 0 && wsTunnelIdsDraft.length === 0) {
      notify('Add at least one host/Localhost tab or tunnel to the workspace');
      return;
    }
    const nowIso = new Date().toISOString();
    const entry: SavedWorkspace = {
      id: editingWorkspaceId || `ws_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: cleanName,
      description: wsDescDraft.trim() || undefined,
      layoutMode: wsLayoutDraft,
      tabs: wsTabsDraft,
      tunnelIds: wsTunnelIdsDraft,
      updatedAt: nowIso,
    };
    const next = editingWorkspaceId
      ? savedWorkspaces.map((w) => (w.id === editingWorkspaceId ? entry : w))
      : [entry, ...savedWorkspaces];
    persistWorkspaces(next);
    setWorkspaceModalOpen(false);
    notify(`Saved workspace "${cleanName}"`);
  };

  const handleDeleteWorkspace = (ws: SavedWorkspace) => {
    const next = savedWorkspaces.filter((w) => w.id !== ws.id);
    persistWorkspaces(next);
    notify(`Deleted workspace "${ws.name}"`);
  };

  const launchWorkspace = async (ws: SavedWorkspace) => {
      setLaunchingWorkspaceId(ws.id);
      try {
        const byId = new Map(sessions.map((s) => [s.id, s]));
        const stamp = Date.now();
        const launchedTabs: OpenTab[] = [];

        ws.tabs.forEach((item, idx) => {
          const tabId = `ws_${stamp}_${idx}_${Math.random().toString(36).slice(2, 6)}`;
          if (item.type === 'local' || item.sessionId === '__local__') {
            launchedTabs.push({
              tabId,
              session: {
                id: '__local__',
                type: 'local',
                name: 'Localhost',
                host: 'localhost',
                port: 0,
                username: 'local',
                credential_id: '',
              },
              customTitle: item.label && item.label !== 'Localhost' ? item.label : undefined,
            });
          } else {
            const sess = byId.get(item.sessionId);
            if (sess) {
              launchedTabs.push({ tabId, session: sess });
            }
          }
        });

        let startedTunnels = 0;
        let failedTunnels = 0;
        const tunnelsToStart = (ws.tunnelIds || []).filter((tid) => {
          const found = tunnels.find((t) => t.id === tid);
          return found && !found.running;
        });
        if (tunnelsToStart.length > 0) {
          const results = await Promise.allSettled(tunnelsToStart.map((tid) => api.startTunnel(tid)));
          results.forEach((r) => {
            if (r.status === 'fulfilled') startedTunnels += 1;
            else failedTunnels += 1;
          });
          void refreshAll();
        }

        if (launchedTabs.length > 0) {
          const maxPanes = ws.layoutMode === 'single' ? 1 : ws.layoutMode === 'grid' ? 4 : 2;
          const nextPanes = launchedTabs.slice(0, maxPanes).map((t) => t.tabId);
          setTabs(launchedTabs);
          setActiveTabId(launchedTabs[0].tabId);
          setLayoutMode(ws.layoutMode);
          setPaneTabIds(nextPanes);
          setShowHomeOverlay(false);
        }

        const summaryParts: string[] = [];
        if (launchedTabs.length > 0) {
          summaryParts.push(`${launchedTabs.length} pane${launchedTabs.length === 1 ? '' : 's'} (${ws.layoutMode})`);
        }
        if (startedTunnels > 0) {
          summaryParts.push(`${startedTunnels} tunnel${startedTunnels === 1 ? '' : 's'} started`);
        }
        if (failedTunnels > 0) {
          summaryParts.push(`${failedTunnels} tunnel failed`);
        }
        notify(`Launched "${ws.name}"${summaryParts.length ? ` — ${summaryParts.join(', ')}` : ''}`);
      } finally {
        setLaunchingWorkspaceId(null);
      }
  };

  const [showAboutModal, setShowAboutModal] = useState(false);
  const [updateBadgeCount, setUpdateBadgeCount] = useState<number>(0);
  const [availableUpdate, setAvailableUpdate] = useState<{
    current_version: string;
    latest_version: string;
    tag_name: string;
    html_url: string;
    download_url?: string;
    release_notes?: string;
    published_at?: string;
    asset_name?: string;
    platform?: string;
  } | null>(null);
  const [updatePillDismissed, setUpdatePillDismissed] = useState(false);
  const [showUpdatePopover, setShowUpdatePopover] = useState(false);
  const [updateProgress, setUpdateProgress] = useState<UpdateProgress | null>(null);
  const prevUpdatePhaseRef = useRef<string>('idle');
  const [applyingTopUpdate, setApplyingTopUpdate] = useState(false);
  const [topUpdateMessage, setTopUpdateMessage] = useState('');
  const [topUpdateError, setTopUpdateError] = useState('');
  const [showKnownHosts, setShowKnownHosts] = useState(false);
  const [showImportModal, setShowImportModal] = useState(false);
  const [showExportModal, setShowExportModal] = useState(false);
  const [selectedSessionIds, setSelectedSessionIds] = useState<string[]>([]);
  const [multiSelectMode, setMultiSelectMode] = useState(false);
  const [favoritesCollapsed, setFavoritesCollapsed] = useState(true);
  const [openSessionMenuId, setOpenSessionMenuId] = useState<string | null>(null);
  const [sessionMenuUpward, setSessionMenuUpward] = useState(false);
  const [sessionMenuPos, setSessionMenuPos] = useState<{ x: number; y: number } | null>(null);
  const [draggedSessionId, setDraggedSessionId] = useState<string | null>(null);
  const draggedSessionIdRef = useRef<string | null>(null);
  const [workspaceDropSide, setWorkspaceDropSide] = useState<
    'top-left' | 'top-right' | 'bottom' | 'bottom-left' | 'bottom-right' | 'center' | null
  >(null);
  const workspaceDropSideRef = useRef<
    'top-left' | 'top-right' | 'bottom' | 'bottom-left' | 'bottom-right' | 'center' | null
  >(null);
  const updateWorkspaceDropSide = useCallback(
    (next: 'top-left' | 'top-right' | 'bottom' | 'bottom-left' | 'bottom-right' | 'center' | null) => {
      if (workspaceDropSideRef.current !== next) {
        workspaceDropSideRef.current = next;
        setWorkspaceDropSide(next);
      }
    },
    []
  );
  const [sessionDropTarget, setSessionDropTarget] = useState<
    | { kind: 'folder'; folder: string }
    | { kind: 'session'; sessionId: string; position: 'before' | 'after' }
    | { kind: 'favorites' }
    | null
  >(null);
  const draggingSessionRef = useRef(false);
  const [draggedFolder, setDraggedFolder] = useState<string | null>(null);
  const [folderDropTarget, setFolderDropTarget] = useState<{
    folder: string;
    position: 'before' | 'after';
  } | null>(null);
  const draggingFolderRef = useRef(false);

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
      void api.savePreferences({ ui_state: { pinned_toolbar_items: next } }).catch(() => {});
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
    void api.savePreferences({ ui_state: { pinned_toolbar_items: DEFAULT_PINNED_ITEMS } }).catch(() => {});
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

  // Track modifier hold to reveal 1..9 quick-jump badges on open tabs
  useEffect(() => {
    if (tabJumpMod === 'off') {
      setAltHeld(false);
      return;
    }
    const checkHeld = (e: KeyboardEvent) => {
      if (tabJumpMod === 'alt') {
        setAltHeld(e.altKey && !e.ctrlKey && !e.metaKey);
      } else {
        setAltHeld(e.altKey && e.ctrlKey && !e.metaKey);
      }
    };
    const onBlur = () => setAltHeld(false);
    window.addEventListener('keydown', checkHeld, true);
    window.addEventListener('keyup', checkHeld, true);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', checkHeld, true);
      window.removeEventListener('keyup', checkHeld, true);
      window.removeEventListener('blur', onBlur);
    };
  }, [tabJumpMod]);

  // Keybinding recorder when user clicks a shortcut row in the Shortcuts Panel
  useEffect(() => {
    if (!recordingAction) return;
    const onRecordKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape' && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey) {
        setRecordingAction(null);
        return;
      }
      const binding = formatBindingFromEvent(e);
      if (!binding) return;
      updateShortcutBinding(recordingAction, binding);
      
      const targetAction = recordingAction;
      setRecordingAction(null);
      if (showShortcutsModal) {
        setDraftShortcuts((prev) => ({ ...prev, [targetAction]: binding }));
      } else {
        setShortcuts((prev) => {
          const next = { ...prev, [targetAction]: binding };
          persistShortcutsToBackend(next, tabJumpMod);
          return next;
        });
      }
    };
    window.addEventListener('keydown', onRecordKeyDown, true);
    return () => window.removeEventListener('keydown', onRecordKeyDown, true);
  }, [recordingAction, updateShortcutBinding]);

  // Global customizable keyboard shortcuts
  useEffect(() => {
    const cycleTabs = (delta: -1 | 1) => {
      if (tabs.length < 2) return;
      const curIdx = activeTabId ? tabs.findIndex((t) => t.tabId === activeTabId) : 0;
      const baseIdx = curIdx === -1 ? 0 : curIdx;
      const nextIdx = (baseIdx + delta + tabs.length) % tabs.length;
      selectTab(tabs[nextIdx].tabId);
    };

    const onGlobalKeyDown = (e: KeyboardEvent) => {
      if (!status.authenticated || !status.unlocked) return;
      if (recordingAction) return;

      if (e.key === 'Escape' && showShortcutsModal) {
        e.preventDefault();
        e.stopPropagation();
        setShowShortcutsModal(false);
        return;
      }

      if (matchesShortcut(e, shortcuts.nextTab)) {
        e.preventDefault();
        e.stopPropagation();
        cycleTabs(1);
        return;
      }

      if (matchesShortcut(e, shortcuts.prevTab)) {
        e.preventDefault();
        e.stopPropagation();
        cycleTabs(-1);
        return;
      }

      if (matchesShortcut(e, shortcuts.commandPalette)) {
        e.preventDefault();
        e.stopPropagation();
        setShowToolsMenu(false);
        setTabContextMenu(null);
        setShowShortcutsModal(false);
        setShowPalette((prev) => !prev);
        return;
      }

      if (matchesShortcut(e, shortcuts.toggleSidebar)) {
        e.preventDefault();
        e.stopPropagation();
        toggleSidebarVisibility();
        return;
      }

      const splitTargetEl = e.target as HTMLElement | null;
      const inFormInputForSplit = Boolean(
        splitTargetEl &&
          !splitTargetEl.classList?.contains('xterm-helper-textarea') &&
          (splitTargetEl.tagName === 'INPUT' ||
            splitTargetEl.tagName === 'TEXTAREA' ||
            splitTargetEl.tagName === 'SELECT' ||
            splitTargetEl.isContentEditable)
      );
      if (!inFormInputForSplit) {
        if (matchesShortcut(e, shortcuts.splitCols)) {
          e.preventDefault();
          e.stopPropagation();
          toggleSplitLayoutRef.current('cols');
          return;
        }
        if (matchesShortcut(e, shortcuts.splitRows)) {
          e.preventDefault();
          e.stopPropagation();
          toggleSplitLayoutRef.current('rows');
          return;
        }
        if (matchesShortcut(e, shortcuts.splitGrid)) {
          e.preventDefault();
          e.stopPropagation();
          toggleSplitLayoutRef.current('grid');
          return;
        }
        if (matchesShortcut(e, shortcuts.splitSingle)) {
          e.preventDefault();
          e.stopPropagation();
          toggleSplitLayoutRef.current('single');
          return;
        }
      }

      const isBareF =
        !e.ctrlKey &&
        !e.altKey &&
        !e.metaKey &&
        (e.code === 'KeyF' || e.key === 'f' || e.key === 'F');
      const isF11 = e.code === 'F11' || e.key === 'F11';
      const hasModForFs =
        Boolean(shortcuts.toggleFullscreen.ctrl || shortcuts.toggleFullscreen.alt || shortcuts.toggleFullscreen.meta) &&
        matchesShortcut(e, shortcuts.toggleFullscreen);

      if (!isBareF && (isF11 || hasModForFs)) {
        const targetEl = e.target as HTMLElement | null;
        const isTypingTarget = Boolean(
          targetEl &&
            (targetEl.tagName === 'INPUT' ||
              targetEl.tagName === 'TEXTAREA' ||
              targetEl.tagName === 'SELECT' ||
              targetEl.isContentEditable)
        );
        if (isTypingTarget && !isF11) {
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        void toggleAppFullscreen();
        return;
      }

      const homeVisibleForZoom = Boolean(document.querySelector('[data-home-dashboard="true"]'));

      if (
        matchesShortcut(e, shortcuts.appZoomIn) ||
        ((e.ctrlKey || e.metaKey) &&
          !e.altKey &&
          (e.shiftKey || homeVisibleForZoom) &&
          (e.code === 'Equal' ||
            e.code === 'NumpadAdd' ||
            e.key === '+' ||
            (homeVisibleForZoom && e.key === '=')))
      ) {
        e.preventDefault();
        e.stopPropagation();
        setTerminalSettings((prev) => {
          const nextZoom = Math.min(175, (prev.appZoom || 100) + 5);
          const next = { ...prev, appZoom: nextZoom };
          saveTerminalSettings(next);
          return next;
        });
        return;
      }

      if (
        matchesShortcut(e, shortcuts.appZoomOut) ||
        ((e.ctrlKey || e.metaKey) &&
          !e.altKey &&
          (e.shiftKey || homeVisibleForZoom) &&
          (e.code === 'Minus' ||
            e.code === 'NumpadSubtract' ||
            e.key === '_' ||
            (homeVisibleForZoom && e.key === '-')))
      ) {
        e.preventDefault();
        e.stopPropagation();
        setTerminalSettings((prev) => {
          const nextZoom = Math.max(75, (prev.appZoom || 100) - 5);
          const next = { ...prev, appZoom: nextZoom };
          saveTerminalSettings(next);
          return next;
        });
        return;
      }

      if (
        matchesShortcut(e, shortcuts.appZoomReset) ||
        ((e.ctrlKey || e.metaKey) &&
          !e.altKey &&
          (e.shiftKey || homeVisibleForZoom) &&
          (e.code === 'Digit0' || e.code === 'Numpad0' || e.key === ')'))
      ) {
        e.preventDefault();
        e.stopPropagation();
        setTerminalSettings((prev) => {
          const next = { ...prev, appZoom: 100 };
          saveTerminalSettings(next);
          return next;
        });
        return;
      }

      if (matchesShortcut(e, shortcuts.toggleBroadcast)) {
        if (tabs.length >= 2) {
          e.preventDefault();
          e.stopPropagation();
          setBroadcastMode((v) => !v);
        }
        return;
      }

      if (matchesShortcut(e, shortcuts.shortcutsModal)) {
        e.preventDefault();
        e.stopPropagation();
        setShowToolsMenu(false);
        setTabContextMenu(null);
        setShowPalette(false);
        setShowShortcutsModal((prev) => !prev);
        return;
      }

      if (matchesShortcut(e, shortcuts.clipboardHistory)) {
        e.preventDefault();
        e.stopPropagation();
        setShowToolsMenu(false);
        setTabContextMenu(null);
        setShowPalette(false);
        setShowShortcutsModal(false);
        setShowClipboardHistory((prev) => !prev);
        return;
      }

      if (matchesShortcut(e, shortcuts.newTab)) {
        e.preventDefault();
        e.stopPropagation();
        openHostTerminal();
        return;
      }

      if (matchesShortcut(e, shortcuts.closeTab)) {
        if (activeTabId) {
          e.preventDefault();
          e.stopPropagation();
          closeTab(activeTabId);
        }
        return;
      }

      // Terminal Font Zoom (Ctrl++ / Ctrl+= / Ctrl+- / Ctrl+0) — zoom terminal font only, never browser zoom
      const isZoomIn =
        (!e.shiftKey && matchesShortcut(e, shortcuts.fontZoomIn)) ||
        ((e.ctrlKey || e.metaKey) &&
          !e.shiftKey &&
          !e.altKey &&
          (e.code === 'Equal' || e.code === 'NumpadAdd' || e.key === '+' || e.key === '='));
      if (isZoomIn) {
        e.preventDefault();
        e.stopPropagation();
        setTerminalSettings((prev) => {
          const nextSize = Math.min(28, prev.fontSize + 1);
          const next = { ...prev, fontSize: nextSize };
          saveTerminalSettings(next);
          return next;
        });
        return;
      }

      const isZoomOut =
        (!e.shiftKey && matchesShortcut(e, shortcuts.fontZoomOut)) ||
        ((e.ctrlKey || e.metaKey) &&
          !e.shiftKey &&
          !e.altKey &&
          (e.code === 'Minus' || e.code === 'NumpadSubtract' || e.key === '-' || e.key === '_'));
      if (isZoomOut) {
        e.preventDefault();
        e.stopPropagation();
        setTerminalSettings((prev) => {
          const nextSize = Math.max(10, prev.fontSize - 1);
          const next = { ...prev, fontSize: nextSize };
          saveTerminalSettings(next);
          return next;
        });
        return;
      }

      const isZoomReset =
        matchesShortcut(e, shortcuts.fontZoomReset) ||
        ((e.ctrlKey || e.metaKey) &&
          !e.altKey &&
          !e.shiftKey &&
          (e.code === 'Digit0' || e.code === 'Numpad0'));
      if (isZoomReset) {
        e.preventDefault();
        e.stopPropagation();
        setTerminalSettings((prev) => {
          const next = { ...prev, fontSize: 14 };
          saveTerminalSettings(next);
          return next;
        });
        return;
      }

      // Direct Tab Jump (1..9)
      if (tabJumpMod !== 'off' && !e.shiftKey && !e.metaKey && /^Digit[1-9]$/.test(e.code)) {
        const modMatch =
          tabJumpMod === 'alt' ? e.altKey && !e.ctrlKey : e.altKey && e.ctrlKey;
        if (modMatch && tabs.length > 0) {
          e.preventDefault();
          e.stopPropagation();
          const digit = Number(e.code.slice(5));
          const targetIdx = digit === 9 ? tabs.length - 1 : Math.min(digit - 1, tabs.length - 1);
          selectTab(tabs[targetIdx].tabId);
        }
      }
    };

    window.addEventListener('keydown', onGlobalKeyDown, true);
    return () => window.removeEventListener('keydown', onGlobalKeyDown, true);
  }, [
    status.authenticated,
    status.unlocked,
    tabs,
    activeTabId,
    shortcuts,
    tabJumpMod,
    recordingAction,
    showShortcutsModal,
    toggleSidebarVisibility,
    toggleAppFullscreen,
  ]);

  const handleSettingsChange = (next: TerminalSettings) => {
    setTerminalSettings(next);
    saveTerminalSettings(next);
  };

  const toggleTelemetry = () => {
    setTelemetryEnabled((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(TELEMETRY_ENABLED_KEY, String(next));
      void api.savePreferences({ ui_state: { telemetry_enabled: next } }).catch(() => {});
      } catch {
        // Ignore storage quota errors
      }
      return next;
    });
  };

  const toggleFolder = (folder: string) => {
    setCollapsedFolders((prev) => ({ ...prev, [folder]: !prev[folder] }));
  };

  useEffect(() => {
      let cancelled = false;
      void (async () => {
        try {
          const prefs = await api.getPreferences();
          if (cancelled || !prefs) return;
          if (prefs.terminal_settings) {
            const resolved = parseTerminalSettingsObject(
              prefs.terminal_settings as Partial<TerminalSettings>
            );
            setTerminalSettings(resolved);
            saveTerminalSettings(resolved, false);
          }
          const ui = prefs.ui_state;
          if (ui && typeof ui === 'object') {
            if (ui.shortcuts && typeof ui.shortcuts === 'object') {
              const sc = mergeShortcutsMap(ui.shortcuts);
              setShortcuts(sc);
              setDraftShortcuts(sc);
              saveShortcuts(sc);
            }
            if (ui.tab_jump_mod === 'alt' || ui.tab_jump_mod === 'ctrl+alt' || ui.tab_jump_mod === 'off') {
              setTabJumpMod(ui.tab_jump_mod);
              setDraftTabJumpMod(ui.tab_jump_mod);
              saveTabJumpModifier(ui.tab_jump_mod);
            }
            const persistedPins = sanitizePinnedToolbarList(ui.pinned_toolbar_items);
            if (persistedPins !== null) {
              setPinnedItems(persistedPins);
              try {
                localStorage.setItem(PINNED_TOOLBAR_KEY, JSON.stringify(persistedPins));
              } catch {}
            }
            if (typeof ui.toolbar_locked === 'boolean') {
              setToolbarLocked(ui.toolbar_locked);
              try {
                localStorage.setItem(TOOLBAR_LOCKED_KEY, String(ui.toolbar_locked));
              } catch {}
            }
            if (typeof ui.fs_hide_topbar === 'boolean') {
              setFsHideTopBar(ui.fs_hide_topbar);
              try {
                localStorage.setItem(FS_HIDE_TOPBAR_KEY, String(ui.fs_hide_topbar));
              } catch {}
            }
            if (typeof ui.fs_hide_sidebar === 'boolean') {
              setFsHideSidebar(ui.fs_hide_sidebar);
              try {
                localStorage.setItem(FS_HIDE_SIDEBAR_KEY, String(ui.fs_hide_sidebar));
              } catch {}
            }
            if (typeof ui.restore_tabs_on_startup === 'boolean') {
              setRestoreTabsOnStartup(ui.restore_tabs_on_startup);
              try {
                localStorage.setItem(RESTORE_TABS_KEY, String(ui.restore_tabs_on_startup));
              } catch {}
            }
            if (
              typeof ui.sidebar_width === 'number' &&
              Number.isFinite(ui.sidebar_width) &&
              ui.sidebar_width >= MIN_SIDEBAR_WIDTH &&
              ui.sidebar_width <= MAX_SIDEBAR_WIDTH
            ) {
              const clamped = Math.round(ui.sidebar_width);
              setSidebarWidth(clamped);
              try {
                localStorage.setItem(SIDEBAR_WIDTH_KEY, String(clamped));
              } catch {}
            }
          }
        } catch {
          // Ignore if preferences are not initialized yet
        }
      })();
    return () => {
      cancelled = true;
    };
  }, []);

    const refreshAll = useCallback(async () => {
    try {
    const st = await api.getStatus();
    setStatus(st);
    if (!st.authenticated) {
      setSessions([]);
      setFolders([]);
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
    setFolders(sessRes.folders || []);
    setSshConfigSettings(sessRes.ssh_config_settings || {});
    setSnippets(snipRes || []);
    setTunnels(tunRes || []);
    void api.getVpnStatus().then((vs) => setVpnStatus(vs)).catch(() => {});
    if (st.unlocked) {
      const creds = await api.getCredentials();
      setCredentials(creds || []);
    } else {
      setCredentials([]);
    }
    } finally {
      setInitialStatusLoaded(true);
    }
  }, []);

  useEffect(() => {
    refreshAll();
  }, [refreshAll]);

  // Reset restore flags on logout so next login restores cleanly
  useEffect(() => {
    if (!status.authenticated) {
      restoredTabsOnceRef.current = false;
      tabsReadyToPersistRef.current = false;
    }
  }, [status.authenticated]);

  // Restore last open tabs & split layout once vault is unlocked
  useEffect(() => {
    if (!initialStatusLoaded || !status.authenticated || !status.unlocked) return;
    if (restoredTabsOnceRef.current) return;
    restoredTabsOnceRef.current = true;

    let cancelled = false;
    void (async () => {
      try {
        const [prefsRes, sessRes] = await Promise.all([
          api.getPreferences().catch(() => null),
          api.getSessions().catch(() => null),
        ]);
        if (cancelled) return;

        const ui = prefsRes?.ui_state as Record<string, unknown> | undefined;
        const shouldRestore =
          typeof ui?.restore_tabs_on_startup === 'boolean'
            ? ui.restore_tabs_on_startup
            : restoreTabsOnStartup;

        if (!shouldRestore) return;

        let snap: PersistedTabSnapshot | null = null;
        const remote = ui?.saved_tabs as PersistedTabSnapshot | undefined;
        if (remote && Array.isArray(remote.tabs)) {
          snap = remote;
        }
        if (!snap) {
          try {
            const raw = localStorage.getItem(SAVED_TABS_KEY);
            if (raw) snap = JSON.parse(raw) as PersistedTabSnapshot;
          } catch {}
        }
        if (!snap || !Array.isArray(snap.tabs) || snap.tabs.length === 0) return;

        const liveSessions: Session[] = Array.isArray(sessRes)
          ? sessRes
          : Array.isArray((sessRes as { sessions?: Session[] } | null)?.sessions)
          ? (sessRes as { sessions: Session[] }).sessions
          : sessions;
        const byId = new Map(liveSessions.map((s) => [s.id, s]));
        const reopened: OpenTab[] = [];
        const seenTabIds = new Set<string>();

        for (const item of snap.tabs) {
          if (!item || !item.tabId || seenTabIds.has(item.tabId)) continue;
          seenTabIds.add(item.tabId);
          if (item.type === 'local' || item.sessionId === '__local__') {
            reopened.push({
              tabId: item.tabId,
              session: {
                id: '__local__',
                type: 'local',
                name: 'Localhost',
                host: 'localhost',
                port: 0,
                username: 'local',
                credential_id: '',
              },
              customTitle: item.customTitle,
            });
          } else {
            const sess = byId.get(item.sessionId);
            if (sess) {
              reopened.push({
                tabId: item.tabId,
                session: sess,
                customTitle: item.customTitle,
              });
            }
          }
        }

        if (reopened.length === 0) return;
        const validIds = new Set(reopened.map((t) => t.tabId));
        const nextActive =
          snap.activeTabId && validIds.has(snap.activeTabId)
            ? snap.activeTabId
            : reopened[0].tabId;
        const nextPanes = (snap.paneTabIds || []).filter((id) => validIds.has(id));
        const nextLayout: LayoutMode = snap.layoutMode || 'single';

        setTabs((prev) => {
          if (prev.length > 0) return prev;
          setActiveTabId(nextActive);
          setLayoutMode(nextLayout);
          setPaneTabIds(nextPanes.length > 0 ? nextPanes : [nextActive]);
          setShowHomeOverlay(false);
          return reopened;
        });
      } finally {
        if (!cancelled) {
          tabsReadyToPersistRef.current = true;
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [initialStatusLoaded, status.authenticated, status.unlocked, restoreTabsOnStartup, sessions]);

  // Persist open tabs & layout to preferences.json so desktop restarts resume where you left off
  useEffect(() => {
    if (!status.authenticated || !status.unlocked || !tabsReadyToPersistRef.current) return;
    const snapshot: PersistedTabSnapshot = {
      tabs: tabs.map((t) => ({
        tabId: t.tabId,
        sessionId: t.session.id,
        type: t.session.type,
        customTitle: t.customTitle,
      })),
      activeTabId,
      layoutMode,
      paneTabIds,
    };
    const timer = window.setTimeout(() => {
      try {
        localStorage.setItem(SAVED_TABS_KEY, JSON.stringify(snapshot));
      } catch {}
      void api.savePreferences({ ui_state: { saved_tabs: snapshot } }).catch(() => {});
    }, 200);
    return () => window.clearTimeout(timer);
  }, [status.authenticated, status.unlocked, tabs, activeTabId, layoutMode, paneTabIds]);
  useEffect(() => {
    if (!status.authenticated || !loadCheckUpdateOnLogin()) return;
    let cancelled = false;
    const runCheck = async () => {
      try {
        const res = await api.checkForUpdate();
        if (!cancelled) {
          setUpdateBadgeCount(res.update_available ? 1 : 0);
          setAvailableUpdate(res.update_available ? res : null);
        }
      } catch {
        // Ignore transient network errors during update check
      }
    };
    void runCheck();
    const interval = window.setInterval(() => {
      void runCheck();
    }, 6 * 60 * 60 * 1000);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [status.authenticated]);


  // Live ~/.ssh/config auto-sync on focus and every 3 seconds
  useEffect(() => {
    if (!status.authenticated) return;
    let cancelled = false;
    const syncSessionsQuietly = async () => {
      try {
        const sessRes = await api.getSessions();
        if (cancelled) return;
        setSessions(sessRes.sessions || []);
        setFolders(sessRes.folders || []);
        setSshConfigSettings(sessRes.ssh_config_settings || {});
      } catch {
        // ignore transient polling errors
      }
    };
    const onFocus = () => void syncSessionsQuietly();
    window.addEventListener('focus', onFocus);
    const timer = window.setInterval(syncSessionsQuietly, 3000);
    return () => {
      cancelled = true;
      window.removeEventListener('focus', onFocus);
      window.clearInterval(timer);
    };
  }, [status.authenticated]);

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

  const toggleSplitLayoutRef = useRef<(targetMode: LayoutMode) => void>(() => {});

  const startBackgroundUpdate = useCallback(async () => {
    setApplyingTopUpdate(true);
    setTopUpdateError('');
    setTopUpdateMessage('Starting update download...');
    try {
      const res = await api.applyUpdate();
      if (res.progress) {
        setUpdateProgress(res.progress);
      } else {
        setUpdateProgress((prev) => ({
          active: true,
          phase: 'checking',
          tag_name: availableUpdate?.tag_name || prev?.tag_name || '',
          latest_version: availableUpdate?.latest_version || prev?.latest_version || '',
          asset_name: availableUpdate?.asset_name || prev?.asset_name || '',
          html_url: availableUpdate?.html_url || prev?.html_url || '',
          pkg_kind: prev?.pkg_kind || '',
          downloaded_bytes: 0,
          total_bytes: 0,
          percent: 0,
          speed_bps: 0,
          eta_seconds: -1,
          installed: false,
          relaunching: false,
          message: res.message || 'Downloading update in background...',
          updated_at: new Date().toISOString(),
        }));
      }
      notify('Downloading update in background — you can keep working');
    } catch (err) {
      const msg = (err as Error).message || 'Update failed';
      setTopUpdateMessage('');
      setTopUpdateError(msg);
      setApplyingTopUpdate(false);
      notify(`Update error: ${msg}`);
    }
  }, [availableUpdate]);

  const cancelBackgroundUpdate = useCallback(async () => {
    try {
      const res = await api.cancelUpdate();
      setUpdateProgress(res.progress);
      setApplyingTopUpdate(false);
      setTopUpdateMessage('');
      setTopUpdateError('');
      notify('Update download canceled');
    } catch {
      // Ignore cancel errors
    }
  }, []);

  useEffect(() => {
    if (!status.authenticated) return;
    let cancelled = false;
    api
      .getUpdateProgress()
      .then((snap) => {
        if (cancelled) return;
        if (snap && snap.phase !== 'idle') {
          setUpdateProgress(snap);
          setApplyingTopUpdate(Boolean(snap.active));
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [status.authenticated]);

  useEffect(() => {
    if (!updateProgress?.active) return;
    let cancelled = false;
    const timer = window.setInterval(async () => {
      try {
        const snap = await api.getUpdateProgress();
        if (cancelled) return;
        setUpdateProgress(snap);
        setApplyingTopUpdate(Boolean(snap.active));
        if (snap.message) setTopUpdateMessage(snap.message);
        if (snap.phase === 'error') {
          setTopUpdateError(snap.error || 'Update failed');
        }
      } catch {
        // Ignore transient poll errors during restart
      }
    }, 350);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [updateProgress?.active]);

  useEffect(() => {
    const nextPhase = updateProgress?.phase || 'idle';
    const prevPhase = prevUpdatePhaseRef.current;
    prevUpdatePhaseRef.current = nextPhase;
    if (nextPhase === prevPhase) return;
    if (nextPhase === 'relaunching') {
      setUpdateBadgeCount(0);
      setTopUpdateMessage(updateProgress?.message || 'Update installed — relaunching NedShell...');
      notify(updateProgress?.message || 'Update installed — relaunching NedShell...');
    } else if (nextPhase === 'completed') {
      setApplyingTopUpdate(false);
      setUpdateBadgeCount(0);
      setTopUpdateMessage(updateProgress?.message || 'Update downloaded.');
      notify(updateProgress?.message || 'Update downloaded.');
    } else if (nextPhase === 'error') {
      setApplyingTopUpdate(false);
      setTopUpdateMessage('');
      setTopUpdateError(updateProgress?.error || 'Update failed');
      notify(`Update failed: ${updateProgress?.error || 'unknown error'}`);
    } else if (nextPhase === 'idle' && prevPhase !== 'idle') {
      setApplyingTopUpdate(false);
    }
  }, [updateProgress?.phase, updateProgress?.message, updateProgress?.error]);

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

  toggleSplitLayoutRef.current = (targetMode: LayoutMode) => {
    if (targetMode === 'single') {
      changeLayoutMode('single');
      notify('Layout: Single pane');
      return;
    }
    const nextMode: LayoutMode = layoutMode === targetMode ? 'single' : targetMode;
    changeLayoutMode(nextMode);
    const label =
      nextMode === 'single'
        ? 'Single pane'
        : nextMode === 'cols'
        ? tabs.length >= 2
          ? 'Side-by-side split'
          : 'Side-by-side split (open another tab for pane 2)'
        : nextMode === 'rows'
        ? tabs.length >= 2
          ? 'Top / bottom split'
          : 'Top / bottom split (open another tab for pane 2)'
        : tabs.length >= 2
        ? 'Grid split'
        : 'Grid split (open another tab for more panes)';
    notify(`Layout: ${label}`);
  };

  const selectTab = (tabId: string) => {
    setShowHomeOverlay(false);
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
    setShowHomeOverlay(false);
    if (targetSessions.length === 0) return;
    const seenFolders = new Set<string>();
    for (const s of targetSessions) {
      if (s.type !== 'local') {
        recordRecentSession(s.id);
        const folder = s.folder_id || 'General';
        if (!seenFolders.has(folder)) {
          seenFolders.add(folder);
          recordRecentFolder(folder);
        }
      }
    }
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

  const openHostTerminal = (_splitPane = false, initialCommand?: string, customTitle?: string) => {
    setShowHomeOverlay(false);
    const session: Session = { id: '__local__', type: 'local', name: 'Localhost', host: 'localhost', port: 0, username: 'local', credential_id: '' };
    const tabId = `${session.id}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    setTabs((prev) => [...prev, { tabId, session, customTitle, initialCommand }]);
    setActiveTabId(tabId);
    window.setTimeout(() => tabRefs.current[tabId]?.focus(), 120);
    if (!sidebarPinned) updateSidebarOpen(false);
    if (layoutMode === 'single') { setPaneTabIds([tabId]); return; }
    const cap = maxPanesForLayout(layoutMode);
    setPaneTabIds((prev) => {
      if (prev.length < cap) return [...prev, tabId];
      const idx = activeTabId ? prev.indexOf(activeTabId) : -1;
      const next = [...prev];
      if (idx !== -1) next[idx] = tabId; else next[next.length - 1] = tabId;
      return next;
    });
  };

  const openSessionTab = (session: Session) => {
    setShowHomeOverlay(false);
    if (session.type !== 'local') {
      recordRecentSession(session.id);
      recordRecentFolder(session.folder_id || 'General');
    }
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

  const openSessionInSplit = (
    session: Session,
    zone: 'top-left' | 'top-right' | 'bottom' | 'bottom-left' | 'bottom-right'
  ) => {
    if (tabs.length === 0) {
      openSessionTab(session);
      return;
    }
    if (session.type !== 'local') {
      recordRecentSession(session.id);
      if (session.folder_id && session.folder_id !== 'General') {
        recordRecentFolder(session.folder_id);
      }
    }
    const newTabId = `${session.id}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    setTabs((prev) => [...prev, { tabId: newTabId, session }]);
    setActiveTabId(newTabId);

    setPaneTabIds((prev) => {
      const valid = prev.filter((id) => tabs.some((t) => t.tabId === id));
      const base =
        valid.length > 0
          ? valid
          : activeTabId
          ? [activeTabId]
          : tabs[tabs.length - 1]?.tabId
          ? [tabs[tabs.length - 1].tabId]
          : [];

      if (base.length === 0) {
        setLayoutMode('single');
        return [newTabId];
      }

      if (base.length === 1) {
        setLayoutMode('cols');
        return zone === 'top-left' ? [newTabId, base[0]] : [base[0], newTabId];
      }

      // 2 panes -> 3-pane split (slot 0: Top Left, slot 1: Top Right, slot 2: Bottom full-width)
      if (base.length === 2) {
        setLayoutMode('grid');
        if (zone === 'top-left') return [newTabId, base[0], base[1]];
        if (zone === 'top-right') return [base[0], newTabId, base[1]];
        return [base[0], base[1], newTabId];
      }

      // 3+ panes -> 4+ grid
      setLayoutMode('grid');
      if (zone === 'top-left') return [newTabId, ...base];
      if (zone === 'top-right') return [base[0], newTabId, ...base.slice(1)];
      if (zone === 'bottom-left') return [...base.slice(0, 2), newTabId, ...base.slice(2)];
      return [...base, newTabId];
    });

    if (!sidebarPinned) {
      updateSidebarOpen(false);
    }
    const labelMap: Record<typeof zone, string> = {
      'top-left': 'Top Left',
      'top-right': 'Top Right',
      bottom: 'Bottom',
      'bottom-left': 'Left Down',
      'bottom-right': 'Right Down',
    };
    notify(`Attached "${session.name}" to ${labelMap[zone]}`);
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

  const triggerWorkspaceResize = () => {
    window.requestAnimationFrame(() => {
      window.dispatchEvent(new Event('resize'));
    });
  };

  const startResizeDrag = (axis: 'col' | 'row', e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setActiveSplitDrag(axis);
    document.body.style.cursor = axis === 'col' ? 'col-resize' : 'row-resize';
    document.body.style.userSelect = 'none';

    const onMove = (ev: MouseEvent) => {
      if (!workspaceRef.current) return;
      const rect = workspaceRef.current.getBoundingClientRect();
      if (axis === 'col' && rect.width > 0) {
        const pct = ((ev.clientX - rect.left) / rect.width) * 100;
        const clamped = Math.min(85, Math.max(15, Math.round(pct * 10) / 10));
        setColSplitPct(clamped);
        setColWeights([clamped, 100 - clamped]);
        triggerWorkspaceResize();
      } else if (axis === 'row' && rect.height > 0) {
        const pct = ((ev.clientY - rect.top) / rect.height) * 100;
        const clamped = Math.min(85, Math.max(15, Math.round(pct * 10) / 10));
        setRowSplitPct(clamped);
        setRowWeights([clamped, 100 - clamped]);
        triggerWorkspaceResize();
      }
    };

    const onUp = () => {
      setActiveSplitDrag(null);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      triggerWorkspaceResize();
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const startBorderResizeDrag = (
    axis: 'col' | 'row',
    borderIndex: number,
    totalCount: number,
    e: React.MouseEvent
  ) => {
    if (totalCount <= 2) {
      startResizeDrag(axis, e);
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    setActiveSplitDrag(axis);
    document.body.style.cursor = axis === 'col' ? 'col-resize' : 'row-resize';
    document.body.style.userSelect = 'none';

    const startWeights = normalizeSplitWeights(
      axis === 'col' ? colWeights : rowWeights,
      totalCount
    );
    const prefixPct = startWeights.slice(0, borderIndex).reduce((a, b) => a + b, 0);
    const pairTotal = startWeights[borderIndex] + startWeights[borderIndex + 1];
    const minPanePct = Math.min(15, pairTotal / 3);

    const onMove = (ev: MouseEvent) => {
      if (!workspaceRef.current) return;
      const rect = workspaceRef.current.getBoundingClientRect();
      const span = axis === 'col' ? rect.width : rect.height;
      if (span <= 0) return;
      const pointerPct =
        ((axis === 'col' ? ev.clientX - rect.left : ev.clientY - rect.top) / span) * 100;
      const leftSize = Math.min(
        pairTotal - minPanePct,
        Math.max(minPanePct, Math.round((pointerPct - prefixPct) * 10) / 10)
      );
      const next = [...startWeights];
      next[borderIndex] = leftSize;
      next[borderIndex + 1] = Math.round((pairTotal - leftSize) * 10) / 10;
      if (axis === 'col') {
        setColWeights(next);
      } else {
        setRowWeights(next);
      }
      triggerWorkspaceResize();
    };

    const onUp = () => {
      setActiveSplitDrag(null);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      triggerWorkspaceResize();
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const eligibleBroadcastTabs = useMemo(() => {
    const candidateIds =
      layoutMode === 'single'
        ? tabs.map((t) => t.tabId)
        : (() => {
            const valid = paneTabIds.filter((id) => tabs.some((t) => t.tabId === id));
            return valid.length === 0 && activeTabId ? [activeTabId] : valid;
          })();
    const candidateSet = new Set(candidateIds);
    return tabs.filter(
      (t) =>
        candidateSet.has(t.tabId) &&
        t.session.protocol !== 'vnc' &&
        t.session.protocol !== 'rdp'
    );
  }, [layoutMode, paneTabIds, activeTabId, tabs]);

  const broadcastTargetIds = useMemo(() => {
    const mutedSet = new Set(mutedBroadcastTabIds);
    return eligibleBroadcastTabs
      .filter((t) => !mutedSet.has(t.tabId))
      .map((t) => t.tabId);
  }, [eligibleBroadcastTabs, mutedBroadcastTabIds]);

  const toggleTabBroadcastMute = useCallback((tabId: string) => {
    setMutedBroadcastTabIds((prev) =>
      prev.includes(tabId) ? prev.filter((id) => id !== tabId) : [...prev, tabId]
    );
  }, []);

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
    recordRecentTunnel(tun.id);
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
    setShowVaultModal(false);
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

  const applyRemotePreferences = useCallback(async () => {
    try {
      const prefRes = await api.getPreferences();
      if (prefRes?.terminal_settings) {
        const parsedTs = parseTerminalSettingsObject(prefRes.terminal_settings);
        setTerminalSettings(parsedTs);
        saveTerminalSettings(parsedTs);
      }
      const ui = prefRes?.ui_state;
      if (ui && typeof ui === 'object') {
        if (ui.folder_colors && typeof ui.folder_colors === 'object') {
          const fc = ui.folder_colors as Record<string, number>;
          setFolderColors(fc);
          try {
            localStorage.setItem(FOLDER_COLORS_KEY, JSON.stringify(fc));
          } catch {}
        }
        if (typeof ui.telemetry_enabled === 'boolean') {
          setTelemetryEnabled(ui.telemetry_enabled);
          try {
            localStorage.setItem(TELEMETRY_ENABLED_KEY, String(ui.telemetry_enabled));
          } catch {}
        }
        if (ui.shortcuts && typeof ui.shortcuts === 'object') {
          const sc = mergeShortcutsMap(ui.shortcuts);
          setShortcuts(sc);
          setDraftShortcuts(sc);
          saveShortcuts(sc);
        }
        if (ui.tab_jump_mod === 'alt' || ui.tab_jump_mod === 'ctrl+alt' || ui.tab_jump_mod === 'off') {
          setTabJumpMod(ui.tab_jump_mod);
          saveTabJumpModifier(ui.tab_jump_mod);
        }
        const persistedPins = sanitizePinnedToolbarList(ui.pinned_toolbar_items);
        if (persistedPins !== null) {
          setPinnedItems(persistedPins);
          try {
            localStorage.setItem(PINNED_TOOLBAR_KEY, JSON.stringify(persistedPins));
          } catch {}
        }
        if (typeof ui.toolbar_locked === 'boolean') {
          setToolbarLocked(ui.toolbar_locked);
          try {
            localStorage.setItem(TOOLBAR_LOCKED_KEY, String(ui.toolbar_locked));
          } catch {}
        }
        if (typeof ui.fs_hide_topbar === 'boolean') {
          setFsHideTopBar(ui.fs_hide_topbar);
          try {
            localStorage.setItem(FS_HIDE_TOPBAR_KEY, String(ui.fs_hide_topbar));
          } catch {}
        }
        if (typeof ui.fs_hide_sidebar === 'boolean') {
          setFsHideSidebar(ui.fs_hide_sidebar);
          try {
            localStorage.setItem(FS_HIDE_SIDEBAR_KEY, String(ui.fs_hide_sidebar));
          } catch {}
        }
        if (typeof ui.restore_tabs_on_startup === 'boolean') {
          setRestoreTabsOnStartup(ui.restore_tabs_on_startup);
          try {
            localStorage.setItem(RESTORE_TABS_KEY, String(ui.restore_tabs_on_startup));
          } catch {}
        }
        if (
          typeof ui.sidebar_width === 'number' &&
          Number.isFinite(ui.sidebar_width) &&
          ui.sidebar_width >= MIN_SIDEBAR_WIDTH &&
          ui.sidebar_width <= MAX_SIDEBAR_WIDTH
        ) {
          const clamped = Math.round(ui.sidebar_width);
          setSidebarWidth(clamped);
          try {
            localStorage.setItem(SIDEBAR_WIDTH_KEY, String(clamped));
          } catch {}
        }
      }
    } catch {
      // Ignore if preferences.json is not present yet
    }
  }, []);

  const handlePull = async () => {
    try {
      const res = await api.syncPull();
      await refreshAll();
      await applyRemotePreferences();
      const fileCount = res?.files?.length ?? 0;
      const branchLabel = res?.branch ? ` (${res.branch})` : '';
      if (res?.vault_locked) {
        notify(`Pulled ${fileCount} file(s)${branchLabel} — unlock Vault with your synced Master Password`);
      } else {
        const sCount = typeof res?.sessions_count === 'number' ? res.sessions_count : null;
        const fCount = typeof res?.folders_count === 'number' ? res.folders_count : null;
        const detail = sCount !== null ? ` (${sCount} sessions, ${fCount ?? 0} folders)` : '';
        notify(`Pulled ${fileCount} file(s)${branchLabel}${detail}`);
      }
    } catch (err) {
      notify((err as Error).message);
    }
  };

  const handlePush = async () => {
    try {
      const res = await api.syncPush();
      const fileCount = res?.files?.length ?? 0;
      const branchLabel = res?.branch ? ` to ${res.branch}` : '';
      const sCount = typeof res?.sessions_count === 'number' ? ` (${res.sessions_count} sessions)` : '';
      if (res?.changed === false) {
        notify(`Remote${branchLabel} is already up to date${sCount}`);
      } else {
        notify(`Pushed ${fileCount} file(s)${branchLabel}${sCount}`);
      }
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
        subtitle: `Toggle left session panel visibility (${shortcuts.toggleSidebar.label})`,
        keywords: 'sidebar panel hide show drawer',
        onSelect: toggleSidebarVisibility,
      },
      {
        id: 'toggle-fullscreen',
        label: isFullscreen ? 'Exit Fullscreen Mode' : 'Enter Fullscreen Mode',
        subtitle: `Toggle fullscreen workspace (${shortcuts.toggleFullscreen.label})`,
        keywords: 'fullscreen maximize window f11',
        onSelect: () => void toggleAppFullscreen(),
      },
      {
        id: 'fs-hide-topbar',
        label: fsHideTopBar ? 'Fullscreen: Show Top Bar' : 'Fullscreen: Hide Top Bar',
        subtitle: 'Choose whether the top tab/tool bar hides automatically in fullscreen',
        keywords: 'fullscreen zen hide top bar header chrome',
        onSelect: toggleFsHideTopBar,
      },
      {
        id: 'fs-hide-sidebar',
        label: fsHideSidebar ? 'Fullscreen: Show Left Sidebar' : 'Fullscreen: Hide Left Sidebar',
        subtitle: 'Choose whether the left sidebar & rail hide automatically in fullscreen',
        keywords: 'fullscreen zen hide left sidebar panel chrome',
        onSelect: toggleFsHideSidebar,
      },
      {
        id: 'save-current-workspace',
        label: 'Save Current Workspace Preset (Layout + Tunnels)',
        subtitle: 'Save open tabs, split layout, and running tunnels for 1-click launch from Home',
        keywords: 'workspace preset save layout split tunnels cluster snapshot',
        onSelect: openSaveCurrentWorkspaceModal,
      },
      ...savedWorkspaces.map((ws) => ({
        id: `launch-workspace-${ws.id}`,
        label: `Launch Workspace: ${ws.name}`,
        subtitle: `${ws.tabs.length} pane${ws.tabs.length === 1 ? '' : 's'} (${ws.layoutMode})${
          ws.tunnelIds.length > 0 ? ` · ${ws.tunnelIds.length} tunnel${ws.tunnelIds.length === 1 ? '' : 's'}` : ''
        }`,
        keywords: `workspace preset launch ${ws.name} ${ws.tabs.map((t) => t.label).join(' ')}`,
        onSelect: () => {
          void launchWorkspace(ws);
        },
      })),
      {
        id: 'toggle-restore-tabs',
        label: restoreTabsOnStartup ? 'Startup: Disable Restore Last Tabs' : 'Startup: Enable Restore Last Tabs',
        subtitle: 'Reopen your last open terminal tabs and split layout automatically on launch',
        keywords: 'restore reopen last tabs session startup resume workspace',
        onSelect: toggleRestoreTabsOnStartup,
      },
      {
        id: 'open-topology-map',
        label: 'Interactive Bastion & Tunnel Topology Map',
        subtitle: 'Visualize jump-host chains, active SSH sessions, and port forwarding tunnels',
        keywords: 'topology map graph bastion jump host tunnel network visual',
        onSelect: () => setShowTopologyModal(true),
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
        id: 'export-sessions',
        label: 'Export Sessions Inventory (Excel, SSH Config, Ansible, CSV, JSON)',
        subtitle: 'Download hosts list as .xlsx, ~/.ssh/config, hosts.ini, CSV, JSON, or Markdown',
        keywords: 'export download excel xlsx csv ssh config ansible inventory backup',
        onSelect: () => setShowExportModal(true),
      },
      {
        id: 'appearance',
        label: 'Terminal Themes & Font Settings',
        subtitle: 'Switch Midnight Slate, Obsidian OLED, Tokyo Night, Dracula, Nord, Gruvbox, or Daylight Light',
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
        id: 'about-nedshell',
        label: 'About NedShell',
        subtitle: 'Version info, architecture highlights & Arash Foroughi links',
        keywords: 'about version creator arash foroughi github linkedin',
        onSelect: () => setShowAboutModal(true),
      },
      {
        id: 'lock-vault',
        label: 'Lock Vault Now',
        subtitle: 'Wipe decrypted keys from RAM while keeping active sessions alive',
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

  const { groupedSessions, ungroupedSessions } = useMemo(() => {
    const q = search.toLowerCase();
    const filtered = sessions.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        s.host.toLowerCase().includes(q) ||
        (s.username || '').toLowerCase().includes(q) ||
        (s.folder_id || '').toLowerCase().includes(q)
    );
    const explicitFolders = new Set(
      folders.map((f) => (f.name || '').trim()).filter((n) => n && n !== 'General')
    );
    const groups: Record<string, Session[]> = {};
    if (!q) {
      for (const f of folders) {
        const key = (f.name || '').trim();
        if (!key || key === 'General' || groups[key]) continue;
        groups[key] = [];
      }
    }
    const ungrouped: Session[] = [];
    for (const s of filtered) {
      const rawKey = (s.folder_id || '').trim();
      if (!rawKey || (rawKey === 'General' && !explicitFolders.has('General'))) {
        ungrouped.push(s);
      } else {
        (groups[rawKey] ||= []).push(s);
      }
    }
    return { groupedSessions: groups, ungroupedSessions: ungrouped };
  }, [sessions, folders, search]);

  const favoriteSessions = useMemo(() => {
    const q = search.toLowerCase();
    return sessions.filter(
      (s) =>
        !!s.favorite &&
        (s.name.toLowerCase().includes(q) ||
          s.host.toLowerCase().includes(q) ||
          (s.username || '').toLowerCase().includes(q) ||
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
    const targetCount = Math.min(2, totalSlots);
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

  const recentSessions = useMemo(() => {
    const byId = new Map(sessions.map((s) => [s.id, s]));
    return recentSessionIds
      .map((id) => byId.get(id))
      .filter((s): s is Session => Boolean(s));
  }, [recentSessionIds, sessions]);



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
              : 'Record Terminal Session'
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
          <button
            onClick={() =>
              setReplayModal({
                castData: tabRefs.current[activeTab.tabId]?.getCastData() ?? null,
                title: activeTabTitle,
              })
            }
            className="flex items-center gap-1 rounded-md border border-emerald-500/40 bg-emerald-500/15 px-2 py-1 text-[11px] font-medium text-emerald-300 hover:bg-emerald-500/25 whitespace-nowrap"
            title="Open Session Replay & History"
          >
            <Play className="h-3 w-3" /> Replay
          </button>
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
        ...(vpnStatus?.platform !== 'windows'
          ? [
              {
                id: 'vpn' as const,
                label: 'SSH VPN (sshuttle)',
                subtitle: 'System-wide or split-tunnel VPN over SSH & jump chains',
                icon: <Shield className="h-4 w-4 text-emerald-400" />,
                active:
                  rightDrawer === 'vpn' ||
                  vpnStatus?.state === 'connected' ||
                  vpnStatus?.state === 'connecting',
                badge:
                  vpnStatus?.state === 'connected'
                    ? 'Connected'
                    : vpnStatus?.state === 'connecting'
                    ? 'Connecting'
                    : undefined,
                onTrigger: () => {
                  setRightDrawer((d) => (d === 'vpn' ? 'none' : 'vpn'));
                  setShowToolsMenu(false);
                },
              },
            ]
          : []),
        {
          id: 'topology',
          label: 'Bastion & Tunnel Topology Map',
          subtitle: 'Interactive graph of jump chains, servers & active tunnels',
          icon: <Network className="h-4 w-4 text-indigo-400" />,
          active: showTopologyModal,
          onTrigger: () => {
            setShowToolsMenu(false);
            setShowTopologyModal(true);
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
          id: 'clipboard-history',
          label: 'Clipboard History',
          subtitle: `Browse & paste recent copied items (${shortcuts.clipboardHistory.label})`,
          icon: <ClipboardList className="h-4 w-4 text-cyan-400" />,
          onTrigger: () => {
            setShowToolsMenu(false);
            setShowClipboardHistory(true);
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
          id: 'shortcuts',
          label: 'Keyboard Shortcuts',
          subtitle: 'View and customize workspace & terminal hotkeys',
          icon: <Keyboard className="h-4 w-4 text-indigo-400" />,
          onTrigger: () => {
            setShowToolsMenu(false);
            setTabContextMenu(null);
            setShowShortcutsModal((v) => !v);
          },
        },
        {
          id: 'fullscreen',
          label: isFullscreen ? 'Exit Fullscreen' : 'Enter Fullscreen',
          subtitle: `Toggle fullscreen workspace mode (${shortcuts.toggleFullscreen.label})`,
          icon: isFullscreen ? (
            <Minimize2 className="h-4 w-4 text-cyan-400" />
          ) : (
            <Maximize2 className="h-4 w-4 text-cyan-400" />
          ),
          active: isFullscreen,
          onTrigger: () => {
            setShowToolsMenu(false);
            void toggleAppFullscreen();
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

  const handleCreateFolder = async () => {
    const trimmed = newFolderName.trim();
    if (!trimmed) {
      setCreatingFolder(false);
      setNewFolderName('');
      return;
    }
    try {
      await api.createFolder(trimmed);
      setCreatingFolder(false);
      setNewFolderName('');
      setCollapsedFolders((prev) => ({ ...prev, [trimmed]: false }));
      await refreshAll();
      notify(`Created folder "${trimmed}"`);
    } catch (err) {
      notify(`Failed to create folder: ${(err as Error).message}`);
    }
  };

  const handleCommitRenameFolder = async (oldName: string) => {
    const nextName = renameFolderDraft.trim();
    setRenamingFolder(null);
    if (!nextName || nextName === oldName) return;
    try {
      await api.renameFolder(oldName, nextName);
      setCollapsedFolders((prev) => {
        const next = { ...prev };
        if (oldName in next) {
          next[nextName] = next[oldName];
          delete next[oldName];
        }
        try {
          localStorage.setItem(COLLAPSED_FOLDERS_KEY, JSON.stringify(next));
        } catch {
          // ignore storage errors
        }
        return next;
      });
      await refreshAll();
      notify(`Renamed folder "${oldName}" to "${nextName}"`);
    } catch (err) {
      notify(`Failed to rename folder: ${(err as Error).message}`);
    }
  };

  const handleDissolveFolder = async (folderName: string, count: number) => {
    try {
      const removedIds = new Set(
        sessions.filter((s) => (s.folder_id || '').trim() === folderName).map((s) => s.id)
      );
      await api.dissolveFolder(folderName);
      setSelectedSessionIds((prev) => prev.filter((id) => !removedIds.has(id)));
      setCollapsedFolders((prev) => {
        const next = { ...prev };
        delete next[folderName];
        try {
          localStorage.setItem(COLLAPSED_FOLDERS_KEY, JSON.stringify(next));
        } catch {
          // ignore storage errors
        }
        return next;
      });
      await refreshAll();
      notify(
        count > 0
          ? `Deleted folder "${folderName}" and ${count} server${count === 1 ? '' : 's'}`
          : `Deleted folder "${folderName}"`
      );
    } catch (err) {
      notify(`Failed to ungroup folder: ${(err as Error).message}`);
    }
  };

  const handleQuickToggleTunnel = async (tun: TunnelItem) => {
    setTogglingTunnelId(tun.id);
    try {
      if (tun.running) {
        await api.stopTunnel(tun.id);
        notify(`Stopped tunnel "${tun.name}"`);
      } else {
        await api.startTunnel(tun.id);
        notify(`Started tunnel "${tun.name}" on port ${tun.local_port}`);
      }
      await refreshAll();
    } catch (err) {
      notify(`Tunnel error: ${(err as Error).message}`);
    } finally {
      setTogglingTunnelId(null);
    }
  };

    const moveFolderRelativeTo = async (
    sourceFolder: string,
    targetFolder: string,
    position: 'before' | 'after'
  ) => {
    if (!sourceFolder || !targetFolder || sourceFolder === targetFolder) return;
    const currentOrder = Object.keys(groupedSessions);
    const remaining = currentOrder.filter((name) => name !== sourceFolder);
    const targetIdx = remaining.indexOf(targetFolder);
    if (targetIdx === -1) return;
    const insertIdx = position === 'before' ? targetIdx : targetIdx + 1;
    const nextOrder = [...remaining];
    nextOrder.splice(insertIdx, 0, sourceFolder);

    const existingByName = new Map(folders.map((f) => [f.name.trim(), f]));
    const nextFolders: FolderItem[] = nextOrder.map((name, idx) => {
      const existing = existingByName.get(name);
      if (existing) return existing;
      return {
        id: name === 'General' ? 'general' : `fld_${Date.now()}_${idx}`,
        name,
      };
    });
    for (const f of folders) {
      const trimmed = f.name.trim();
      if (trimmed && !nextOrder.includes(trimmed)) {
        nextFolders.push(f);
      }
    }
    setFolders(nextFolders);

    try {
      await api.reorderFolders(nextOrder);
    } catch (err) {
      notify(`Failed to reorder folders: ${(err as Error).message}`);
      await refreshAll();
    }
  };

    const moveSessionToFolder = async (sourceId: string, targetFolder: string) => {
    const source = sessions.find((s) => s.id === sourceId);
    if (!source) return;
    const normalizedFolder = targetFolder.trim() || 'General';
    const moved: Session = { ...source, folder_id: normalizedFolder };
    const remaining = sessions.filter((s) => s.id !== sourceId);
    let insertIdx = remaining.length;
    for (let i = remaining.length - 1; i >= 0; i--) {
      if ((remaining[i].folder_id || 'General') === normalizedFolder) {
        insertIdx = i + 1;
        break;
      }
    }
    const next = [...remaining];
    next.splice(insertIdx, 0, moved);
    setSessions(next);
    setCollapsedFolders((prev) => ({ ...prev, [normalizedFolder]: false }));
    try {
      await api.reorderSessions(next);
      if ((source.folder_id || 'General') !== normalizedFolder) {
        notify(`Moved "${source.name}" to ${normalizedFolder}`);
      }
    } catch (err) {
      notify(`Failed to move server: ${(err as Error).message}`);
      await refreshAll();
    }
  };

  const moveSessionRelativeTo = async (
    sourceId: string,
    targetId: string,
    position: 'before' | 'after',
    adoptTargetFolder: boolean
  ) => {
    if (sourceId === targetId) return;
    const source = sessions.find((s) => s.id === sourceId);
    const target = sessions.find((s) => s.id === targetId);
    if (!source || !target) return;

    const targetFolder = target.folder_id || 'General';
    const moved: Session = {
      ...source,
      folder_id: adoptTargetFolder ? targetFolder : source.folder_id,
    };
    const remaining = sessions.filter((s) => s.id !== sourceId);
    const targetIdx = remaining.findIndex((s) => s.id === targetId);
    if (targetIdx === -1) return;
    const insertIdx = position === 'before' ? targetIdx : targetIdx + 1;
    const next = [...remaining];
    next.splice(insertIdx, 0, moved);
    setSessions(next);
    try {
      await api.reorderSessions(next);
      if (adoptTargetFolder && (source.folder_id || 'General') !== targetFolder) {
        notify(`Moved "${source.name}" to ${targetFolder}`);
      }
    } catch (err) {
      notify(`Failed to reorder server: ${(err as Error).message}`);
      await refreshAll();
    }
  };

    const [movingSessions, setMovingSessions] = useState<Session[] | null>(null);
  const [moveTargetFolder, setMoveTargetFolder] = useState('');
  const [moveNewFolder, setMoveNewFolder] = useState('');
  const [moveBusy, setMoveBusy] = useState(false);

  const handleConfirmMoveToFolder = async () => {
    if (!movingSessions || movingSessions.length === 0) return;
    const destFolder = moveNewFolder.trim() || moveTargetFolder.trim();
    setMoveBusy(true);
    try {
      for (const s of movingSessions) {
        if (s.source === 'ssh_config') {
          await api.saveSession({ ...s, id: '', source: 'vault', folder_id: destFolder });
        } else {
          await api.saveSession({ ...s, folder_id: destFolder });
        }
      }
      setMovingSessions(null);
      setMoveNewFolder('');
      setSelectedSessionIds([]);
      setMultiSelectMode(false);
      await refreshAll();
      notify(movingSessions.length > 1 ? `Moved ${movingSessions.length} servers to "${destFolder || 'Root'}"` : `Moved "${movingSessions[0].name}" to "${destFolder || 'Root'}"`);
    } catch (err) {
      notify(`Move failed: ${(err as Error).message}`);
    } finally {
      setMoveBusy(false);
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

  if (!initialStatusLoaded) {
    return <div className="h-screen w-screen bg-[#090d16]" />;
  }

  return (
    <div className="relative flex flex-col h-screen w-screen overflow-hidden nedshell-canvas-bg text-slate-200">
        {/* Always-visible compact tab strip when Top Bar is hidden in Fullscreen (hover reveals full top bar) */}
        {isFullscreen && fsHideTopBar && (
          <div
            onMouseEnter={handleFsTopBarEnter}
            onMouseMove={handleFsTopBarEnter}
            className="flex h-7 shrink-0 items-center justify-between gap-2 border-b border-slate-800/80 bg-slate-950/95 px-2 select-none"
          >
            <div className="flex flex-1 items-center gap-1 overflow-x-auto min-w-0">
              {tabs.map((t) => {
                const focused = t.tabId === activeTabId;
                const inSplit = isSplit && visiblePaneIds.includes(t.tabId);
                const isRec = !!recordingByTab[t.tabId]?.isRecording;
                const tabAlert = tabAlerts[t.tabId];
                const label = t.customTitle || t.session.name;
                return (
                  <button
                    key={t.tabId}
                    type="button"
                    onClick={() => selectTab(t.tabId)}
                    className={`flex max-w-[190px] items-center gap-1.5 rounded px-2 py-0.5 text-[11px] transition-colors shrink-0 ${
                      focused
                        ? 'bg-indigo-500/25 text-white ring-1 ring-indigo-500/50 font-medium'
                        : inSplit
                        ? 'bg-slate-800/80 text-slate-200'
                        : 'text-slate-400 hover:bg-slate-800/60 hover:text-slate-200'
                    }`}
                    title={label}
                  >
                    <span
                      className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                        isRec
                          ? 'bg-rose-400 animate-pulse'
                          : tabAlert
                          ? 'bg-amber-400 animate-pulse'
                          : focused
                          ? 'bg-cyan-400'
                          : 'bg-slate-600'
                      }`}
                    />
                    <span className="truncate">{label}</span>
                  </button>
                );
              })}
              {tabs.length === 0 && (
                <span className="px-1.5 text-[11px] text-slate-500">Home Dashboard</span>
              )}
            </div>
            <span className="shrink-0 text-[10px] text-slate-500">
              Hover top for toolbar
            </span>
          </div>
        )}
        <header
          onMouseEnter={isFullscreen && fsHideTopBar ? handleFsTopBarEnter : undefined}
          onMouseLeave={isFullscreen && fsHideTopBar ? handleFsTopBarLeave : undefined}
          onMouseDown={handleTitlebarMouseDown}
          onDoubleClick={(e) => {
            if (!windowInfo.desktop) return;
            const target = e.target as HTMLElement | null;
            if (
              target?.closest(
                'button, a, input, select, textarea, [role="button"], [draggable="true"], [data-tab-item="true"], [data-window-controls="true"], .nedshell-titlebar-nodrag'
              )
            ) {
              return;
            }
            void handleToggleMaximizeWindow();
          }}
          className={
            isFullscreen && fsHideTopBar
              ? `nedshell-titlebar-drag absolute inset-x-0 top-0 z-50 flex h-10 shrink-0 items-center justify-between border-b border-slate-700/90 bg-slate-900 shadow-2xl shadow-black px-2 gap-2 transition-all duration-150 ${
                  fsTopBarHovered || showToolsMenu || Boolean(tabContextMenu)
                    ? 'translate-y-0 opacity-100 pointer-events-auto'
                    : '-translate-y-full opacity-0 pointer-events-none'
                }`
              : `nedshell-titlebar-drag relative z-40 flex h-10 shrink-0 select-none items-center justify-between border-b border-slate-800 bg-slate-950/90 gap-2 ${
                  windowInfo.desktop && windowInfo.platform === 'darwin' && !isFullscreen
                    ? 'pl-[86px] pr-2'
                    : 'px-2'
                }`
          }
          >
          {/* Left: Sidebar reveal button + Draggable Single-Line Tabs */}
          <div className="flex flex-1 items-center gap-1.5 min-w-0">

            <div className="flex flex-1 items-center gap-1 overflow-hidden min-w-0 py-0.5">
              {tabs.map((t, idx) => {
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
                      data-tab-item="true"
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
                    className={`flex min-w-[68px] max-w-[190px] flex-1 basis-0 items-center gap-1.5 overflow-hidden rounded-md px-2 py-1 text-xs cursor-pointer border transition-colors select-none ${isDropTarget ? 'border-l-2 border-l-cyan-400' : ''} ${
                      draggedTabId === t.tabId ? 'opacity-50' : ''
                    } ${
                      broadcastMode
                        ? broadcastTargetIds.includes(t.tabId)
                          ? 'border-amber-500/60 bg-amber-500/15 text-amber-100'
                          : focused
                          ? 'border-slate-600/80 bg-slate-900/70 text-slate-400 opacity-75'
                          : 'border-slate-800/70 bg-slate-950/40 text-slate-500 opacity-60 hover:opacity-80'
                        : focused
                        ? tabTheme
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
                    {altHeld && idx < 9 ? (
                      <kbd className="inline-flex h-4 min-w-[16px] shrink-0 items-center justify-center rounded border border-indigo-400/60 bg-indigo-500/25 px-1 font-mono text-[10px] font-bold text-indigo-200">
                        {idx === 8 && tabs.length > 9 ? '9' : idx + 1}
                      </kbd>
                    ) : (
                      <TerminalIcon
                        className={`h-3.5 w-3.5 shrink-0 ${
                          broadcastMode
                            ? broadcastTargetIds.includes(t.tabId)
                              ? 'text-amber-400'
                              : 'text-slate-500'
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
                    )}
                    <span className="min-w-0 flex-1 truncate font-medium">{label}</span>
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

              {/* Tabby-style New Localhost (+), Home Dashboard, and Command Palette buttons */}
              <div className="flex shrink-0 items-center gap-0.5 pl-0.5">
                <button
                  type="button"
                  onClick={() => openHostTerminal(false)}
                  className="flex h-7 w-7 items-center justify-center rounded-md text-slate-400 hover:bg-slate-800/80 hover:text-white transition-colors"
                  title={`New Localhost Tab (${shortcuts.newTab.label})`}
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setShowHomeOverlay((v) => (tabs.length === 0 ? true : !v))}
                  className={`flex h-7 w-7 items-center justify-center rounded-md transition-colors ${
                    tabs.length === 0 || showHomeOverlay
                      ? 'bg-cyan-500/20 text-cyan-300 ring-1 ring-cyan-500/40'
                      : 'text-slate-400 hover:bg-slate-800/80 hover:text-white'
                  }`}
                  title="Home Dashboard"
                >
                  <Home className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setShowPalette(true)}
                  className="flex h-7 w-7 items-center justify-center rounded-md text-slate-400 hover:bg-slate-800/80 hover:text-indigo-300 transition-colors"
                  title={`Command Palette & Quick Connect (${shortcuts.commandPalette.label})`}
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
          <div className="nedshell-toolbar-glass flex items-center gap-1.5 shrink-0">

            {(() => {
              const orderedToolbarIds: ToolbarItemId[] = [...pinnedItems];
              if (activeTab && tabs.length >= 2 && broadcastMode && !orderedToolbarIds.includes('broadcast')) {
                orderedToolbarIds.push('broadcast');
              }
              if (
                activeTab &&
                (activeRec?.isRecording || activeRec?.hasRecording) &&
                !orderedToolbarIds.includes('recording')
              ) {
                orderedToolbarIds.push('recording');
              }

              const renderToolbarNode = (id: ToolbarItemId): React.ReactNode => {
                switch (id) {
                  case 'layout':
                    if (!activeTab) return null;
                    return (
                      <div
                        className="flex items-center rounded-md border border-slate-700 bg-slate-800/60 p-0.5 shrink-0"
                        title="Terminal Split Layout (drag to reorder)"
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
                    );
                  case 'theme':
                    return (
                      <button
                        type="button"
                        onClick={() => setShowAppearanceModal(true)}
                        className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md border transition-colors ${
                          showAppearanceModal
                            ? 'border-indigo-500 bg-indigo-600/25 text-white'
                            : 'border-slate-700 bg-slate-800/70 text-slate-300 hover:border-indigo-500/50 hover:text-white'
                        }`}
                        title={toolbarLocked ? 'Terminal Themes, Font & Cursor Settings' : 'Terminal Themes, Font & Cursor Settings (drag to reorder)'}
                        aria-label="Themes"
                      >
                        <Palette className="h-3.5 w-3.5" />
                      </button>
                    );
                  case 'shortcuts':
                    return (
                      <button
                        type="button"
                        onClick={() => {
                          setShowToolsMenu(false);
                          setTabContextMenu(null);
                          setShowShortcutsModal((v) => !v);
                        }}
                        className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md border transition-colors ${
                          showShortcutsModal
                            ? 'border-indigo-500 bg-indigo-600/25 text-white'
                            : 'border-slate-700 bg-slate-800/70 text-slate-300 hover:border-indigo-500/50 hover:text-white'
                        }`}
                        title={`Keyboard Shortcuts (${shortcuts.shortcutsModal.label}) — drag to reorder`}
                        aria-label="Keyboard Shortcuts"
                      >
                        <Keyboard className="h-3.5 w-3.5" />
                      </button>
                    );
                  case 'fullscreen':
                    return (
                      <button
                        type="button"
                        onClick={() => void toggleAppFullscreen()}
                        className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md border transition-colors ${
                          isFullscreen
                            ? 'border-cyan-500 bg-cyan-500/20 text-cyan-200'
                            : 'border-slate-700 bg-slate-800/70 text-slate-300 hover:border-indigo-500/50 hover:text-white'
                        }`}
                        title={`${isFullscreen ? 'Exit Fullscreen' : 'Enter Fullscreen'} (${shortcuts.toggleFullscreen.label})`}
                        aria-label="Toggle Fullscreen"
                      >
                        {isFullscreen ? (
                          <Minimize2 className="h-3.5 w-3.5" />
                        ) : (
                          <Maximize2 className="h-3.5 w-3.5" />
                        )}
                      </button>
                    );
                  case 'snippets':
                    if (!activeTab) return null;
                    return (
                      <button
                        type="button"
                        data-drawer-toggle="true"
                        onClick={() => setRightDrawer((d) => (d === 'snippets' ? 'none' : 'snippets'))}
                        className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md border transition-colors ${
                          rightDrawer === 'snippets'
                            ? 'border-indigo-500 bg-indigo-600/25 text-white'
                            : 'border-slate-700 bg-slate-800/70 text-slate-300 hover:border-indigo-500/50 hover:text-white'
                        }`}
                        title={toolbarLocked ? 'Command Snippets' : 'Command Snippets (drag to reorder)'}
                        aria-label="Command Snippets"
                      >
                        <Code2 className="h-3.5 w-3.5" />
                      </button>
                    );
                  case 'sftp':
                    if (!activeTab || isLocalhostTab) return null;
                    return (
                      <button
                        type="button"
                        data-drawer-toggle="true"
                        onClick={() => setRightDrawer((d) => (d === 'sftp' ? 'none' : 'sftp'))}
                        className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs border whitespace-nowrap ${
                          rightDrawer === 'sftp'
                            ? 'border-indigo-500 bg-indigo-500/20 text-indigo-300'
                            : 'border-slate-700 bg-slate-800/60 text-slate-300 hover:text-white'
                        }`}
                        title="SFTP File Browser & Editor (drag to reorder)"
                      >
                        <HardDrive className="h-3.5 w-3.5" /> SFTP
                      </button>
                    );
                  case 'broadcast':
                    if (!activeTab || tabs.length < 2) return null;
                    return (
                      <button
                        type="button"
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
                    );
                  case 'recording':
                    if (!activeTab) return null;
                    return renderRecordingControls();
                  case 'replay':
                    return (
                      <button
                        type="button"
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
                    );
                  case 'stats':
                    return (
                      <button
                        type="button"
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
                    );
                  case 'alerts':
                    return (
                      <button
                        type="button"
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
                    );
                  case 'audit':
                    return (
                      <button
                        type="button"
                        data-drawer-toggle="true"
                        onClick={() => setRightDrawer((d) => (d === 'audit' ? 'none' : 'audit'))}
                        className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs border whitespace-nowrap ${
                          rightDrawer === 'audit'
                            ? 'border-emerald-500 bg-emerald-500/20 text-emerald-300'
                            : 'border-slate-700 bg-slate-800/60 text-slate-300 hover:text-white'
                        }`}
                        title="Open Activity & Connection Audit Log"
                      >
                        <ScrollText className="h-3.5 w-3.5 text-emerald-400" /> Audit
                      </button>
                    );
                  case 'tunnels':
                    return (
                      <button
                        type="button"
                        data-drawer-toggle="true"
                        onClick={() => setRightDrawer((d) => (d === 'tunnels' ? 'none' : 'tunnels'))}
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
                    );
                  case 'topology':
                    return (
                      <button
                        type="button"
                        onClick={() => setShowTopologyModal(true)}
                        className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs border whitespace-nowrap ${
                          showTopologyModal
                            ? 'border-indigo-500 bg-indigo-500/20 text-indigo-200'
                            : 'border-slate-700 bg-slate-800/60 text-slate-300 hover:border-indigo-500/50 hover:text-white'
                        }`}
                        title="Open Interactive Bastion & Tunnel Topology Map"
                      >
                        <Network className="h-3.5 w-3.5 text-indigo-400" />
                        Topology
                      </button>
                    );
                  case 'clipboard-history':
                    return (
                      <button
                        type="button"
                        onClick={() => setShowClipboardHistory(true)}
                        className="flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-800/60 px-2.5 py-1 text-xs text-slate-300 hover:text-white whitespace-nowrap"
                        title={`Clipboard History (${shortcuts.clipboardHistory.label})`}
                      >
                        <ClipboardList className="h-3.5 w-3.5 text-cyan-400" />
                        Clipboard
                      </button>
                    );
                  case 'find':
                    if (!activeTab) return null;
                    return (
                      <button
                        type="button"
                        onClick={() => tabRefs.current[activeTab.tabId]?.openSearch()}
                        className="flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-800/60 px-2.5 py-1 text-xs text-slate-300 hover:text-white whitespace-nowrap"
                        title="Search Terminal Buffer (Ctrl+Shift+F)"
                      >
                        <Search className="h-3.5 w-3.5" /> Find
                      </button>
                    );
                  default:
                    return null;
                }
              };

              return orderedToolbarIds.map((id) => {
                const node = renderToolbarNode(id);
                if (!node) return null;
                const canDrag = !toolbarLocked && pinnedItems.includes(id);
                const isDragging = draggedToolbarId === id;
                const isOver = dragOverToolbarId === id && draggedToolbarId !== null && draggedToolbarId !== id;
                return (
                  <div
                    key={id}
                    draggable={canDrag}
                    onDragStart={(e) => {
                      if (!canDrag) return;
                      setDraggedToolbarId(id);
                      e.dataTransfer.effectAllowed = 'move';
                      e.dataTransfer.setData('text/plain', id);
                    }}
                    onDragOver={(e) => {
                      if (!canDrag || !draggedToolbarId || draggedToolbarId === id) return;
                      e.preventDefault();
                      e.dataTransfer.dropEffect = 'move';
                      if (dragOverToolbarId !== id) setDragOverToolbarId(id);
                    }}
                    onDragLeave={() => {
                      if (dragOverToolbarId === id) setDragOverToolbarId(null);
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      const sourceId = (draggedToolbarId || e.dataTransfer.getData('text/plain')) as ToolbarItemId;
                      setDraggedToolbarId(null);
                      setDragOverToolbarId(null);
                      if (!sourceId || sourceId === id) return;
                      setPinnedItems((prev) => {
                        const fromIdx = prev.indexOf(sourceId);
                        const toIdx = prev.indexOf(id);
                        if (fromIdx === -1 || toIdx === -1) return prev;
                        const next = [...prev];
                        next.splice(fromIdx, 1);
                        next.splice(toIdx, 0, sourceId);
                        try {
                          localStorage.setItem(PINNED_TOOLBAR_KEY, JSON.stringify(next));
                        } catch {
                          // Ignore storage quota errors
                        }
                        void api.savePreferences({ ui_state: { pinned_toolbar_items: next } }).catch(() => {});
                        return next;
                      });
                    }}
                    onDragEnd={() => {
                      setDraggedToolbarId(null);
                      setDragOverToolbarId(null);
                    }}
                    className={`flex items-center rounded-md transition-all ${
                      canDrag ? 'cursor-grab active:cursor-grabbing' : ''
                    } ${isDragging ? 'opacity-40' : ''} ${
                      isOver ? 'ring-2 ring-indigo-400/80 ring-offset-1 ring-offset-slate-900' : ''
                    }`}
                  >
                    {node}
                  </div>
                );
              });
            })()}

            {((availableUpdate && !updatePillDismissed) || updateProgress?.active) && (
              <div className="relative flex items-center">
                <button
                  type="button"
                  onClick={() => {
                    setShowToolsMenu(false);
                    setTabContextMenu(null);
                    if (availableUpdate) {
                      setShowUpdatePopover((v) => !v);
                    } else {
                      setShowAboutModal(true);
                    }
                  }}
                  className={`nedshell-titlebar-nodrag relative inline-flex h-7 items-center gap-1.5 overflow-hidden rounded-full border px-2.5 text-[11px] font-semibold shadow-sm transition-colors ${
                    updateProgress?.active
                      ? 'border-cyan-500/50 bg-slate-900/90 text-cyan-100 hover:border-cyan-400/75'
                      : 'border-emerald-500/45 bg-emerald-500/15 text-emerald-200 hover:border-emerald-400/70 hover:bg-emerald-500/25 hover:text-white'
                  }`}
                  title={
                    updateProgress?.active
                      ? updateProgress.message || 'Downloading NedShell update in background'
                      : `NedShell ${availableUpdate?.tag_name || ''} is available — click for release notes & update`
                  }
                >
                  {updateProgress?.active && (
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-y-0 left-0 bg-gradient-to-r from-cyan-500/35 to-emerald-500/35 transition-[width] duration-200 ease-out"
                      style={{
                        width: `${
                          updateProgress.phase === 'downloading'
                            ? updateProgress.percent >= 0
                              ? Math.max(4, Math.min(100, updateProgress.percent))
                              : 35
                            : updateProgress.phase === 'checking'
                            ? 10
                            : 100
                        }%`,
                      }}
                    />
                  )}
                  <span className="relative z-10 inline-flex items-center gap-1.5">
                    {updateProgress?.active ? (
                      <Download className="h-3 w-3 animate-pulse text-cyan-300" />
                    ) : (
                      <Sparkles className="h-3 w-3 text-emerald-300" />
                    )}
                    <span>
                      {updateProgress?.active
                        ? updateProgress.phase === 'downloading' && updateProgress.percent >= 0
                          ? `Updating ${updateProgress.percent}%`
                          : updateProgress.phase === 'relaunching'
                          ? 'Relaunching...'
                          : updateProgress.phase === 'installing'
                          ? 'Installing...'
                          : 'Preparing...'
                        : `Update ${availableUpdate?.tag_name || ''}`}
                    </span>
                  </span>
                </button>
              </div>
            )}

            {vpnStatus?.platform !== 'windows' && (
              <button
                data-drawer-toggle="true"
                type="button"
                onClick={() => {
                  setTabContextMenu(null);
                  setShowToolsMenu(false);
                  setRightDrawer((d) => (d === 'vpn' ? 'none' : 'vpn'));
                }}
                className={`relative flex h-7 shrink-0 items-center gap-1.5 rounded-md border px-2 text-[11px] font-medium transition-colors ${
                  vpnStatus?.state === 'connected'
                    ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25'
                    : vpnStatus?.state === 'connecting'
                    ? 'border-amber-500/60 bg-amber-500/15 text-amber-300 hover:bg-amber-500/25'
                    : rightDrawer === 'vpn'
                    ? 'border-indigo-500 bg-indigo-600/25 text-white'
                    : 'border-slate-700 bg-slate-800/70 text-slate-300 hover:border-indigo-500/50 hover:text-white'
                }`}
                title={
                  vpnStatus?.state === 'connected'
                    ? `VPN Connected: ${vpnStatus.active_profile_name || 'sshuttle'}`
                    : 'SSH VPN (sshuttle)'
                }
                aria-label="SSH VPN"
              >
                {vpnStatus?.state === 'connected' ? (
                  <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
                ) : (
                  <Shield className="h-3.5 w-3.5" />
                )}
                <span>VPN</span>
                {vpnStatus?.state === 'connected' && (
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
                )}
                {vpnStatus?.state === 'connecting' && (
                  <span className="h-1.5 w-1.5 rounded-full bg-amber-400 animate-pulse" />
                )}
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

              {windowInfo.frameless && (
                <div
                  data-window-controls="true"
                  className="nedshell-titlebar-nodrag ml-1 flex items-center gap-0.5 border-l border-slate-800 pl-1.5 shrink-0"
                >
                  <button
                    type="button"
                    onClick={() => void api.minimizeWindow().catch(() => {})}
                    className="flex h-7 w-7 items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-slate-800 hover:text-white"
                    title="Minimize"
                    aria-label="Minimize Window"
                  >
                    <svg className="h-3 w-3" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5">
                      <path d="M2 6h8" strokeLinecap="round" />
                    </svg>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleToggleMaximizeWindow()}
                    className="flex h-7 w-7 items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-slate-800 hover:text-white"
                    title={windowInfo.maximized ? 'Restore' : 'Maximize'}
                    aria-label={windowInfo.maximized ? 'Restore Window' : 'Maximize Window'}
                  >
                    {windowInfo.maximized ? (
                      <svg className="h-3 w-3" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.3">
                        <rect x="2" y="4" width="6" height="6" rx="1" />
                        <path d="M4.5 4V2.8A.8.8 0 0 1 5.3 2h3.9a.8.8 0 0 1 .8.8v3.9a.8.8 0 0 1-.8.8H8" />
                      </svg>
                    ) : (
                      <svg className="h-3 w-3" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.3">
                        <rect x="2.25" y="2.25" width="7.5" height="7.5" rx="1.2" />
                      </svg>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => void api.closeWindow().catch(() => {})}
                    className="flex h-7 w-7 items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-rose-500/85 hover:text-white"
                    title="Close"
                    aria-label="Close Window"
                  >
                    <svg className="h-3 w-3" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5">
                      <path d="M2.5 2.5l7 7M9.5 2.5l-7 7" strokeLinecap="round" />
                    </svg>
                  </button>
                </div>
              )}
          </div>

          {/* Spotlight + Pins Workspace Tools Popover */}
            {showToolsMenu && (() => {
              const allItems = menuSections.flatMap((section) =>
                section.items.map((item) => ({ ...item, category: section.title }))
              );
              const query = toolsSearch.trim().toLowerCase();
              const filteredItems = query
                ? allItems.filter(
                    (item) =>
                      item.label.toLowerCase().includes(query) ||
                      item.subtitle.toLowerCase().includes(query) ||
                      item.category.toLowerCase().includes(query) ||
                      item.id.toLowerCase().includes(query)
                  )
                : allItems;
              const safeIdx =
                filteredItems.length > 0
                  ? Math.min(Math.max(toolsActiveIdx, 0), filteredItems.length - 1)
                  : -1;
              const pinnedQuickItems = pinnedItems
                .map((id) => allItems.find((item) => item.id === id))
                .filter((item): item is (typeof allItems)[number] => Boolean(item));
              const showSplitBar =
                !query ||
                'split pane layout single cols rows grid'.includes(query) ||
                query.includes('split') ||
                query.includes('layout') ||
                query.includes('grid');
              const splitOptions: Array<{ mode: LayoutMode; label: string }> = [
                { mode: 'single', label: 'Single' },
                { mode: 'cols', label: '2 Cols' },
                { mode: 'rows', label: '2 Rows' },
                { mode: 'grid', label: '2×2 Grid' },
              ];

              const shortLabel = (label: string) =>
                label
                  .replace('SSH Port Forwarding & SOCKS5', 'Tunnels')
                  .replace('Bastion & Tunnel Topology Map', 'Topology')
                  .replace('SFTP File Browser & Editor', 'SFTP')
                  .replace('Activity & Connection Audit Log', 'Audit Log')
                  .replace('Find in Terminal Buffer', 'Find')
                  .replace('Host Telemetry Footer', 'Telemetry')
                  .replace('Split Pane Layout', 'Split')
                  .replace('Command Snippets', 'Snippets')
                  .replace('Clipboard History', 'Clipboard')
                  .replace('Session Replay Player (.cast)', 'Replay')
                  .replace('Record Terminal Session', 'Record')
                  .replace('Stop Session Recording', 'Stop Rec')
                  .replace('Broadcast Input', 'Broadcast');

              const renderRow = (item: (typeof allItems)[number], flatIndex: number, showCategory: boolean) => {
                const pinned = isPinned(item.id);
                const selected = flatIndex === safeIdx;
                return (
                  <div
                    key={item.id}
                    onMouseEnter={() => setToolsActiveIdx(flatIndex)}
                    className={`group/tool flex items-center justify-between gap-2.5 rounded-xl px-2.5 py-2 transition-colors ${
                      item.disabled
                        ? 'opacity-45'
                        : selected
                        ? 'bg-indigo-500/20 ring-1 ring-indigo-500/45'
                        : item.active
                        ? 'bg-indigo-500/10 hover:bg-indigo-500/15'
                        : 'hover:bg-slate-800/80'
                    }`}
                  >
                    <button
                      type="button"
                      disabled={item.disabled}
                      onClick={item.onTrigger}
                      title={item.subtitle}
                      className="flex flex-1 items-center gap-3 text-left min-w-0 disabled:cursor-not-allowed"
                    >
                      <span
                        className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border ${
                          item.active
                            ? 'border-indigo-500/40 bg-indigo-500/15'
                            : 'border-slate-800 bg-slate-950/80'
                        }`}
                      >
                        {item.icon}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-medium text-slate-100 truncate">
                            {item.label}
                          </span>
                          {item.badge && (
                            <span className="shrink-0 rounded bg-emerald-500/20 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-300">
                              {item.badge}
                            </span>
                          )}
                          {showCategory && (
                            <span className="shrink-0 rounded bg-slate-800/90 px-1.5 py-0.5 text-[10px] text-slate-400">
                              {item.category.split(' ')[0]}
                            </span>
                          )}
                        </div>
                      </div>
                    </button>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {selected && !item.disabled && (
                        <span className="hidden sm:inline-flex items-center rounded border border-indigo-400/40 bg-indigo-500/20 px-1.5 py-0.5 font-mono text-[10px] text-indigo-200">
                          ↵
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          togglePinnedItem(item.id);
                        }}
                        className={`shrink-0 rounded-lg p-1.5 transition-colors ${
                          pinned
                            ? 'bg-amber-500/15 text-amber-400 hover:bg-amber-500/25'
                            : 'text-slate-500 hover:bg-slate-800 hover:text-amber-300'
                        }`}
                        title={pinned ? 'Unpin from top bar' : 'Pin to top bar'}
                        aria-label={pinned ? `Unpin ${item.label}` : `Pin ${item.label}`}
                      >
                        <Star className={`h-4 w-4 ${pinned ? 'fill-amber-400 text-amber-400' : ''}`} />
                      </button>
                    </div>
                  </div>
                );
              };

              const flatIndexById = new Map<string, number>();
              filteredItems.forEach((it, i) => flatIndexById.set(it.id, i));
              const primarySection = menuSections.find((s) =>
                s.title.toLowerCase().includes('session')
              );
              const secondarySections = menuSections.filter((s) => s !== primarySection);

              return (
                <div
                  ref={toolsMenuRef}
                  className="nedshell-titlebar-nodrag absolute right-2 top-11 z-[70] w-[840px] max-w-[calc(100vw-1.5rem)] max-h-[calc(100vh-3.5rem)] flex flex-col rounded-2xl border border-slate-700/90 bg-slate-900/98 shadow-2xl shadow-black/85 backdrop-blur-md overflow-hidden"
                >
                  {/* Top Bar: Search + 1-Click Split Layout */}
                  <div className="flex flex-wrap items-center gap-3 border-b border-slate-800/90 bg-slate-950/90 px-4 py-2.5">
                    <div className="flex min-w-[220px] flex-1 items-center gap-2">
                      <Search className="h-4 w-4 shrink-0 text-indigo-400" />
                      <input
                        ref={toolsSearchInputRef}
                        type="text"
                        value={toolsSearch}
                        onChange={(e) => {
                          setToolsSearch(e.target.value);
                          setToolsActiveIdx(0);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'ArrowDown') {
                            e.preventDefault();
                            if (filteredItems.length > 0) {
                              setToolsActiveIdx((idx) => (idx + 1) % filteredItems.length);
                            }
                          } else if (e.key === 'ArrowUp') {
                            e.preventDefault();
                            if (filteredItems.length > 0) {
                              setToolsActiveIdx((idx) => (idx - 1 + filteredItems.length) % filteredItems.length);
                            }
                          } else if (e.key === 'Enter') {
                            e.preventDefault();
                            const target = safeIdx >= 0 ? filteredItems[safeIdx] : null;
                            if (target && !target.disabled) {
                              target.onTrigger();
                            }
                          } else if (e.key === 'Escape') {
                            e.preventDefault();
                            if (toolsSearch) {
                              setToolsSearch('');
                              setToolsActiveIdx(0);
                            } else {
                              setShowToolsMenu(false);
                            }
                          }
                        }}
                        placeholder="Search workspace tools, panels, layout..."
                        className="flex-1 bg-transparent text-sm text-white placeholder-slate-500 focus:outline-none"
                      />
                      {toolsSearch && (
                        <button
                          type="button"
                          onClick={() => {
                            setToolsSearch('');
                            setToolsActiveIdx(0);
                            toolsSearchInputRef.current?.focus();
                          }}
                          className="rounded p-0.5 text-slate-400 hover:bg-slate-800 hover:text-white"
                          title="Clear search"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>

                    {showSplitBar && (
                      <div className="flex items-center gap-1.5 border-l border-slate-800/90 pl-3">
                        <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                          Split
                        </span>
                        <div className="flex items-center gap-1">
                          {splitOptions.map((opt) => (
                            <button
                              key={opt.mode}
                              type="button"
                              disabled={!activeTab}
                              onClick={() => {
                                changeLayoutMode(opt.mode);
                                setShowToolsMenu(false);
                              }}
                              className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${
                                layoutMode === opt.mode
                                  ? 'border-indigo-500/70 bg-indigo-500/25 text-indigo-100'
                                  : 'border-slate-800 bg-slate-900/90 text-slate-300 hover:border-slate-700 hover:text-white'
                              }`}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    <kbd className="rounded border border-slate-700/90 bg-slate-900 px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
                      ESC
                    </kbd>
                  </div>

                  {/* Pinned Quick Bar */}
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 bg-slate-950/55 px-4 py-2">
                    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                      <div className="mr-1 flex shrink-0 items-center gap-1.5">
                        <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400" />
                        <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                          Pinned ({pinnedQuickItems.length})
                        </span>
                      </div>
                      {pinnedQuickItems.length > 0 ? (
                        pinnedQuickItems.map((item) => (
                          <div
                            key={item.id}
                            className={`group/chip inline-flex items-center rounded-lg border text-xs transition-colors ${
                              item.active
                                ? 'border-indigo-500/50 bg-indigo-500/15 text-indigo-100'
                                : 'border-slate-700/80 bg-slate-900/90 text-slate-200 hover:border-slate-600 hover:bg-slate-800'
                            } ${item.disabled ? 'opacity-45' : ''}`}
                          >
                            <button
                              type="button"
                              disabled={item.disabled}
                              onClick={item.onTrigger}
                              className="flex items-center gap-1.5 pl-2.5 pr-1 py-1 disabled:cursor-not-allowed"
                            >
                              <span className="scale-90">{item.icon}</span>
                              <span className="font-medium">{shortLabel(item.label)}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => togglePinnedItem(item.id)}
                              className="pr-1.5 pl-0.5 py-1 text-slate-500 hover:text-rose-300"
                              title={`Unpin ${item.label}`}
                            >
                              <X className="h-3 w-3" />
                            </button>
                          </div>
                        ))
                      ) : (
                        <span className="text-xs text-slate-500">
                          Click ★ on any tool below to pin it to the top bar.
                        </span>
                      )}
                    </div>

                    <div className="flex shrink-0 items-center rounded-lg border border-slate-800 bg-slate-900/90 p-0.5">
                      <button
                        type="button"
                        onClick={toggleToolbarLock}
                        className={`flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors ${
                          toolbarLocked
                            ? 'bg-amber-500/20 text-amber-300'
                            : 'text-slate-400 hover:bg-slate-800 hover:text-white'
                        }`}
                        title={toolbarLocked ? 'Unlock top bar drag & reorder' : 'Lock top bar icon order'}
                      >
                        {toolbarLocked ? <Lock className="h-3 w-3" /> : <Unlock className="h-3 w-3" />}
                        <span>{toolbarLocked ? 'Locked' : 'Lock'}</span>
                      </button>
                      <div className="mx-0.5 h-3.5 w-px bg-slate-800" />
                      <button
                        type="button"
                        onClick={resetPinnedItems}
                        className="flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium text-slate-400 transition-colors hover:bg-slate-800 hover:text-white"
                        title="Reset pinned icons and order to default"
                      >
                        <RotateCcw className="h-3 w-3" />
                        <span>Reset</span>
                      </button>
                    </div>
                  </div>

                  {/* Wide Multi-Column Categorized Workspace Hub */}
                  <div className="flex-1 overflow-y-auto p-3.5">
                    {filteredItems.length === 0 ? (
                      <div className="py-10 text-center text-sm text-slate-500">
                        No tools matching "{toolsSearch}"
                      </div>
                    ) : query ? (
                      <div className="grid grid-cols-1 gap-1.5 md:grid-cols-2">
                        {filteredItems.map((item, idx) => renderRow(item, idx, true))}
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 items-start gap-3.5 md:grid-cols-2">
                        {/* Left Column: Session & Network Tools (8 items) */}
                        {primarySection && (
                          <div className="rounded-xl border border-slate-800/80 bg-slate-950/45 p-2.5">
                            <div className="px-2.5 pb-2 pt-0.5 text-[11px] font-bold uppercase tracking-wider text-slate-400">
                              {primarySection.title}
                            </div>
                            <div className="space-y-1">
                              {primarySection.items.map((item) => {
                                const idx = flatIndexById.get(item.id) ?? 0;
                                return renderRow({ ...item, category: primarySection.title }, idx, false);
                              })}
                            </div>
                          </div>
                        )}

                        {/* Right Column: Layout & Multi-Tab (3) + Workspace & Appearance (5) */}
                        <div className="space-y-3.5">
                          {secondarySections.map((section) => (
                            <div
                              key={section.title}
                              className="rounded-xl border border-slate-800/80 bg-slate-950/45 p-2.5"
                            >
                              <div className="px-2.5 pb-2 pt-0.5 text-[11px] font-bold uppercase tracking-wider text-slate-400">
                                {section.title}
                              </div>
                              <div className="space-y-1">
                                {section.items.map((item) => {
                                  const idx = flatIndexById.get(item.id) ?? 0;
                                  return renderRow({ ...item, category: section.title }, idx, false);
                                })}
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Single-Row Footer: Fullscreen + Startup + Hints + UI Zoom */}
                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-800/90 bg-slate-950/90 px-4 py-2.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={toggleFsHideTopBar}
                        title="Hide top tab & toolbar panel while in Fullscreen (hover top edge to reveal)"
                        className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
                          fsHideTopBar
                            ? 'border-cyan-500/50 bg-cyan-500/20 text-cyan-200'
                            : 'border-slate-800 bg-slate-900 text-slate-400 hover:text-white'
                        }`}
                      >
                        <PanelTop className="h-3.5 w-3.5" />
                        <span>FS Top</span>
                      </button>
                      <button
                        type="button"
                        onClick={toggleFsHideSidebar}
                        title="Hide left sidebar & rail while in Fullscreen"
                        className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
                          fsHideSidebar
                            ? 'border-indigo-500/50 bg-indigo-500/20 text-indigo-200'
                            : 'border-slate-800 bg-slate-900 text-slate-400 hover:text-white'
                        }`}
                      >
                        <PanelLeft className="h-3.5 w-3.5" />
                        <span>FS Left</span>
                      </button>
                      <button
                        type="button"
                        onClick={toggleRestoreTabsOnStartup}
                        title="Automatically reopen your last open tabs and split layout when NedShell launches"
                        className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
                          restoreTabsOnStartup
                            ? 'border-emerald-500/50 bg-emerald-500/20 text-emerald-200'
                            : 'border-slate-800 bg-slate-900 text-slate-400 hover:text-white'
                        }`}
                      >
                        Restore Tabs: {restoreTabsOnStartup ? 'On' : 'Off'}
                      </button>
                    </div>

                    <div className="hidden lg:flex items-center gap-2 text-[11px] text-slate-500">
                      <span>↑↓ navigate · ↵ run · ★ pin</span>
                    </div>

                    <div data-tools-ui-zoom="true" className="flex items-center gap-2">
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                        UI Zoom
                      </span>
                      <div className="flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-900 p-0.5">
                        <button
                          type="button"
                          disabled={(terminalSettings.appZoom || 100) <= 75}
                          onClick={() =>
                            setTerminalSettings((prev) => {
                              const next = { ...prev, appZoom: Math.max(75, (prev.appZoom || 100) - 5) };
                              saveTerminalSettings(next);
                              return next;
                            })
                          }
                          className="rounded-md px-2 py-0.5 font-mono text-xs font-bold text-slate-300 hover:bg-slate-800 hover:text-white disabled:opacity-35"
                          title="Zoom Out Application UI"
                        >
                          −
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setTerminalSettings((prev) => {
                              const next = { ...prev, appZoom: 100 };
                              saveTerminalSettings(next);
                              return next;
                            })
                          }
                          className="min-w-[44px] rounded-md px-1.5 py-0.5 text-center font-mono text-xs font-semibold text-slate-100 hover:bg-slate-800 hover:text-cyan-300"
                          title="Reset UI Zoom to 100%"
                        >
                          {terminalSettings.appZoom || 100}%
                        </button>
                        <button
                          type="button"
                          disabled={(terminalSettings.appZoom || 100) >= 175}
                          onClick={() =>
                            setTerminalSettings((prev) => {
                              const next = { ...prev, appZoom: Math.min(175, (prev.appZoom || 100) + 5) };
                              saveTerminalSettings(next);
                              return next;
                            })
                          }
                          className="rounded-md px-2 py-0.5 font-mono text-xs font-bold text-slate-300 hover:bg-slate-800 hover:text-white disabled:opacity-35"
                          title="Zoom In Application UI"
                        >
                          +
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })()}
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

                {contextTab.session.id !== '__host__' &&
                  contextTab.session.id !== '__local__' &&
                  contextTab.session.type !== 'local' &&
                  contextTab.session.protocol !== 'vnc' &&
                  contextTab.session.protocol !== 'rdp' && (
                    <button
                      type="button"
                      onClick={() => {
                        setActiveTabId(contextTab.tabId);
                        clearTabAlert(contextTab.tabId);
                        setRightDrawer('sftp');
                        setTabContextMenu(null);
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-slate-200 hover:bg-slate-800"
                    >
                      <HardDrive className="h-3.5 w-3.5 text-sky-400" />
                      <span>Open SFTP Browser</span>
                    </button>
                  )}

                {broadcastMode &&
                  contextTab.session.protocol !== 'vnc' &&
                  contextTab.session.protocol !== 'rdp' && (
                    <button
                      type="button"
                      onClick={() => {
                        toggleTabBroadcastMute(contextTab.tabId);
                        setTabContextMenu(null);
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-slate-200 hover:bg-slate-800"
                    >
                      <Radio
                        className={`h-3.5 w-3.5 ${
                          mutedBroadcastTabIds.includes(contextTab.tabId)
                            ? 'text-amber-400'
                            : 'text-slate-400'
                        }`}
                      />
                      <span>
                        {mutedBroadcastTabIds.includes(contextTab.tabId)
                          ? 'Unmute Broadcast'
                          : 'Mute Broadcast'}
                      </span>
                    </button>
                  )}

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


      <div className="relative flex flex-1 min-h-0 overflow-hidden">
      {/* Gemini-style slim left rail when Session Manager is collapsed */}
      {!(isFullscreen && fsHideSidebar) && !sidebarOpen && status.authenticated && status.unlocked && (() => {
        const getEnvVisual = (env?: string) => {
          const v = (env || '').toLowerCase();
          if (v === 'prod' || v === 'production') {
            return {
              bar: 'bg-rose-400',
              icon: 'text-rose-300',
              tile: 'border-rose-500/25 bg-rose-500/[0.07] hover:border-rose-400/50 hover:bg-rose-500/15',
              badge: 'border-rose-500/40 bg-rose-500/15 text-rose-300',
            };
          }
          if (v === 'staging' || v === 'stage') {
            return {
              bar: 'bg-amber-400',
              icon: 'text-amber-300',
              tile: 'border-amber-500/25 bg-amber-500/[0.07] hover:border-amber-400/50 hover:bg-amber-500/15',
              badge: 'border-amber-500/40 bg-amber-500/15 text-amber-300',
            };
          }
          if (v === 'dev' || v === 'development') {
            return {
              bar: 'bg-emerald-400',
              icon: 'text-emerald-300',
              tile: 'border-emerald-500/25 bg-emerald-500/[0.07] hover:border-emerald-400/50 hover:bg-emerald-500/15',
              badge: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300',
            };
          }
          return {
            bar: 'bg-slate-500',
            icon: 'text-slate-300',
            tile: 'border-slate-800/90 bg-slate-900/75 hover:border-slate-700 hover:bg-slate-800/90',
            badge: 'border-indigo-500/40 bg-indigo-500/15 text-indigo-300',
          };
        };

        return (
          <aside
            onMouseEnter={() => {
              if (!sidebarPinned) {
                setHoveredRailServer(null);
                updateSidebarOpen(true);
              }
            }}
            onMouseMove={() => {
              if (!sidebarPinned) {
                setHoveredRailServer(null);
                updateSidebarOpen(true);
              }
            }}
            onMouseLeave={() => setHoveredRailServer(null)}
            className="relative flex w-12 shrink-0 flex-col items-center justify-between border-r border-slate-800 bg-slate-900/75 py-2.5 select-none z-20 transition-colors"
          >
            {/* Top: Luminous Brand Tile + Primary Actions */}
            <div className="relative flex flex-col items-center gap-2 w-full px-1.5 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setHoveredRailServer(null);
                  updateSidebarOpen(true);
                }}
                className="group/brand relative flex h-9 w-9 items-center justify-center rounded-xl text-slate-200 hover:bg-slate-800/80 transition-colors"
                title={`Expand Session Manager (${shortcuts.toggleSidebar.label})`}
                aria-label="Expand Session Manager"
              >
                <span className="flex items-center justify-center transition-all duration-150 group-hover/brand:scale-75 group-hover/brand:opacity-0">
                  <BrandLogo size={32} animated />
                </span>
                <PanelLeft className="pointer-events-none absolute h-4 w-4 text-slate-100 opacity-0 scale-75 transition-all duration-150 group-hover/brand:opacity-100 group-hover/brand:scale-100" />
              </button>

              <div className="w-5 border-t border-slate-800/90" />

              <div className="flex flex-col items-center gap-1 w-full">
                <button
                  type="button"
                  onClick={() => setShowPalette(true)}
                  className="group/nav relative flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800/80 hover:text-white transition-all"
                  title={`Quick Connect & Search (${shortcuts.commandPalette.label})`}
                  aria-label="Quick Connect & Search"
                >
                  <span className="absolute -left-1.5 h-4 w-[3px] rounded-r-full bg-indigo-400 opacity-0 transition-opacity group-hover/nav:opacity-100" />
                  <Search className="h-4 w-4" />
                </button>

                <button
                  type="button"
                  onClick={() => setEditingSession(null)}
                  className="group/nav relative flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-b from-indigo-500/25 to-indigo-600/15 text-indigo-300 border border-indigo-400/30 shadow-[0_0_10px_rgba(99,102,241,0.18)] hover:from-indigo-500 hover:to-indigo-600 hover:text-white transition-all"
                  title="New SSH Server"
                  aria-label="New SSH Server"
                >
                  <Plus className="h-4 w-4" />
                </button>

                <button
                  type="button"
                  onClick={() => openHostTerminal(false)}
                  className="group/nav relative flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800/80 hover:text-cyan-300 transition-all"
                  title={`New Localhost Terminal (${shortcuts.newTab.label})`}
                  aria-label="New Localhost Terminal"
                >
                  <span className="absolute -left-1.5 h-4 w-[3px] rounded-r-full bg-cyan-400 opacity-0 transition-opacity group-hover/nav:opacity-100" />
                  <TerminalIcon className="h-4 w-4" />
                </button>
              </div>
            </div>

            {/* Middle: Currently Open Tabs Only */}
            {tabs.length > 0 && (
              <div className="my-2 flex flex-1 min-h-0 w-full flex-col items-center gap-1.5 overflow-y-auto px-1.5 py-2 border-y border-slate-800/80">
                {tabs.map((t, idx) => {
                  const s = t.session;
                  const label = t.customTitle || s.name || s.host;
                  const isFocused = t.tabId === activeTabId && !showHomeOverlay;
                  const inSplit = isSplit && visiblePaneIds.includes(t.tabId);
                  const isRec = !!recordingByTab[t.tabId]?.isRecording;
                  const tabAlert = tabAlerts[t.tabId];
                  const isLocal =
                    s.id === '__host__' || s.id === '__local__' || s.type === 'local';
                  const isHovered = hoveredRailServer?.tabId === t.tabId;
                  return (
                    <button
                      key={t.tabId}
                      type="button"
                      onClick={() => selectTab(t.tabId)}
                      onMouseEnter={(e) => {
                        if (!sidebarPinned) return;
                        const rect = e.currentTarget.getBoundingClientRect();
                        setHoveredRailServer({
                          tabId: t.tabId,
                          label,
                          session: s,
                          tabIndex: idx,
                          top: rect.top + rect.height / 2,
                        });
                      }}
                      onMouseLeave={() => setHoveredRailServer(null)}
                      className={`group/srv relative flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-xl border transition-all duration-150 ${
                        isFocused
                          ? 'border-cyan-400/70 bg-gradient-to-br from-cyan-500/25 to-indigo-500/25 text-white shadow-[0_0_14px_rgba(34,211,238,0.28)]'
                          : inSplit
                          ? 'border-indigo-400/50 bg-indigo-500/15 text-indigo-100'
                          : 'border-slate-700/80 bg-slate-800/70 text-slate-200 hover:border-cyan-400/50 hover:bg-slate-800'
                      } ${isHovered ? 'scale-105' : ''}`}
                      aria-label={`Switch to ${label}`}
                    >
                      <span
                        className={`absolute -left-[7px] rounded-r-full transition-all duration-150 ${
                          isFocused
                            ? 'h-4 w-[3px] bg-cyan-400 shadow-[0_0_6px_rgba(34,211,238,0.9)]'
                            : 'h-2.5 w-[3px] bg-emerald-400/80 group-hover/srv:h-4'
                        }`}
                      />

                      {isLocal ? (
                        <TerminalIcon
                          className={`h-4 w-4 transition-colors ${
                            isFocused ? 'text-cyan-300' : 'text-emerald-300 group-hover/srv:text-white'
                          }`}
                        />
                      ) : s.protocol === 'vnc' || s.protocol === 'rdp' ? (
                        <Monitor
                          className={`h-4 w-4 transition-colors ${
                            isFocused ? 'text-cyan-300' : 'text-sky-300 group-hover/srv:text-white'
                          }`}
                        />
                      ) : (
                        <Server
                          className={`h-4 w-4 transition-colors ${
                            isFocused ? 'text-cyan-300' : 'text-indigo-300 group-hover/srv:text-white'
                          }`}
                        />
                      )}

                      {s.favorite && (
                        <Star className="absolute -top-1 -right-1 h-2.5 w-2.5 fill-amber-400 text-amber-400 drop-shadow" />
                      )}
                      <span
                        className={`absolute -bottom-0.5 -right-0.5 h-2 w-2 rounded-full ring-2 ring-slate-900 ${
                          isRec
                            ? 'bg-rose-500 animate-pulse'
                            : tabAlert
                            ? 'bg-amber-400 animate-pulse'
                            : 'bg-emerald-400'
                        }`}
                      />
                    </button>
                  );
                })}
              </div>
            )}

            {/* Bottom: Vault, Cloud Backup/Sync & Lock Vault */}
            <div className="flex flex-col items-center gap-1 w-full px-1.5 shrink-0">
              <button
                type="button"
                onClick={() => { setVaultModalTab('credentials'); setShowVaultModal(true); }}
                className="group/nav relative flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800/80 hover:text-indigo-300 transition-all"
                title="SSH Keys & Vault"
                aria-label="SSH Keys & Vault"
              >
                <span className="absolute -left-1.5 h-4 w-[3px] rounded-r-full bg-indigo-400 opacity-0 transition-opacity group-hover/nav:opacity-100" />
                <KeyRound className="h-4 w-4" />
              </button>

              <button
                type="button"
                onClick={() => setShowStorageModal(true)}
                className="group/nav relative flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800/80 hover:text-sky-300 transition-all"
                title="Cloud Backup & Sync Settings"
                aria-label="Cloud Backup & Sync"
              >
                <span className="absolute -left-1.5 h-4 w-[3px] rounded-r-full bg-sky-400 opacity-0 transition-opacity group-hover/nav:opacity-100" />
                <CloudCog className="h-4 w-4" />
              </button>

              <button
                type="button"
                onClick={() => void handleLock()}
                className="group/nav relative flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-rose-500/15 hover:text-rose-300 transition-all"
                title="Lock Vault Now"
                aria-label="Lock Vault Now"
              >
                <span className="absolute -left-1.5 h-4 w-[3px] rounded-r-full bg-rose-400 opacity-0 transition-opacity group-hover/nav:opacity-100" />
                <Lock className="h-4 w-4" />
              </button>
            </div>

            {/* Instant Floating Open-Tab Preview Card on Hover (when pinned & collapsed) */}
            {sidebarPinned && hoveredRailServer && (
              <div
                style={{ top: hoveredRailServer.top }}
                className="pointer-events-none fixed left-[54px] z-50 -translate-y-1/2 min-w-[205px] max-w-[280px] rounded-xl border border-slate-700/90 bg-slate-900/98 px-3.5 py-2.5 shadow-[0_14px_34px_rgba(0,0,0,0.85)] backdrop-blur-md"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="truncate text-xs font-semibold text-white">
                      {hoveredRailServer.label}
                    </span>
                    {hoveredRailServer.session.favorite && (
                      <Star className="h-3 w-3 shrink-0 fill-amber-400 text-amber-400" />
                    )}
                  </div>
                  {hoveredRailServer.session.environment && (
                    <span
                      className={`shrink-0 rounded border px-1.5 py-0.2 text-[9px] font-semibold uppercase tracking-wider ${
                        getEnvVisual(hoveredRailServer.session.environment).badge
                      }`}
                    >
                      {hoveredRailServer.session.environment}
                    </span>
                  )}
                </div>
                <div className="mt-1 truncate font-mono text-[11px] text-slate-400">
                  {hoveredRailServer.session.id === '__host__' ||
                  hoveredRailServer.session.id === '__local__' ||
                  hoveredRailServer.session.type === 'local'
                    ? 'Local shell session'
                    : `${hoveredRailServer.session.username ? hoveredRailServer.session.username + '@' : ''}${hoveredRailServer.session.host}${
                        hoveredRailServer.session.port && hoveredRailServer.session.port !== 22
                          ? ':' + hoveredRailServer.session.port
                          : ''
                      }`}
                </div>
                <div className="mt-2 flex items-center justify-between gap-2 border-t border-slate-800/90 pt-1.5 text-[10px]">
                  <div className="flex items-center gap-1.5">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.9)]" />
                    <span className="text-emerald-300 font-medium">
                      {hoveredRailServer.tabId === activeTabId && !showHomeOverlay
                        ? 'Focused tab'
                        : 'Open tab · Click to focus'}
                    </span>
                  </div>
                  <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[9px] text-slate-300">
                    Tab #{hoveredRailServer.tabIndex + 1}
                  </span>
                </div>
              </div>
            )}
          </aside>
        );
      })()}

      {/* Left-edge hover trigger when Left Sidebar is hidden in Fullscreen */}
      {isFullscreen && fsHideSidebar && !fsSidebarHovered && status.authenticated && status.unlocked && (
        <div
          onMouseEnter={handleFsSidebarEnter}
          onMouseMove={handleFsSidebarEnter}
          className="absolute left-0 inset-y-0 z-40 w-3 group"
          title="Hover left edge to reveal Session Manager"
        >
          <div className="h-full w-[2px] bg-transparent transition-colors group-hover:bg-cyan-400/70" />
        </div>
      )}

      {/* Session Manager Sidebar */}
      {((!(isFullscreen && fsHideSidebar) && sidebarOpen) ||
        (isFullscreen && fsHideSidebar && (fsSidebarHovered || Boolean(openFolderMenu) || Boolean(openSessionMenuId)) && status.authenticated && status.unlocked)) && (
        <div
          onMouseEnter={isFullscreen && fsHideSidebar ? handleFsSidebarEnter : undefined}
          onMouseLeave={isFullscreen && fsHideSidebar ? handleFsSidebarLeave : undefined}
          className={
            isFullscreen && fsHideSidebar
              ? 'absolute inset-y-0 left-0 z-50 flex bg-slate-900 shadow-2xl shadow-black'
              : 'contents'
          }
        >
        <aside
          style={{ width: `${sidebarWidth}px` }}
          onMouseLeave={() => {
            if (
              !sidebarPinned &&
              !isResizingSidebar &&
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
            isFullscreen && fsHideSidebar
              ? 'relative flex h-full shrink-0 flex-col border-r border-slate-700 bg-slate-900 shadow-2xl shadow-black'
              : sidebarPinned
              ? 'relative flex shrink-0 flex-col border-r border-slate-800 bg-slate-900'
              : 'absolute inset-y-0 left-0 z-40 flex flex-col border-r border-slate-700 bg-slate-900 shadow-2xl shadow-black'
          }
        >
          <div className="border-b border-slate-800 bg-slate-900 px-4 pt-3.5 pb-2.5">
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setShowAboutModal(true)}
                className="group relative -mx-1 -my-0.5 flex flex-1 min-w-0 cursor-pointer items-center gap-2.5 rounded-2xl border border-slate-700/35 bg-slate-800/25 px-3 py-2 text-left transition-all duration-200 hover:-translate-y-0.5 hover:border-purple-400/45 hover:bg-slate-800/70 hover:shadow-lg hover:shadow-purple-950/40 active:translate-y-0 active:scale-[0.98] focus:outline-none focus-visible:ring-2 focus-visible:ring-purple-400/60"
                title="About NedShell"
                aria-label="About NedShell"
              >
                <span
                  aria-hidden="true"
                  className="nedshell-brand-sheen pointer-events-none absolute inset-0 overflow-hidden rounded-2xl"
                />
                <div className="relative z-10 my-auto flex shrink-0 items-center justify-center leading-none">
                  <div className="nedshell-3d-pop relative z-0 flex items-center justify-center leading-none">
                    <BrandLogo size={58} animated />
                    <span
                      aria-hidden="true"
                      className="nedshell-pulse-sweep z-20 rounded-[15px]"
                    />
                  </div>
                  {updateBadgeCount > 0 && (
                    <span
                      title="Update available — click to open About & update"
                      className="absolute -top-1 -right-1 z-30 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-rose-500 px-1 font-mono text-[10px] font-bold text-white shadow-lg ring-2 ring-slate-900"
                    >
                      1
                    </span>
                  )}
                </div>
                <div className="relative z-10 min-w-0 pr-0.5">
                  {sidebarWidth >= 276 && (
                    <div className="flex min-w-0 items-baseline gap-0.5 truncate leading-none transition-all duration-200 group-hover:brightness-110">
                      <span
                        className={`${
                          sidebarWidth < 304 ? 'text-xl' : 'text-2xl'
                        } font-extrabold tracking-tight text-white`}
                      >
                        Ned
                      </span>
                      <span
                        className={`bg-gradient-to-r from-cyan-400 via-sky-400 to-indigo-400 bg-clip-text ${
                          sidebarWidth < 304 ? 'text-xl' : 'text-2xl'
                        } font-extrabold tracking-tight text-transparent`}
                      >
                        Shell
                      </span>
                    </div>
                  )}
                </div>
              </button>

              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={toggleSidebarPin}
                  className={`nedshell-glass-btn rounded-md border border-transparent p-1.5 hover:border-purple-400/35 ${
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
                  className="nedshell-glass-btn rounded-md border border-transparent p-1.5 text-slate-400 hover:border-purple-400/35 hover:bg-slate-800 hover:text-white"
                  title={`Hide Session Manager (${shortcuts.toggleSidebar.label})`}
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

            <div
              className={`mt-3 grid gap-1.5 ${
                status.sync_enabled ? 'grid-cols-3' : 'grid-cols-2'
              }`}
            >
              {status.sync_enabled && (
                <>
                  <button
                    type="button"
                    onClick={handlePull}
                    className="nedshell-glass-btn flex items-center justify-center gap-1.5 rounded-lg border border-slate-800/90 bg-slate-950/85 px-2 py-1.5 text-[11px] font-medium text-slate-300 hover:border-sky-400/50 hover:bg-slate-800/90 hover:text-white"
                    title="Pull from Remote Storage"
                  >
                    <CloudDownload className="h-3.5 w-3.5 shrink-0 text-sky-400" />
                    <span>Pull</span>
                  </button>
                  <button
                    type="button"
                    onClick={handlePush}
                    className="nedshell-glass-btn flex items-center justify-center gap-1.5 rounded-lg border border-slate-800/90 bg-slate-950/85 px-2 py-1.5 text-[11px] font-medium text-slate-300 hover:border-sky-400/50 hover:bg-slate-800/90 hover:text-white"
                    title="Push to Remote Storage"
                  >
                    <CloudUpload className="h-3.5 w-3.5 shrink-0 text-sky-400" />
                    <span>Push</span>
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => setShowStorageModal(true)}
                className="nedshell-glass-btn flex items-center justify-center gap-1.5 rounded-lg border border-slate-800/90 bg-slate-950/85 px-2 py-1.5 text-[11px] font-medium text-slate-300 hover:border-emerald-400/50 hover:bg-slate-800/90 hover:text-white"
                title="Configure Vault & Sessions Storage (Git / S3 / WebDAV)"
              >
                <CloudCog className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                <span>Sync</span>
              </button>
              <button
                type="button"
                onClick={() => setShowKnownHosts(true)}
                className="nedshell-glass-btn flex items-center justify-center gap-1.5 rounded-lg border border-slate-800/90 bg-slate-950/85 px-2 py-1.5 text-[11px] font-medium text-slate-300 hover:border-cyan-400/50 hover:bg-slate-800/90 hover:text-white"
                title="Trusted SSH Hosts (known_hosts)"
              >
                <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-cyan-400" />
                <span>Hosts</span>
              </button>
              <button
                type="button"
                onClick={() => setShowVaultModal(true)}
                className="nedshell-glass-btn flex items-center justify-center gap-1.5 rounded-lg border border-slate-800/90 bg-slate-950/85 px-2 py-1.5 text-[11px] font-medium text-slate-300 hover:border-indigo-400/50 hover:bg-slate-800/90 hover:text-white"
                title="Manage Vault Keys & Passwords"
              >
                <KeyRound className="h-3.5 w-3.5 shrink-0 text-indigo-400" />
                <span>Vault</span>
              </button>
              <button
                type="button"
                onClick={handleLock}
                className="nedshell-glass-btn flex items-center justify-center gap-1.5 rounded-lg border border-slate-800/90 bg-slate-950/85 px-2 py-1.5 text-[11px] font-medium text-slate-300 hover:border-amber-400/50 hover:bg-slate-800/90 hover:text-white"
                title="Lock Vault"
              >
                <Lock className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                <span>Lock</span>
              </button>
              {status.auth_enabled && (
                <button
                  type="button"
                  onClick={handleLogout}
                  className={`nedshell-glass-btn flex items-center justify-center gap-1.5 rounded-lg border border-slate-800/90 bg-slate-950/85 px-2 py-1.5 text-[11px] font-medium text-slate-300 hover:border-rose-400/50 hover:bg-slate-800/90 hover:text-white ${
                    status.sync_enabled ? 'col-span-3' : 'col-span-2'
                  }`}
                  title="Sign Out"
                >
                  <LogOut className="h-3.5 w-3.5 shrink-0 text-rose-400" />
                  <span>Exit</span>
                </button>
              )}
            </div>
          </div>

          <div className="p-3 space-y-2 border-b border-slate-800/80">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-500" />
              <input
                placeholder="Filter servers..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full rounded-lg border border-slate-800 bg-slate-950 pl-8 pr-7 py-1.5 text-xs text-white focus:border-indigo-500 focus:outline-none"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  title="Clear filter"
                  aria-label="Clear filter"
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-slate-400 hover:bg-slate-800 hover:text-white transition-colors"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
            <div className="space-y-1.5">
              <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setEditingSession(null)}
                    className="nedshell-glass-btn flex flex-1 min-w-0 items-center justify-center gap-1 rounded-lg border border-indigo-400/35 bg-indigo-600 px-2 py-1.5 text-xs font-medium text-white shadow-sm hover:border-indigo-300/60 hover:bg-indigo-500"
                    title="New Server"
                  >
                    <Plus className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">New Server</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => openHostTerminal(false)}
                    className="nedshell-glass-btn flex shrink-0 items-center justify-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-2 py-1.5 text-xs font-medium text-emerald-300 hover:border-emerald-400/60 hover:bg-emerald-500/20 hover:text-emerald-100"
                    title="Open Localhost Terminal (Ctrl+T)"
                  >
                    <TerminalIcon className="h-3.5 w-3.5 shrink-0" />
                    <span>Localhost</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowHomeOverlay((v) => (tabs.length === 0 ? true : !v))}
                    className={`nedshell-glass-btn flex shrink-0 items-center justify-center gap-1 rounded-lg border px-2 py-1.5 text-xs font-medium ${
                      tabs.length === 0 || showHomeOverlay
                        ? 'border-cyan-500/50 bg-cyan-500/20 text-cyan-200'
                        : 'border-slate-700/90 bg-slate-800/80 text-slate-300 hover:border-cyan-500/40 hover:text-white'
                    }`}
                    title="Home Dashboard"
                  >
                    <Home className="h-3.5 w-3.5 shrink-0" />
                  </button>
                </div>
              <div className="grid grid-cols-3 gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setCreatingFolder((v) => !v);
                    setNewFolderName('');
                  }}
                  className={`nedshell-glass-btn flex items-center justify-center gap-1 rounded-lg border px-2 py-1.5 text-[11px] font-medium ${
                    creatingFolder
                      ? 'border-cyan-500 bg-cyan-500/20 text-cyan-200'
                      : 'border-slate-700/90 bg-slate-800/80 text-slate-200 hover:bg-slate-700 hover:text-white'
                  }`}
                  title="New Folder"
                >
                  <FolderPlus className="h-3.5 w-3.5 shrink-0 text-cyan-400" />
                  <span>Folder</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowImportModal(true)}
                  className="nedshell-glass-btn flex items-center justify-center gap-1 rounded-lg border border-slate-700/90 bg-slate-800/80 px-2 py-1.5 text-[11px] font-medium text-slate-200 hover:border-purple-400/40 hover:bg-slate-700/90 hover:text-white"
                  title="Import OpenSSH ~/.ssh/config"
                >
                  <FileUp className="h-3.5 w-3.5 shrink-0 text-indigo-400" />
                  <span>Import</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowExportModal(true)}
                  className="nedshell-glass-btn flex items-center justify-center gap-1 rounded-lg border border-slate-700/90 bg-slate-800/80 px-2 py-1.5 text-[11px] font-medium text-slate-200 hover:border-purple-400/40 hover:bg-slate-700/90 hover:text-white"
                  title="Export Sessions (Excel, SSH Config, Ansible, CSV, JSON, Markdown)"
                >
                  <Download className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                  <span>Export</span>
                </button>
              </div>
            </div>
            {creatingFolder && (
              <div className="flex items-center gap-1 pt-0.5">
                <input
                  autoFocus
                  value={newFolderName}
                  onChange={(e) => setNewFolderName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void handleCreateFolder();
                    } else if (e.key === 'Escape') {
                      setCreatingFolder(false);
                      setNewFolderName('');
                    }
                  }}
                  placeholder="Folder name (e.g. Prod/K8s)..."
                  className="min-w-0 flex-1 rounded-md border border-cyan-500/60 bg-slate-950 px-2.5 py-1 text-xs text-white placeholder-slate-500 focus:border-cyan-400 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => void handleCreateFolder()}
                  className="shrink-0 rounded-md bg-cyan-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-cyan-500"
                >
                  Add
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCreatingFolder(false);
                    setNewFolderName('');
                  }}
                  className="shrink-0 rounded-md border border-slate-700 bg-slate-800 px-1.5 py-1 text-[11px] text-slate-300 hover:text-white"
                  title="Cancel"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
          </div>

          <div className="flex-1 overflow-y-auto p-2 space-y-2">
            {(() => {
              const showCheckboxes = multiSelectMode || validSelectedSessions.length > 0;
              const renderSessionRow = (sess: Session, menuKey: string, showFolderHint = false) => {
                const customTags = parseSessionTags(sess.tags);
                const isChecked = selectedSessionIds.includes(sess.id);
                const isMenuOpen = openSessionMenuId === menuKey;
                const isDragging = draggedSessionId === sess.id;
                const dropPos =
                  sessionDropTarget?.kind === 'session' && sessionDropTarget.sessionId === sess.id
                    ? sessionDropTarget.position
                    : null;
                return (
                  <div
                    key={menuKey}
                    draggable
                    onDragStart={(e) => {
                      draggingSessionRef.current = true;
                      draggedSessionIdRef.current = sess.id;
                      e.dataTransfer.effectAllowed = 'move';
                      e.dataTransfer.setData('text/plain', sess.id);
                      e.dataTransfer.setData('application/x-nedshell-session', sess.id);
                      // Defer React state updates until next frame so WebKitGTK/WKWebView never freezes mid-drag
                      window.requestAnimationFrame(() => {
                        setOpenSessionMenuId(null);
                        setDraggedSessionId(sess.id);
                      });
                    }}
                    onDragOver={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      const srcId = draggedSessionId;
                      if (!srcId || srcId === sess.id) return;
                      e.dataTransfer.dropEffect = 'move';
                      const rect = e.currentTarget.getBoundingClientRect();
                      const position: 'before' | 'after' =
                        e.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
                      setSessionDropTarget((prev) =>
                        prev?.kind === 'session' &&
                        prev.sessionId === sess.id &&
                        prev.position === position
                          ? prev
                          : { kind: 'session', sessionId: sess.id, position }
                      );
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      const srcId = draggedSessionId || e.dataTransfer.getData('text/plain');
                      const snap = sessionDropTarget;
                      draggedSessionIdRef.current = null;
                      setDraggedSessionId(null);
                      setSessionDropTarget(null);
                      if (srcId && srcId !== sess.id) {
                        const pos =
                          snap?.kind === 'session' && snap.sessionId === sess.id
                            ? snap.position
                            : 'after';
                        void moveSessionRelativeTo(srcId, sess.id, pos, !showFolderHint);
                      }
                    }}
                    onDragEnd={() => {
                      setDraggedSessionId(null);
                      setSessionDropTarget(null);
                      setWorkspaceDropSide(null);
                      window.setTimeout(() => {
                        draggingSessionRef.current = false;
                      }, 50);
                    }}
                    className={`nedshell-glass-row group relative flex items-center justify-between gap-1.5 rounded-lg px-2 py-2 cursor-pointer transition-colors ${
                      isDragging ? 'opacity-45' : ''
                    } ${
                      dropPos === 'before'
                        ? 'before:pointer-events-none before:absolute before:inset-x-1.5 before:-top-0.5 before:h-0.5 before:rounded-full before:bg-indigo-400'
                        : dropPos === 'after'
                        ? 'after:pointer-events-none after:absolute after:inset-x-1.5 after:-bottom-0.5 after:h-0.5 after:rounded-full after:bg-indigo-400'
                        : ''
                    } ${
                      isChecked
                        ? 'bg-indigo-500/15 ring-1 ring-indigo-500/40'
                        : isMenuOpen
                        ? 'bg-slate-800/80'
                        : 'hover:bg-slate-800/80'
                    }`}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setOpenFolderMenu(null);
                      setSessionMenuUpward(e.clientY > window.innerHeight - 210);
                      setSessionMenuPos({ x: e.clientX, y: e.clientY });
                      setOpenSessionMenuId(menuKey);
                    }}
                    onClick={() => {
                      if (draggingSessionRef.current) return;
                      if (showCheckboxes) {
                        toggleSessionSelection(sess.id);
                      } else {
                        openSessionTab(sess);
                      }
                    }}
                  >
                    <div className="flex items-center gap-1.5 min-w-0 flex-1">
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
                        {sess.protocol === 'vnc' ? (
                          <Monitor className="h-4 w-4 text-cyan-400" />
                        ) : sess.protocol === 'rdp' ? (
                          <Monitor className="h-4 w-4 text-sky-400" />
                        ) : (
                          <Server className="h-4 w-4 text-indigo-400" />
                        )}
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
                          {sess.protocol === 'vnc' ? (
                            <span className="mr-1 rounded bg-cyan-500/15 px-1 text-[9px] font-semibold text-cyan-300">
                              VNC
                            </span>
                          ) : sess.protocol === 'rdp' ? (
                            <span className="mr-1 rounded bg-sky-500/15 px-1 text-[9px] font-semibold text-sky-300">
                              RDP
                            </span>
                          ) : null}
                          {sess.username ? `${sess.username}@${sess.host}` : sess.host}
                          {showFolderHint && sess.folder_id ? ` • ${sess.folder_id}` : ''}
                          {sess.jump_host_ids && sess.jump_host_ids.length > 1
                            ? ` (${sess.jump_host_ids.length} hops)`
                            : ''}{sess.agent_forward ? ' • -A' : ''}
                        </div>
                      </div>
                    </div>

                    <div
                      data-session-menu="true"
                      className="relative shrink-0"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {isMenuOpen && (() => {
                        const menuW = 176;
                        const anchorX = sessionMenuPos?.x ?? 48;
                        const anchorY = sessionMenuPos?.y ?? 120;
                        const left = Math.max(8, Math.min(anchorX, window.innerWidth - menuW - 8));
                        const posStyle = sessionMenuUpward
                          ? {
                              position: 'fixed' as const,
                              left: `${left}px`,
                              bottom: `${Math.max(8, window.innerHeight - anchorY)}px`,
                              width: `${menuW}px`,
                              backgroundColor: 'var(--color-slate-900, #0f172a)',
                              transform: 'translateZ(0)',
                              isolation: 'isolate' as const,
                            }
                          : {
                              position: 'fixed' as const,
                              left: `${left}px`,
                              top: `${Math.max(8, Math.min(anchorY, window.innerHeight - 60))}px`,
                              width: `${menuW}px`,
                              backgroundColor: 'var(--color-slate-900, #0f172a)',
                              transform: 'translateZ(0)',
                              isolation: 'isolate' as const,
                            };
                        return createPortal(
                          <div
                            data-session-menu="true"
                            style={posStyle}
                            onClick={(e) => e.stopPropagation()}
                            onContextMenu={(e) => e.stopPropagation()}
                            onMouseEnter={isFullscreen && fsHideSidebar ? handleFsSidebarEnter : undefined}
                            className="z-[9999] w-44 rounded-lg border border-slate-700 bg-slate-900 p-1 text-xs shadow-2xl shadow-black"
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
                            <span>Copy</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setOpenSessionMenuId(null);
                              const targets = validSelectedSessions.length > 1 && (isChecked || validSelectedSessions.some((s) => s.id === sess.id)) ? validSelectedSessions : [sess];
                              setMoveTargetFolder(targets[0]?.folder_id && targets[0].folder_id !== 'General' && targets[0].folder_id !== '~/.ssh/config' ? targets[0].folder_id : '');
                              setMoveNewFolder('');
                              setMovingSessions(targets);
                            }}
                            className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-slate-200 hover:bg-slate-800"
                          >
                            <Folder className="h-3.5 w-3.5 text-emerald-400" />
                            <span>Move to Folder...</span>
                          </button>
                          {sess.source !== 'ssh_config' && (
                            <>
                              <div className="my-1 border-t border-slate-800" />
                              <button
                                type="button"
                                onClick={async () => {
                                  setOpenSessionMenuId(null);
                                  const deletableSelected =
                                    validSelectedSessions.length > 1 &&
                                    (isChecked || validSelectedSessions.some((s) => s.id === sess.id))
                                      ? validSelectedSessions.filter((s) => s.source !== 'ssh_config')
                                      : [sess];
                                  await Promise.all(
                                    deletableSelected.map((s) => api.deleteSession(s.id))
                                  );
                                  setSelectedSessionIds([]);
                                  setMultiSelectMode(false);
                                  await refreshAll();
                                  notify(
                                    deletableSelected.length > 1
                                      ? `Deleted ${deletableSelected.length} servers`
                                      : `Deleted "${sess.name}"`
                                  );
                                }}
                                className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-rose-300 hover:bg-rose-500/15"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                                <span>
                                  {validSelectedSessions.length > 1 &&
                                  (isChecked || validSelectedSessions.some((s) => s.id === sess.id))
                                    ? `Delete Selected (${
                                        validSelectedSessions.filter((s) => s.source !== 'ssh_config').length
                                      })`
                                    : 'Delete'}
                                </span>
                              </button>
                            </>
                          )}
                        </div>,
                          document.body
                        );
                      })()}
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
                      <div
                        onDragOver={(e) => {
                          if (!draggedSessionId) return;
                          e.preventDefault();
                          e.dataTransfer.dropEffect = 'move';
                          setSessionDropTarget((prev) =>
                            prev?.kind === 'favorites' ? prev : { kind: 'favorites' }
                          );
                        }}
                        onDragLeave={() => {
                          setSessionDropTarget((prev) =>
                            prev?.kind === 'favorites' ? null : prev
                          );
                        }}
                        onDrop={(e) => {
                          e.preventDefault();
                          const srcId = draggedSessionId || e.dataTransfer.getData('text/plain');
                          setDraggedSessionId(null);
                          setSessionDropTarget(null);
                          if (srcId) {
                            const targetSess = sessions.find((s) => s.id === srcId);
                            if (targetSess && !targetSess.favorite) {
                              void handleToggleFavorite(targetSess);
                            }
                          }
                        }}
                        className={`group/folder flex items-center justify-between rounded-md px-1.5 py-1 transition-colors ${
                          sessionDropTarget?.kind === 'favorites'
                            ? 'bg-amber-500/20 ring-1 ring-amber-400'
                            : 'hover:bg-slate-800/60'
                        }`}
                      >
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

                  {ungroupedSessions.length > 0 && (
                    <div className="space-y-0.5 pb-1">
                      {ungroupedSessions.map((sess) =>
                        renderSessionRow(sess, `root:${sess.id}`, false)
                      )}
                    </div>
                  )}
                  {Object.entries(groupedSessions).map(([folder, items]) => {
                    const isCollapsed = !isSearching && !collapsedFolders[folder];
                    const selectedInFolder = items.filter((s) =>
                      selectedSessionIds.includes(s.id)
                    ).length;
                    const allFolderSelected = items.length > 0 && selectedInFolder === items.length;
                    const someFolderSelected = selectedInFolder > 0 && !allFolderSelected;

                    const isFolderSessionDropTarget =
                      sessionDropTarget?.kind === 'folder' && sessionDropTarget.folder === folder;
                    const isFolderDragging = draggedFolder === folder;
                    const folderDropPos =
                      folderDropTarget?.folder === folder ? folderDropTarget.position : null;
                    const folderStyle = resolveFolderPalette(folder, folderColors);
                    const isFolderMenuOpen = openFolderMenu === folder;
                    return (
                      <div key={folder} className="space-y-1">
                        <div
                          draggable={renamingFolder !== folder}
                          onDragStart={(e) => {
                            if (renamingFolder === folder) {
                              e.preventDefault();
                              return;
                            }
                            draggingFolderRef.current = true;
                            setOpenFolderMenu(null);
                            setOpenSessionMenuId(null);
                            setDraggedSessionId(null);
                            setSessionDropTarget(null);
                            setDraggedFolder(folder);
                            e.dataTransfer.effectAllowed = 'move';
                            e.dataTransfer.setData('application/x-nedshell-folder', folder);
                          }}
                          onDragOver={(e) => {
                            if (draggedFolder && draggedFolder !== folder) {
                              e.preventDefault();
                              e.stopPropagation();
                              e.dataTransfer.dropEffect = 'move';
                              const rect = e.currentTarget.getBoundingClientRect();
                              const position: 'before' | 'after' =
                                e.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
                              setFolderDropTarget((prev) =>
                                prev?.folder === folder && prev.position === position
                                  ? prev
                                  : { folder, position }
                              );
                              return;
                            }
                            if (!draggedSessionId) return;
                            e.preventDefault();
                            e.dataTransfer.dropEffect = 'move';
                            setSessionDropTarget((prev) =>
                              prev?.kind === 'folder' && prev.folder === folder
                                ? prev
                                : { kind: 'folder', folder }
                            );
                          }}
                          onDragLeave={() => {
                            setFolderDropTarget((prev) =>
                              prev?.folder === folder ? null : prev
                            );
                            setSessionDropTarget((prev) =>
                              prev?.kind === 'folder' && prev.folder === folder ? null : prev
                            );
                          }}
                          onDrop={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            const srcFolder =
                              draggedFolder || e.dataTransfer.getData('application/x-nedshell-folder');
                            const snapFolder = folderDropTarget;
                            setDraggedFolder(null);
                            setFolderDropTarget(null);
                            if (srcFolder) {
                              setDraggedSessionId(null);
                              setSessionDropTarget(null);
                              if (srcFolder !== folder) {
                                const pos =
                                  snapFolder?.folder === folder ? snapFolder.position : 'after';
                                void moveFolderRelativeTo(srcFolder, folder, pos);
                              }
                              return;
                            }
                            const srcId = draggedSessionId || e.dataTransfer.getData('text/plain');
                            setDraggedSessionId(null);
                            setSessionDropTarget(null);
                            if (srcId) {
                              void moveSessionToFolder(srcId, folder);
                            }
                          }}
                          onDragEnd={() => {
                            setDraggedFolder(null);
                            setFolderDropTarget(null);
                            window.setTimeout(() => {
                              draggingFolderRef.current = false;
                            }, 50);
                          }}
                          onContextMenu={(e) => {
                            if (renamingFolder === folder) return;
                            e.preventDefault();
                            e.stopPropagation();
                            setOpenSessionMenuId(null);
                            setFolderMenuUpward(e.clientY > window.innerHeight - 175);
                            setOpenFolderMenu(folder);
                          }}
                          className={`nedshell-glass-row group/folder relative flex items-center justify-between rounded-lg border px-2 py-1.5 transition-colors ${
                            isFolderDragging ? 'opacity-45' : ''
                          } ${
                            folderDropPos === 'before'
                              ? 'before:pointer-events-none before:absolute before:inset-x-1.5 before:-top-1 before:h-0.5 before:rounded-full before:bg-cyan-400'
                              : folderDropPos === 'after'
                              ? 'after:pointer-events-none after:absolute after:inset-x-1.5 after:-bottom-1 after:h-0.5 after:rounded-full after:bg-cyan-400'
                              : ''
                          } ${
                            isFolderSessionDropTarget
                              ? 'border-indigo-400 bg-indigo-500/20 ring-1 ring-indigo-400'
                              : folderDropPos
                              ? 'border-cyan-400/70 bg-cyan-500/15'
                              : folderStyle.headerBg
                          }`}
                        >
                          {renamingFolder === folder ? (
                            <div
                              className="flex flex-1 items-center gap-1.5 min-w-0"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border ${folderStyle.iconWrap}`}>
                                <FolderOpen className={`h-3.5 w-3.5 ${folderStyle.iconOpen}`} />
                              </span>
                              <input
                                autoFocus
                                value={renameFolderDraft}
                                onChange={(e) => setRenameFolderDraft(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    void handleCommitRenameFolder(folder);
                                  } else if (e.key === 'Escape') {
                                    setRenamingFolder(null);
                                  }
                                }}
                                onBlur={() => void handleCommitRenameFolder(folder)}
                                className="min-w-0 flex-1 rounded border border-indigo-500 bg-slate-950 px-1.5 py-0.5 text-[11px] font-semibold text-white focus:outline-none"
                              />
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                if (draggingFolderRef.current) return;
                                toggleFolder(folder);
                              }}
                              className="flex flex-1 items-center gap-1.5 min-w-0 py-0.5 text-left text-[11px] font-bold uppercase tracking-wider text-slate-200 hover:text-white"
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
                                <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                              ) : (
                                <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                              )}
                              <span
                                className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border ${folderStyle.iconWrap}`}
                              >
                                {isCollapsed ? (
                                  <Folder className={`h-3.5 w-3.5 ${folderStyle.iconClosed}`} />
                                ) : (
                                  <FolderOpen className={`h-3.5 w-3.5 ${folderStyle.iconOpen}`} />
                                )}
                              </span>
                              <span className="truncate">{folder}</span>
                            </button>
                          )}

                          <div
                            data-folder-menu="true"
                            data-folder-anchor={folder}
                            className="relative flex items-center gap-1 shrink-0 ml-1"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <span
                              className={`rounded-md border px-1.5 py-0.2 text-[10px] font-mono font-semibold ${folderStyle.badge}`}
                            >
                              {items.length}
                            </span>

                            {isFolderMenuOpen && (() => {
                              const anchorEl = document.querySelector(`[data-folder-anchor="${CSS.escape(folder)}"]`) as HTMLElement | null;
                              const rect = anchorEl?.getBoundingClientRect();
                              const menuW = folder === '~/.ssh/config' ? 288 : 204;
                              const left = rect
                                ? Math.max(8, Math.min(window.innerWidth - menuW - 8, rect.right - menuW))
                                : 16;
                              const posStyle: CSSProperties = rect
                                ? folderMenuUpward
                                  ? {
                                      position: 'fixed',
                                      left: `${left}px`,
                                      bottom: `${Math.max(8, window.innerHeight - rect.top + 6)}px`,
                                      width: `${menuW}px`,
                                      backgroundColor: 'var(--color-slate-900, #0f172a)',
                                    }
                                  : {
                                      position: 'fixed',
                                      left: `${left}px`,
                                      top: `${Math.min(window.innerHeight - 60, rect.bottom + 6)}px`,
                                      width: `${menuW}px`,
                                      backgroundColor: 'var(--color-slate-900, #0f172a)',
                                    }
                                : {
                                    position: 'fixed',
                                    left: '16px',
                                    top: '80px',
                                    width: `${menuW}px`,
                                    backgroundColor: 'var(--color-slate-900, #0f172a)',
                                  };
                              return createPortal(
                                <div
                                  data-folder-menu="true"
                                  style={posStyle}
                                  onClick={(e) => e.stopPropagation()}
                                  onMouseEnter={isFullscreen && fsHideSidebar ? handleFsSidebarEnter : undefined}
                                  className={`z-[9999] ${folder === '~/.ssh/config' ? 'p-2' : 'p-1'} rounded-lg border border-slate-700 bg-slate-900 text-xs shadow-2xl shadow-black`}
                                >
                                <button
                                  type="button"
                                  disabled={items.length === 0}
                                  onClick={() => {
                                    setOpenFolderMenu(null);
                                    openClusterSessions(items, true);
                                  }}
                                  className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-slate-200 hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40"
                                >
                                  <Layers className="h-3.5 w-3.5 text-cyan-400" />
                                  <span>
                                    Connect All{items.length > 0 ? ` (${items.length})` : ''}
                                  </span>
                                </button>

                                {folder === '~/.ssh/config' && (
                                  <>
                                    <div className="my-1.5 border-t border-slate-800" />
                                    <div className="px-2 py-1.5 space-y-1.5">
                                      <label className="block text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                                        Default Vault (Key / Pass)
                                      </label>
                                      <SearchableSelect
                                        size="sm"
                                        value={sshConfigSettings.credential_id || ''}
                                        onChange={async (nextCred) => {
                                          setOpenFolderMenu(null);
                                          const nextCfg = { ...sshConfigSettings, credential_id: nextCred };
                                          setSshConfigSettings(nextCfg);
                                          await api.saveSSHConfigSettings(nextCfg);
                                          await refreshAll();
                                          notify(nextCred ? 'Updated Vault credential for ~/.ssh/config' : 'Using local ~/.ssh key for ~/.ssh/config');
                                        }}
                                        options={[
                                          { value: '', label: 'Auto (~/.ssh key)', sublabel: 'Use IdentityFile from ~/.ssh/config' },
                                          ...credentials.map((c) => ({ value: c.id, label: c.name, sublabel: c.type === 'key' ? 'SSH Key' : 'Password' })),
                                        ]}
                                        placeholder="Auto (~/.ssh key)"
                                        searchPlaceholder="Search Vault keys & passwords..."
                                      />
                                    </div>
                                    <div className="my-1.5 border-t border-slate-800" />
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setOpenFolderMenu(null);
                                        openHostTerminal(false, 'sudo vim ~/.ssh/config', '~/.ssh/config (vim)');
                                      }}
                                      className="flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-emerald-300 hover:bg-emerald-500/15 font-medium"
                                    >
                                      <Terminal className="h-3.5 w-3.5 shrink-0" />
                                      <span>Edit ~/.ssh/config (sudo vim)</span>
                                    </button>
                                    <button
                                      type="button"
                                      onClick={async () => {
                                        setOpenFolderMenu(null);
                                        const nextCfg = { ...sshConfigSettings, hidden: true };
                                        setSshConfigSettings(nextCfg);
                                        await api.saveSSHConfigSettings(nextCfg);
                                        await refreshAll();
                                        notify('Hidden ~/.ssh/config from sessions list');
                                      }}
                                      className="flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-amber-300 hover:bg-amber-500/15"
                                    >
                                      <EyeOff className="h-3.5 w-3.5 shrink-0" />
                                      <span>Hide ~/.ssh/config</span>
                                    </button>
                                  </>
                                )}

                                {folder !== 'General' && folder !== '~/.ssh/config' && (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setOpenFolderMenu(null);
                                        setRenamingFolder(folder);
                                        setRenameFolderDraft(folder);
                                      }}
                                      className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-slate-200 hover:bg-slate-800"
                                    >
                                      <Edit2 className="h-3.5 w-3.5 text-indigo-400" />
                                      <span>Rename Folder</span>
                                    </button>
                                    <div className="my-1 border-t border-slate-800" />
                                    <div className="px-2.5 py-1.5 space-y-1">
                                      <label className="block text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                                        Folder Color
                                      </label>
                                      <SearchableSelect
                                        size="sm"
                                        value={String(
                                          typeof folderColors[folder] === 'number'
                                            ? folderColors[folder]
                                            : ''
                                        )}
                                        onChange={(val) => {
                                          setOpenFolderMenu(null);
                                          if (val !== '') {
                                            handleSetFolderColor(folder, Number(val));
                                          }
                                        }}
                                        options={FOLDER_PALETTES.map((_pal, idx) => ({
                                          value: String(idx),
                                          label: FOLDER_COLOR_LABELS[idx] || `Palette ${idx + 1}`,
                                          sublabel: idx === folderColors[folder] ? 'Active color' : undefined,
                                        }))}
                                        placeholder="Default (Auto)"
                                        searchPlaceholder="Search folder colors..."
                                      />
                                    </div>
                                    <div className="my-1 border-t border-slate-800" />
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setOpenFolderMenu(null);
                                        void handleDissolveFolder(folder, items.length);
                                      }}
                                      className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-rose-300 hover:bg-rose-500/15"
                                    >
                                      <Trash2 className="h-3.5 w-3.5" />
                                      <span>Delete Folder</span>
                                    </button>
                                  </>
                                )}
                              </div>,
                                document.body
                              );
                            })()}
                          </div>
                        </div>

                        {!isCollapsed && (
                          <div className="mt-1 space-y-0.5 pl-2">
                            {items.length === 0 ? (
                              <div className="rounded-md border border-dashed border-slate-800/90 px-2.5 py-1.5 text-[11px] text-slate-500">
                                Empty folder — drag a server here
                              </div>
                            ) : (
                              items.map((sess) =>
                                renderSessionRow(sess, `folder:${folder}:${sess.id}`, false)
                              )
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                  {sshConfigSettings.hidden && (
                    <button
                      type="button"
                      onClick={async () => {
                        const nextCfg = { ...sshConfigSettings, hidden: false };
                        setSshConfigSettings(nextCfg);
                        await api.saveSSHConfigSettings(nextCfg);
                        await refreshAll();
                        notify('Showing ~/.ssh/config in sessions list');
                      }}
                      className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-lg border border-dashed border-slate-700/80 bg-slate-900/40 px-2.5 py-1.5 text-[11px] text-slate-400 hover:border-indigo-500/50 hover:text-slate-200 transition-colors"
                      title="Restore ~/.ssh/config folder in sessions list"
                    >
                      <Eye className="h-3.5 w-3.5 text-indigo-400" />
                      <span>Show ~/.ssh/config</span>
                    </button>
                  )}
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
                {validSelectedSessions.some((s) => s.source !== 'ssh_config') && (
                  <button
                    type="button"
                    onClick={async () => {
                      const deletable = validSelectedSessions.filter(
                        (s) => s.source !== 'ssh_config'
                      );
                      if (deletable.length === 0) return;
                      await Promise.all(deletable.map((s) => api.deleteSession(s.id)));
                      setSelectedSessionIds([]);
                      setMultiSelectMode(false);
                      await refreshAll();
                      notify(
                        deletable.length > 1
                          ? `Deleted ${deletable.length} servers`
                          : `Deleted "${deletable[0].name}"`
                      );
                    }}
                    className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/15 px-2.5 py-1 text-[11px] font-semibold text-rose-200 hover:bg-rose-500/25 transition-colors"
                  >
                    <Trash2 className="h-3 w-3 text-rose-400" />
                    <span>
                      Delete Selected (
                      {validSelectedSessions.filter((s) => s.source !== 'ssh_config').length})
                    </span>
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

          <div className="shrink-0 border-t border-slate-800/80 bg-slate-950/55 px-3 py-2 text-center text-[11px] text-slate-500">
            By{' '}
            <a
              href="https://www.linkedin.com/in/arashforoughi/"
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => {
                e.preventDefault();
                const url = 'https://www.linkedin.com/in/arashforoughi/';
                void api.openExternalURL(url).catch(() => {
                  const rt = (window as unknown as { runtime?: { BrowserOpenURL?: (u: string) => void } }).runtime;
                  if (rt?.BrowserOpenURL) rt.BrowserOpenURL(url);
                  else window.open(url, '_blank', 'noopener,noreferrer');
                });
              }}
              className="font-medium text-slate-400 underline-offset-2 transition-colors hover:text-cyan-300 hover:underline cursor-pointer"
              title="Visit Arash Foroughi on LinkedIn"
            >
              Arash Foroughi
            </a>
          </div>

          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize left sidebar"
            title="Drag to resize sidebar (double-click to reset)"
            onMouseDown={(e) => {
              e.preventDefault();
              setIsResizingSidebar(true);
            }}
            onDoubleClick={() => {
              setSidebarWidth(DEFAULT_SIDEBAR_WIDTH);
              void api.savePreferences({ ui_state: { sidebar_width: DEFAULT_SIDEBAR_WIDTH } }).catch(() => {});
              try {
                localStorage.setItem(SIDEBAR_WIDTH_KEY, String(DEFAULT_SIDEBAR_WIDTH));
              } catch {
                // ignore storage errors
              }
            }}
            className="group/resizer absolute inset-y-0 -right-1 z-30 w-2 cursor-col-resize select-none"
          >
            <div
              className={`mx-auto h-full w-0.5 transition-colors ${
                isResizingSidebar
                  ? 'bg-indigo-400'
                  : 'bg-transparent group-hover/resizer:bg-indigo-500/80'
              }`}
            />
          </div>
        </aside>
        </div>
      )}

      <main className="relative flex flex-1 flex-col min-w-0">
        <div className="flex flex-1 min-h-0">
          <div
            ref={workspaceRef}
            onDragOver={(e) => {
              const hasSessionDrag =
                Boolean(draggedSessionIdRef.current) ||
                Boolean(draggedSessionId) ||
                Array.from(e.dataTransfer.types || []).includes('application/x-nedshell-session');
              const hasTabDrag = Boolean(draggedTabId);
              if (!hasSessionDrag && !hasTabDrag) return;
              e.preventDefault();
              e.dataTransfer.dropEffect = 'move';
              if (tabs.length === 0) {
                updateWorkspaceDropSide('center');
                return;
              }
              const rect = e.currentTarget.getBoundingClientRect();
              const isLeft = e.clientX < rect.left + rect.width / 2;
              if (visiblePaneIds.length <= 1) {
                updateWorkspaceDropSide(isLeft ? 'top-left' : 'top-right');
                return;
              }
              const isTop = e.clientY < rect.top + rect.height / 2;
              if (visiblePaneIds.length === 2) {
                updateWorkspaceDropSide(isTop ? (isLeft ? 'top-left' : 'top-right') : 'bottom');
                return;
              }
              const nextZone: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right' =
                isTop
                  ? isLeft
                    ? 'top-left'
                    : 'top-right'
                  : isLeft
                  ? 'bottom-left'
                  : 'bottom-right';
              updateWorkspaceDropSide(nextZone);
            }}
            onDragLeave={(e) => {
              const related = e.relatedTarget as Node | null;
              if (!related || !e.currentTarget.contains(related)) {
                updateWorkspaceDropSide(null);
              }
            }}
            onDrop={(e) => {
              const zone = workspaceDropSideRef.current || workspaceDropSide;
              updateWorkspaceDropSide(null);
              const sessId =
                draggedSessionIdRef.current ||
                draggedSessionId ||
                e.dataTransfer.getData('application/x-nedshell-session') ||
                e.dataTransfer.getData('text/plain');
              const tabIdDrop = draggedTabId;
              draggedSessionIdRef.current = null;
              setDraggedSessionId(null);
              setDraggedTabId(null);

              if (sessId) {
                const targetSess = sessions.find((s) => s.id === sessId);
                if (targetSess) {
                  e.preventDefault();
                  e.stopPropagation();
                  if (tabs.length === 0 || zone === 'center' || !zone) {
                    openSessionTab(targetSess);
                  } else {
                    openSessionInSplit(targetSess, zone);
                  }
                  return;
                }
              }

              if (tabIdDrop && tabs.length >= 2 && zone && zone !== 'center') {
                e.preventDefault();
                e.stopPropagation();
                setLayoutMode((prevMode) => (prevMode === 'grid' || zone.startsWith('bottom') ? 'grid' : 'cols'));
                setPaneTabIds((prev) => {
                  const valid = prev.filter((id) => tabs.some((t) => t.tabId === id) && id !== tabIdDrop);
                  if (valid.length === 0) {
                    const other =
                      (activeTabId && activeTabId !== tabIdDrop ? activeTabId : null) ||
                      tabs.find((t) => t.tabId !== tabIdDrop)?.tabId;
                    if (!other) return [tabIdDrop];
                    return zone === 'top-left' ? [tabIdDrop, other] : [other, tabIdDrop];
                  }
                  if (zone === 'top-left') return [tabIdDrop, ...valid];
                  if (zone === 'top-right') return [valid[0], tabIdDrop, ...valid.slice(1)];
                  if (zone === 'bottom-left') return [...valid.slice(0, 2), tabIdDrop, ...valid.slice(2)];
                  return [...valid, tabIdDrop];
                });
                setActiveTabId(tabIdDrop);
              }
            }}
            className="relative flex-1 min-w-0 min-h-0 bg-[#090d16]"
          >
            {workspaceDropSide && (
              <div className="pointer-events-none absolute inset-0 z-40 p-3">
                {workspaceDropSide === 'center' ? (
                  <div className="flex h-full w-full items-center justify-center rounded-2xl border-2 border-dashed border-indigo-400 bg-indigo-500/15 backdrop-blur-[1px]">
                    <div className="rounded-xl border border-indigo-400/50 bg-slate-950/90 px-4 py-2.5 text-xs font-semibold text-indigo-200 shadow-2xl">
                      Drop to Open Terminal
                    </div>
                  </div>
                ) : visiblePaneIds.length <= 1 ? (
                  <div className="grid h-full w-full grid-cols-2 gap-3">
                    {(
                      [
                        { id: 'top-left', label: '← Attach Left', activeCls: 'border-indigo-400 bg-indigo-500/20 text-indigo-200' },
                        { id: 'top-right', label: 'Attach Right →', activeCls: 'border-cyan-400 bg-cyan-500/20 text-cyan-200' },
                      ] as const
                    ).map((d) => {
                      const active = workspaceDropSide === d.id;
                      return (
                        <div
                          key={d.id}
                          className={`flex items-center justify-center rounded-2xl border-2 transition-all ${
                            active
                              ? `${d.activeCls} shadow-inner`
                              : 'border-dashed border-slate-700/60 bg-slate-950/25 opacity-45'
                          }`}
                        >
                          <div className="rounded-xl border border-slate-600/60 bg-slate-950/90 px-3.5 py-2 text-xs font-semibold shadow-xl">
                            {d.label}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : visiblePaneIds.length === 2 ? (
                  <div className="grid h-full w-full grid-cols-2 grid-rows-2 gap-3">
                    {(
                      [
                        { id: 'top-left', label: '↖ Top Left', span: '', activeCls: 'border-indigo-400 bg-indigo-500/20 text-indigo-200' },
                        { id: 'top-right', label: '↗ Top Right', span: '', activeCls: 'border-cyan-400 bg-cyan-500/20 text-cyan-200' },
                        { id: 'bottom', label: '↓ Bottom (Full Width)', span: 'col-span-2', activeCls: 'border-emerald-400 bg-emerald-500/20 text-emerald-200' },
                      ] as const
                    ).map((q) => {
                      const active = workspaceDropSide === q.id;
                      return (
                        <div
                          key={q.id}
                          className={`${q.span} flex items-center justify-center rounded-2xl border-2 transition-all ${
                            active
                              ? `${q.activeCls} shadow-inner`
                              : 'border-dashed border-slate-700/60 bg-slate-950/25 opacity-45'
                          }`}
                        >
                          <div className="rounded-xl border border-slate-600/60 bg-slate-950/90 px-3.5 py-2 text-xs font-semibold shadow-xl">
                            {q.label}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="grid h-full w-full grid-cols-2 grid-rows-2 gap-3">
                    {(
                      [
                        { id: 'top-left', label: '↖ Left Up', activeCls: 'border-indigo-400 bg-indigo-500/20 text-indigo-200' },
                        { id: 'top-right', label: '↗ Right Up', activeCls: 'border-cyan-400 bg-cyan-500/20 text-cyan-200' },
                        { id: 'bottom-left', label: '↙ Left Down', activeCls: 'border-violet-400 bg-violet-500/20 text-violet-200' },
                        { id: 'bottom-right', label: '↘ Right Down', activeCls: 'border-emerald-400 bg-emerald-500/20 text-emerald-200' },
                      ] as const
                    ).map((q) => {
                      const active = workspaceDropSide === q.id;
                      return (
                        <div
                          key={q.id}
                          className={`flex items-center justify-center rounded-2xl border-2 transition-all ${
                            active
                              ? `${q.activeCls} shadow-inner`
                              : 'border-dashed border-slate-700/60 bg-slate-950/25 opacity-45'
                          }`}
                        >
                          <div className="rounded-xl border border-slate-600/60 bg-slate-950/90 px-3.5 py-2 text-xs font-semibold shadow-xl">
                            {q.label}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
            {(tabs.length === 0 || showHomeOverlay) && (
              <div
                data-home-dashboard="true"
                className="nedshell-home-container absolute inset-0 z-30 h-full w-full overflow-y-auto bg-[#090d16]"
              >
                <div className="nedshell-home-inner flex min-h-full w-full flex-col gap-7">
                  {/* Top Workspace Header */}
                  <div className="flex flex-wrap items-center justify-between gap-5 rounded-2xl border border-slate-800/90 bg-slate-900/60 px-6 py-5 shadow-xl shadow-black/25">
                    <div className="flex items-center gap-4 min-w-0">
                      <button
                        type="button"
                        onClick={() => setShowAboutModal(true)}
                        className="group relative -m-1.5 shrink-0 cursor-pointer rounded-xl border border-transparent p-1.5 transition-all duration-200 hover:-translate-y-0.5 hover:border-purple-400/35 hover:bg-slate-800/65 hover:shadow-lg hover:shadow-purple-950/35 active:translate-y-0 active:scale-95 focus:outline-none focus-visible:ring-2 focus-visible:ring-purple-400/60"
                        title="About NedShell"
                        aria-label="About NedShell"
                      >
                        <span
                          aria-hidden="true"
                          className="nedshell-brand-sheen pointer-events-none absolute inset-0 overflow-hidden rounded-xl"
                        />
                        <span className="nedshell-3d-pop relative z-10 my-auto flex shrink-0 items-center justify-center leading-none">
                          <BrandLogo size={58} animated />
                          <span
                            aria-hidden="true"
                            className="nedshell-pulse-sweep z-20 rounded-[14px]"
                          />
                        </span>
                      </button>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setShowAboutModal(true)}
                            className="group relative -mx-1.5 -my-0.5 inline-flex cursor-pointer items-center rounded-lg border border-transparent px-1.5 py-0.5 transition-all duration-200 hover:-translate-y-0.5 hover:border-purple-400/35 hover:bg-slate-800/65 hover:shadow-md hover:shadow-purple-950/30 active:translate-y-0 active:scale-[0.98] focus:outline-none focus-visible:ring-2 focus-visible:ring-purple-400/60"
                            title="About NedShell"
                            aria-label="About NedShell"
                          >
                            <span
                              aria-hidden="true"
                              className="nedshell-brand-sheen pointer-events-none absolute inset-0 overflow-hidden rounded-lg"
                            />
                            <span className="nedshell-home-title relative z-10 flex items-baseline gap-0.5 font-extrabold tracking-tight transition-all duration-200 group-hover:brightness-110">
                              <span className="text-white">Ned</span>
                              <span className="bg-gradient-to-r from-cyan-400 via-sky-400 to-indigo-400 bg-clip-text text-transparent">
                                Shell
                              </span>
                            </span>
                          </button>
                          <span className="rounded-full border border-indigo-500/35 bg-indigo-500/15 px-2.5 py-0.5 text-xs font-semibold uppercase tracking-wider text-indigo-300">
                            Quick Launch
                          </span>
                        </div>
                        <p className="mt-1.5 text-sm text-slate-300">
                          {sessions.length} saved host{sessions.length === 1 ? '' : 's'} •{' '}
                          {tunnels.filter((t) => t.running).length}/{tunnels.length} active tunnel
                          {tunnels.length === 1 ? '' : 's'} • Press{' '}
                          <kbd className="rounded border border-slate-700 bg-slate-800 px-1.5 py-0.5 font-mono text-xs text-slate-100">
                            {shortcuts.commandPalette.label}
                          </kbd>{' '}
                          anywhere
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2.5">
                      <button
                        type="button"
                        onClick={() => openHostTerminal()}
                        className="inline-flex items-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-4 py-2.5 text-sm font-semibold text-emerald-200 transition-all hover:bg-emerald-500/25 hover:text-white"
                      >
                        <TerminalIcon className="h-4 w-4 text-emerald-400" />
                        <span>Localhost</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setQuickConnectPrefill('')}
                        className="inline-flex items-center gap-2 rounded-xl border border-amber-500/40 bg-amber-500/15 px-4 py-2.5 text-sm font-semibold text-amber-200 transition-all hover:bg-amber-500/25 hover:text-white"
                      >
                        <Zap className="h-4 w-4 text-amber-400" />
                        <span>Quick Connect</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingSession(null)}
                        className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-lg shadow-indigo-950/50 transition-all hover:bg-indigo-500"
                      >
                        <Plus className="h-4 w-4" />
                        <span>New Server</span>
                      </button>
                      <button
                        type="button"
                        onClick={openSaveCurrentWorkspaceModal}
                        className="inline-flex items-center gap-2 rounded-xl border border-violet-500/40 bg-violet-500/15 px-4 py-2.5 text-sm font-semibold text-violet-200 transition-all hover:bg-violet-500/25 hover:text-white"
                        title="Save current split layout & active tunnels as a 1-click Workspace preset"
                      >
                        <Layers className="h-4 w-4 text-violet-400" />
                        <span>{tabs.length > 0 ? 'Save Workspace' : 'New Workspace'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowPalette(true)}
                        className="inline-flex items-center gap-2 rounded-xl border border-slate-700/90 bg-slate-800/80 px-4 py-2.5 text-sm font-medium text-slate-200 transition-all hover:border-slate-600 hover:bg-slate-800 hover:text-white"
                      >
                        <Command className="h-4 w-4 text-sky-400" />
                        <span>Palette</span>
                      </button>
                      {deferredInstallPrompt && !isStandaloneApp && (
                        <button
                          type="button"
                          onClick={() => void triggerInstallApp()}
                          className="inline-flex items-center gap-2 rounded-xl border border-cyan-500/45 bg-cyan-500/15 px-4 py-2.5 text-sm font-semibold text-cyan-200 transition-all hover:bg-cyan-500/25 hover:text-white"
                        >
                          <MonitorDown className="h-4 w-4 text-cyan-400" />
                          <span>Install App</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Home Weather & Network Telemetry Row */}
                  <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-stretch">
                    <div className="xl:col-span-7">
                      <WeatherWidget />
                    </div>
                    <div className="xl:col-span-5">
                      <NetworkInfoCard />
                    </div>
                  </div>

                  {/* Saved Workspaces Section */}
                  {savedWorkspaces.length > 0 && (
                    <section className="space-y-3.5">
                      <div className="flex items-center justify-between gap-3">
                        <div className="flex items-center gap-2.5">
                          <Layers className="h-4 w-4 text-violet-400" />
                          <h2 className="text-sm font-bold uppercase tracking-wider text-slate-200">
                            Saved Workspaces
                          </h2>
                          <span className="rounded-full bg-violet-500/15 px-2.5 py-0.5 font-mono text-xs text-violet-300">
                            {savedWorkspaces.length}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={openSaveCurrentWorkspaceModal}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-violet-500/35 bg-violet-500/10 px-2.5 py-1 text-xs font-medium text-violet-200 hover:bg-violet-500/20 hover:text-white"
                        >
                          <Plus className="h-3.5 w-3.5" />
                          <span>{tabs.length > 0 ? 'Snapshot Active Layout' : 'New Preset'}</span>
                        </button>
                      </div>

                      <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2 xl:grid-cols-3">
                        {savedWorkspaces.map((ws) => {
                          const isLaunching = launchingWorkspaceId === ws.id;
                          const matchedTunnels = (ws.tunnelIds || [])
                            .map((tid) => tunnels.find((t) => t.id === tid))
                            .filter((t): t is TunnelItem => Boolean(t));
                          return (
                            <div
                              key={ws.id}
                              className="group flex flex-col justify-between gap-3 rounded-2xl border border-slate-800/90 bg-slate-900/70 p-4 transition-all hover:border-violet-500/45 hover:bg-slate-900"
                            >
                              <div className="space-y-2 min-w-0">
                                <div className="flex items-start justify-between gap-2">
                                  <div className="min-w-0">
                                    <div className="flex items-center gap-2">
                                      <h3 className="truncate text-sm font-bold text-white">
                                        {ws.name}
                                      </h3>
                                      <span className="shrink-0 rounded-md border border-violet-500/35 bg-violet-500/15 px-1.5 py-0.5 font-mono text-[10px] uppercase text-violet-200">
                                        {ws.layoutMode}
                                      </span>
                                    </div>
                                    {ws.description && (
                                      <p className="mt-0.5 truncate text-xs text-slate-400">
                                        {ws.description}
                                      </p>
                                    )}
                                  </div>
                                  <div className="flex items-center gap-1 shrink-0">
                                    <button
                                      type="button"
                                      onClick={() => openEditWorkspaceModal(ws)}
                                      className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
                                      title="Edit workspace preset"
                                    >
                                      <Edit2 className="h-3.5 w-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleDeleteWorkspace(ws)}
                                      className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-rose-300"
                                      title="Delete workspace preset"
                                    >
                                      <Trash2 className="h-3.5 w-3.5" />
                                    </button>
                                  </div>
                                </div>

                                <div className="flex flex-wrap gap-1.5">
                                  {ws.tabs.slice(0, 5).map((t, idx) => (
                                    <span
                                      key={`${ws.id}-tab-${idx}`}
                                      className="inline-flex items-center gap-1 rounded-md border border-slate-700/80 bg-slate-950/80 px-2 py-0.5 text-[11px] text-slate-200"
                                    >
                                      {t.type === 'local' || t.sessionId === '__local__' ? (
                                        <TerminalIcon className="h-3 w-3 text-emerald-400" />
                                      ) : (
                                        <Server className="h-3 w-3 text-sky-400" />
                                      )}
                                      <span className="max-w-[130px] truncate">{t.label}</span>
                                    </span>
                                  ))}
                                  {ws.tabs.length > 5 && (
                                    <span className="rounded-md bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-400">
                                      +{ws.tabs.length - 5} more
                                    </span>
                                  )}
                                  {matchedTunnels.map((tun) => (
                                    <span
                                      key={tun.id}
                                      className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] ${
                                        tun.running
                                          ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-200'
                                          : 'border-amber-500/35 bg-amber-500/10 text-amber-200'
                                      }`}
                                    >
                                      <Radio className="h-3 w-3" />
                                      <span className="max-w-[120px] truncate">
                                        {tun.name} (:{tun.local_port})
                                      </span>
                                    </span>
                                  ))}
                                </div>
                              </div>

                              <button
                                type="button"
                                disabled={isLaunching}
                                onClick={() => void launchWorkspace(ws)}
                                className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-violet-600/90 px-3 py-2 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-violet-500 disabled:opacity-50"
                              >
                                <Play className="h-3.5 w-3.5" />
                                <span>
                                  {isLaunching
                                    ? 'Launching Workspace...'
                                    : `Launch ${ws.tabs.length} Pane${ws.tabs.length === 1 ? '' : 's'}${
                                        matchedTunnels.length > 0
                                          ? ` + ${matchedTunnels.length} Tunnel${matchedTunnels.length === 1 ? '' : 's'}`
                                          : ''
                                      }`}
                                </span>
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    </section>
                  )}

                  {/* Recent Connections Section */}
                  {recentSessions.length > 0 && (
                    <section className="space-y-3.5">
                      <div className="flex items-center justify-between gap-3">
                        <div className="flex items-center gap-2.5">
                          <Clock className="h-4 w-4 text-cyan-400" />
                          <h2 className="text-sm font-bold uppercase tracking-wider text-slate-200">
                            Recent Connections
                          </h2>
                          <span className="rounded-full bg-cyan-500/15 px-2.5 py-0.5 font-mono text-xs text-cyan-300">
                            {Math.min(recentSessions.length, 6)}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={clearRecentSessions}
                          className="text-xs font-medium text-slate-400 transition-colors hover:text-slate-100"
                        >
                          Clear History
                        </button>
                      </div>

                      <div className="nedshell-home-grid-recent">
                        {recentSessions.slice(0, 6).map((sess) => (
                          <button
                            key={`home-recent-${sess.id}`}
                            type="button"
                            onClick={() => openSessionTab(sess)}
                            className="group flex items-center gap-3.5 rounded-xl border border-slate-800/90 bg-slate-900/65 p-4 text-left transition-all hover:border-cyan-500/45 hover:bg-slate-800/85 hover:shadow-lg"
                          >
                            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-slate-800 bg-slate-950/90">
                              {sess.protocol === 'vnc' ? (
                                <Monitor className="h-5 w-5 text-cyan-400" />
                              ) : sess.protocol === 'rdp' ? (
                                <Monitor className="h-5 w-5 text-sky-400" />
                              ) : (
                                <Server className="h-5 w-5 text-indigo-400" />
                              )}
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2">
                                <span className="truncate text-sm font-semibold text-white group-hover:text-cyan-200">
                                  {sess.name}
                                </span>
                                {sess.protocol === 'vnc' && (
                                  <span className="shrink-0 rounded bg-cyan-500/15 px-1.5 py-0.5 text-xs font-semibold text-cyan-300">
                                    VNC
                                  </span>
                                )}
                                {sess.protocol === 'rdp' && (
                                  <span className="shrink-0 rounded bg-sky-500/15 px-1.5 py-0.5 text-xs font-semibold text-sky-300">
                                    RDP
                                  </span>
                                )}
                              </div>
                              <p className="mt-0.5 truncate font-mono text-xs text-slate-400">
                                {sess.username ? `${sess.username}@${sess.host}` : sess.host}
                              </p>
                            </div>
                          </button>
                        ))}
                      </div>
                    </section>
                  )}

                  {/* Pinned Favorites Section */}
                  {favoriteSessions.length > 0 && (
                    <section className="space-y-3.5">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex items-center gap-2.5">
                          <Star className="h-4 w-4 text-amber-400 fill-amber-400" />
                          <h2 className="text-sm font-bold uppercase tracking-wider text-slate-200">
                            Pinned Favorites
                          </h2>
                          <span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 font-mono text-xs text-amber-300">
                            {favoriteSessions.length}
                          </span>
                        </div>
                        {favoriteSessions.length >= 2 && (
                          <button
                            type="button"
                            onClick={() => openClusterSessions(favoriteSessions, true)}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/15 px-3 py-1.5 text-xs font-semibold text-amber-200 transition-colors hover:bg-amber-500/25"
                          >
                            <Layers className="h-3.5 w-3.5" />
                            <span>Open All in Cluster Grid</span>
                          </button>
                        )}
                      </div>

                      <div className="nedshell-home-grid-fav">
                        {favoriteSessions.map((sess) => {
                          const tags = parseSessionTags(sess.tags);
                          return (
                            <button
                              key={`home-fav-${sess.id}`}
                              type="button"
                              onClick={() => openSessionTab(sess)}
                              className="group flex items-start justify-between gap-3 rounded-xl border border-slate-800/90 bg-slate-900/65 p-4 text-left transition-all hover:border-amber-500/45 hover:bg-slate-800/85 hover:shadow-lg"
                            >
                              <div className="flex items-start gap-3.5 min-w-0">
                                <div className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-slate-800 bg-slate-950/90">
                                  {sess.protocol === 'vnc' ? (
                                    <Monitor className="h-5 w-5 text-cyan-400" />
                                  ) : sess.protocol === 'rdp' ? (
                                    <Monitor className="h-5 w-5 text-sky-400" />
                                  ) : (
                                    <Server className="h-5 w-5 text-indigo-400" />
                                  )}
                                </div>
                                <div className="min-w-0">
                                  <div className="flex items-center gap-2">
                                    <span className="truncate text-sm font-semibold text-white group-hover:text-amber-200">
                                      {sess.name}
                                    </span>
                                    {sess.protocol === 'vnc' && (
                                      <span className="shrink-0 rounded bg-cyan-500/15 px-1.5 py-0.5 text-xs font-semibold text-cyan-300">
                                        VNC
                                      </span>
                                    )}
                                    {sess.protocol === 'rdp' && (
                                      <span className="shrink-0 rounded bg-sky-500/15 px-1.5 py-0.5 text-xs font-semibold text-sky-300">
                                        RDP
                                      </span>
                                    )}
                                  </div>
                                  <p className="mt-0.5 truncate font-mono text-xs text-slate-400">
                                    {sess.username ? `${sess.username}@${sess.host}` : sess.host}
                                  </p>
                                  <div className="mt-2 flex flex-wrap items-center gap-1.5">
                                    <span className="rounded bg-slate-800/90 px-2 py-0.5 text-xs text-slate-300">
                                      {sess.folder_id || 'General'}
                                    </span>
                                    {tags.slice(0, 3).map((tag) => (
                                      <span
                                        key={tag.raw}
                                        className={`rounded border px-2 py-0.5 text-xs font-medium ${tag.badgeClass}`}
                                      >
                                        {tag.label}
                                      </span>
                                    ))}
                                  </div>
                                </div>
                              </div>
                              <Star className="h-4 w-4 shrink-0 text-amber-400 fill-amber-400" />
                            </button>
                          );
                        })}
                      </div>
                    </section>
                  )}

                  {/* SSH Tunnels Section */}
                  {tunnels.length > 0 && (
                    <section className="space-y-3.5">
                      <div className="flex items-center gap-2.5">
                        <ArrowLeftRight className="h-4 w-4 text-cyan-400" />
                        <h2 className="text-sm font-bold uppercase tracking-wider text-slate-200">
                          SSH Port-Forwarding Tunnels
                        </h2>
                        <span className="rounded-full bg-slate-800 px-2.5 py-0.5 font-mono text-xs text-slate-300">
                          {tunnels.filter((t) => t.running).length}/{tunnels.length} running
                        </span>
                      </div>

                      <div className="nedshell-home-grid-tunnel">
                        {[...tunnels]
                          .sort((a, b) => {
                            if (Boolean(a.running) !== Boolean(b.running)) return a.running ? -1 : 1;
                            const ai = recentTunnelIds.indexOf(a.id);
                            const bi = recentTunnelIds.indexOf(b.id);
                            if (ai !== -1 && bi !== -1) return ai - bi;
                            if (ai !== -1) return -1;
                            if (bi !== -1) return 1;
                            return a.name.localeCompare(b.name);
                          })
                          .map((tun) => {
                            const targetSess = sessions.find((s) => s.id === tun.session_id);
                            const busy = togglingTunnelId === tun.id;
                            const isConnecting = busy && !tun.running;
                            const viaText =
                              tun.session_id === '__direct__' || tun.direct_host
                                ? `${tun.direct_user || 'root'}@${tun.direct_host}`
                                : targetSess
                                ? targetSess.name
                                : '';
                            return (
                              <div
                                key={`home-tun-${tun.id}`}
                                className="flex items-center justify-between gap-3 rounded-xl border border-slate-800/90 bg-slate-900/60 px-3.5 py-3"
                              >
                                <div className="min-w-0">
                                  <div className="flex items-center gap-2">
                                    <span
                                      className={`h-2.5 w-2.5 shrink-0 rounded-full ${
                                        isConnecting
                                          ? 'bg-amber-400 animate-ping'
                                          : tun.running
                                          ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.7)]'
                                          : 'bg-slate-600'
                                      }`}
                                    />
                                    <span className="truncate text-sm font-semibold text-slate-100">
                                      {tun.name}
                                    </span>
                                    <span className="shrink-0 rounded bg-slate-800 px-1.5 py-0.5 font-mono text-xs uppercase text-cyan-300">
                                      {tun.type === 'socks5' ? '-D' : tun.type === 'remote' ? '-R' : '-L'}
                                    </span>
                                  </div>
                                  <p className="mt-1 truncate font-mono text-xs text-slate-400">
                                    {tun.type === 'socks5'
                                      ? `${tun.local_host || '127.0.0.1'}:${tun.local_port}`
                                      : `:${tun.local_port} → ${tun.remote_host}:${tun.remote_port}`}
                                    {viaText ? ` · ${viaText}` : ''}
                                  </p>
                                </div>

                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void handleQuickToggleTunnel(tun)}
                                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                                    isConnecting
                                      ? 'border-amber-500/40 bg-amber-500/15 text-amber-200 cursor-wait'
                                      : tun.running
                                      ? 'border-rose-500/40 bg-rose-500/15 text-rose-200 hover:bg-rose-500/25'
                                      : 'border-emerald-500/40 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25'
                                  }`}
                                >
                                  {isConnecting ? (
                                    <>
                                      <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                                      <span>Connecting...</span>
                                    </>
                                  ) : tun.running ? (
                                    <>
                                      <Square className="h-3 w-3" />
                                      <span>Stop</span>
                                    </>
                                  ) : (
                                    <>
                                      <Play className="h-3 w-3" />
                                      <span>Start</span>
                                    </>
                                  )}
                                </button>
                              </div>
                            );
                          })}
                      </div>
                    </section>
                  )}

                  {/* SSH VPN (sshuttle) Section */}
                  {vpnStatus?.platform !== 'windows' && (
                    <section className="space-y-3.5">
                      <div className="flex items-center justify-between gap-3">
                        <div className="flex items-center gap-2.5">
                          {vpnStatus?.state === 'connected' ? (
                            <ShieldCheck className="h-4 w-4 text-emerald-400" />
                          ) : (
                            <Shield className="h-4 w-4 text-emerald-400" />
                          )}
                          <h2 className="text-sm font-bold uppercase tracking-wider text-slate-200">
                            SSH VPN (sshuttle)
                          </h2>
                          {vpnStatus?.state === 'connected' ? (
                            <span className="rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-0.5 font-mono text-xs text-emerald-300">
                              Connected · {vpnStatus.active_profile_name || 'VPN'}
                            </span>
                          ) : vpnStatus?.state === 'connecting' ? (
                            <span className="rounded-full border border-amber-500/40 bg-amber-500/15 px-2.5 py-0.5 font-mono text-xs text-amber-300">
                              Connecting...
                            </span>
                          ) : (
                            <span className="rounded-full bg-slate-800 px-2.5 py-0.5 font-mono text-xs text-slate-300">
                              {vpnProfiles.length} {vpnProfiles.length === 1 ? 'profile' : 'profiles'}
                            </span>
                          )}
                        </div>

                        <button
                          type="button"
                          onClick={() => setRightDrawer('vpn')}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/70 px-2.5 py-1 text-xs font-medium text-slate-300 transition-colors hover:border-indigo-500/60 hover:text-white"
                        >
                          <Plus className="h-3.5 w-3.5" />
                          <span>Manage / Logs</span>
                        </button>
                      </div>

                      {(homeVpnError || (vpnStatus?.state === 'error' && vpnStatus.error)) && (
                        <div className="flex items-center justify-between gap-3 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200">
                          <span className="truncate">{homeVpnError || vpnStatus?.error}</span>
                          <button
                            type="button"
                            onClick={() => setRightDrawer('vpn')}
                            className="shrink-0 rounded-md border border-rose-400/40 bg-rose-500/15 px-2 py-1 text-[11px] font-medium text-rose-100 hover:bg-rose-500/25"
                          >
                            View Log
                          </button>
                        </div>
                      )}

                      {homeVpnPromptProfile && (
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            void handleHomeVpnStart(homeVpnPromptProfile, homeVpnSudoPassword);
                          }}
                          className="flex flex-wrap items-center gap-2.5 rounded-xl border border-indigo-500/45 bg-slate-900/90 px-3.5 py-3"
                        >
                          <div className="flex items-center gap-2 text-xs text-slate-200">
                            <KeyRound className="h-3.5 w-3.5 text-indigo-400 shrink-0" />
                            <span>
                              Local sudo password for{' '}
                              <strong className="text-white">{homeVpnPromptProfile.name}</strong>:
                            </span>
                          </div>
                          <input
                            type="password"
                            autoFocus
                            value={homeVpnSudoPassword}
                            onChange={(e) => setHomeVpnSudoPassword(e.target.value)}
                            placeholder="Laptop password (never saved)"
                            className="min-w-[220px] flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
                          />
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setHomeVpnPromptProfile(null);
                                setHomeVpnSudoPassword('');
                              }}
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-700 px-2.5 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
                            >
                              <X className="h-3 w-3" />
                              Cancel
                            </button>
                            <button
                              type="submit"
                              disabled={homeVpnBusyId !== null}
                              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
                            >
                              <Play className="h-3 w-3" />
                              Connect
                            </button>
                          </div>
                        </form>
                      )}

                      {vpnProfiles.length > 0 ? (
                        <div className="nedshell-home-grid-tunnel">
                          {[...vpnProfiles]
                            .sort((a, b) => {
                              const aActive =
                                (vpnStatus?.state === 'connected' || vpnStatus?.state === 'connecting') &&
                                vpnStatus?.active_profile_id === a.id;
                              const bActive =
                                (vpnStatus?.state === 'connected' || vpnStatus?.state === 'connecting') &&
                                vpnStatus?.active_profile_id === b.id;
                              if (aActive !== bActive) return aActive ? -1 : 1;
                              return a.name.localeCompare(b.name);
                            })
                            .map((prof) => {
                              const isThisConnected =
                                vpnStatus?.state === 'connected' && vpnStatus?.active_profile_id === prof.id;
                              const isThisConnecting =
                                (vpnStatus?.state === 'connecting' && vpnStatus?.active_profile_id === prof.id) ||
                                (homeVpnBusyId === prof.id && !isThisConnected);
                              const isFull =
                                prof.subnets.length === 1 &&
                                (prof.subnets[0] === '0/0' || prof.subnets[0] === '0.0.0.0/0');
                              const chainText = formatVpnChain(prof.session_id) || 'Missing session';

                              return (
                                <div
                                  key={`home-vpn-${prof.id}`}
                                  className={`flex items-center justify-between gap-3 rounded-xl border px-3.5 py-3 transition-colors ${
                                    isThisConnected
                                      ? 'border-emerald-500/45 bg-emerald-500/10'
                                      : isThisConnecting
                                      ? 'border-amber-500/45 bg-amber-500/10'
                                      : 'border-slate-800/90 bg-slate-900/60'
                                  }`}
                                >
                                  <div className="min-w-0">
                                    <div className="flex items-center gap-2">
                                      <span
                                        className={`h-2.5 w-2.5 shrink-0 rounded-full ${
                                          isThisConnecting
                                            ? 'bg-amber-400 animate-ping'
                                            : isThisConnected
                                            ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.7)]'
                                            : 'bg-slate-600'
                                        }`}
                                      />
                                      <span className="truncate text-sm font-semibold text-slate-100">
                                        {prof.name}
                                      </span>
                                      <span className="shrink-0 rounded bg-slate-800 px-1.5 py-0.5 font-mono text-xs text-emerald-300">
                                        {isFull ? '0/0' : `${prof.subnets.length} CIDR`}
                                      </span>
                                      {prof.dns && (
                                        <span className="shrink-0 rounded bg-indigo-500/15 px-1.5 py-0.5 text-[10px] font-medium text-indigo-300">
                                          DNS
                                        </span>
                                      )}
                                    </div>
                                    <p
                                      className="mt-1 truncate font-mono text-xs text-slate-400"
                                      title={chainText}
                                    >
                                      {chainText}
                                    </p>
                                  </div>

                                  <button
                                    type="button"
                                    disabled={
                                      homeVpnBusyId !== null ||
                                      !vpnStatus?.supported ||
                                      !vpnStatus?.installed
                                    }
                                    onClick={() => void handleHomeVpnToggle(prof)}
                                    className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors disabled:opacity-40 ${
                                      isThisConnecting
                                        ? 'border-amber-500/40 bg-amber-500/15 text-amber-200 cursor-wait'
                                        : isThisConnected
                                        ? 'border-rose-500/40 bg-rose-500/15 text-rose-200 hover:bg-rose-500/25'
                                        : 'border-emerald-500/40 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25'
                                    }`}
                                  >
                                    {isThisConnecting ? (
                                      <>
                                        <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                                        <span>Connecting...</span>
                                      </>
                                    ) : isThisConnected ? (
                                      <>
                                        <Square className="h-3 w-3" />
                                        <span>Stop</span>
                                      </>
                                    ) : (
                                      <>
                                        <Play className="h-3 w-3" />
                                        <span>Start</span>
                                      </>
                                    )}
                                  </button>
                                </div>
                              );
                            })}
                        </div>
                      ) : (
                        <div className="flex items-center justify-between gap-3 rounded-xl border border-dashed border-slate-800 bg-slate-900/40 px-4 py-3">
                          <p className="text-xs text-slate-400">
                            {vpnStatus && !vpnStatus.installed
                              ? `Install sshuttle (${vpnStatus.install_hint}) to enable one-click SSH VPN profiles.`
                              : 'No VPN profiles yet. Create a profile from any SSH server or multi-hop jump chain.'}
                          </p>
                          <button
                            type="button"
                            onClick={() => setRightDrawer('vpn')}
                            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500"
                          >
                            <Plus className="h-3.5 w-3.5" />
                            <span>New Profile</span>
                          </button>
                        </div>
                      )}
                    </section>
                  )}
                </div>
              </div>
            )}
            {tabs.length > 0 && (
              <>
                {emptySlots.map((slotIndex) => (
                  <div
                    key={`empty-slot-${slotIndex}`}
                    style={getSlotStyle(layoutMode, slotIndex, colSplitPct, rowSplitPct, visiblePaneIds.length + emptySlots.length, colWeights, rowWeights)}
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

                {activeSplitDrag && (
                  <div
                    className={`fixed inset-0 z-50 ${
                      activeSplitDrag === 'col' ? 'cursor-col-resize' : 'cursor-row-resize'
                    }`}
                  />
                )}

                {(() => {
                  const totalSlots = visiblePaneIds.length + emptySlots.length;
                  if (totalSlots < 2) return null;

                  if (layoutMode === 'cols' || (layoutMode === 'grid' && totalSlots === 2)) {
                    const weights =
                      totalSlots === 2
                        ? [colSplitPct, 100 - colSplitPct]
                        : normalizeSplitWeights(colWeights, totalSlots);
                    let accPct = 0;
                    return weights.slice(0, -1).map((w, borderIdx) => {
                      accPct += w;
                      const leftPct = accPct;
                      return (
                        <div
                          key={`col-divider-${borderIdx}`}
                          onMouseDown={(e) => startBorderResizeDrag('col', borderIdx, totalSlots, e)}
                          onDoubleClick={() => {
                            setColSplitPct(50);
                            setColWeights(Array.from({ length: totalSlots }, () => 100 / totalSlots));
                            triggerWorkspaceResize();
                          }}
                          title="Drag border to resize panes (double-click to reset)"
                          style={{ left: `calc(${leftPct}% - 6px)`, top: 0, bottom: 0 }}
                          className="group absolute z-30 flex w-3 cursor-col-resize items-center justify-center"
                        >
                          <div className="h-full w-[3px] bg-slate-800/90 transition-colors group-hover:bg-indigo-500 group-active:bg-cyan-400" />
                          <div className="pointer-events-none absolute h-8 w-1 rounded-full bg-slate-500/70 opacity-0 transition-opacity group-hover:opacity-100 group-hover:bg-indigo-300" />
                        </div>
                      );
                    });
                  }

                  if (layoutMode === 'rows') {
                    const weights =
                      totalSlots === 2
                        ? [rowSplitPct, 100 - rowSplitPct]
                        : normalizeSplitWeights(rowWeights, totalSlots);
                    let accPct = 0;
                    return weights.slice(0, -1).map((h, borderIdx) => {
                      accPct += h;
                      const topPct = accPct;
                      return (
                        <div
                          key={`row-divider-${borderIdx}`}
                          onMouseDown={(e) => startBorderResizeDrag('row', borderIdx, totalSlots, e)}
                          onDoubleClick={() => {
                            setRowSplitPct(50);
                            setRowWeights(Array.from({ length: totalSlots }, () => 100 / totalSlots));
                            triggerWorkspaceResize();
                          }}
                          title="Drag border to resize panes (double-click to reset)"
                          style={{ top: `calc(${topPct}% - 6px)`, left: 0, right: 0 }}
                          className="group absolute z-30 flex h-3 cursor-row-resize items-center justify-center"
                        >
                          <div className="w-full h-[3px] bg-slate-800/90 transition-colors group-hover:bg-indigo-500 group-active:bg-cyan-400" />
                          <div className="pointer-events-none absolute w-8 h-1 rounded-full bg-slate-500/70 opacity-0 transition-opacity group-hover:opacity-100 group-hover:bg-indigo-300" />
                        </div>
                      );
                    });
                  }

                  if (layoutMode === 'grid' && totalSlots >= 3 && totalSlots <= 4) {
                    return (
                      <>
                        <div
                          onMouseDown={(e) => startResizeDrag('col', e)}
                          onDoubleClick={() => {
                            setColSplitPct(50);
                            setColWeights([50, 50]);
                            triggerWorkspaceResize();
                          }}
                          title="Drag border to resize columns (double-click to reset)"
                          style={
                            totalSlots === 3
                              ? { left: `calc(${colSplitPct}% - 6px)`, top: 0, height: `calc(${rowSplitPct}% - 3px)` }
                              : { left: `calc(${colSplitPct}% - 6px)`, top: 0, bottom: 0 }
                          }
                          className="group absolute z-30 flex w-3 cursor-col-resize items-center justify-center"
                        >
                          <div className="h-full w-[3px] bg-slate-800/90 transition-colors group-hover:bg-indigo-500 group-active:bg-cyan-400" />
                          <div className="pointer-events-none absolute h-8 w-1 rounded-full bg-slate-500/70 opacity-0 transition-opacity group-hover:opacity-100 group-hover:bg-indigo-300" />
                        </div>
                        <div
                          onMouseDown={(e) => startResizeDrag('row', e)}
                          onDoubleClick={() => {
                            setRowSplitPct(50);
                            setRowWeights([50, 50]);
                            triggerWorkspaceResize();
                          }}
                          title="Drag border to resize rows (double-click to reset)"
                          style={{ top: `calc(${rowSplitPct}% - 6px)`, left: 0, right: 0 }}
                          className="group absolute z-30 flex h-3 cursor-row-resize items-center justify-center"
                        >
                          <div className="w-full h-[3px] bg-slate-800/90 transition-colors group-hover:bg-indigo-500 group-active:bg-cyan-400" />
                          <div className="pointer-events-none absolute w-8 h-1 rounded-full bg-slate-500/70 opacity-0 transition-opacity group-hover:opacity-100 group-hover:bg-indigo-300" />
                        </div>
                      </>
                    );
                  }

                  return null;
                })()}

                {tabs.map((t) => {
                  const paneIndex = visiblePaneIds.indexOf(t.tabId);
                  const isVisible = paneIndex !== -1;
                  const label = t.customTitle || t.session.name;
                  const resolvedPaneStyle = isVisible
                    ? getSlotStyle(
                        layoutMode,
                        paneIndex,
                        colSplitPct,
                        rowSplitPct,
                        visiblePaneIds.length + emptySlots.length,
                        colWeights,
                        rowWeights
                      )
                    : undefined;

                  if (t.session.protocol === 'vnc') {
                    return (
                      <VncTab
                        key={t.tabId}
                        sessionId={t.session.id}
                        isVisible={isVisible}
                        isFocused={t.tabId === activeTabId}
                        paneStyle={resolvedPaneStyle}
                        splitMode={isSplit}
                        sessionLabel={label}
                        sessionSubtitle={`${t.session.host}:${t.session.port || 5900}`}
                        onFocusPane={() => {
                          setActiveTabId(t.tabId);
                          clearTabAlert(t.tabId);
                        }}
                        onMaximizePane={() => maximizePane(t.tabId)}
                        onRemovePane={() => removePaneFromSplit(t.tabId)}
                      />
                    );
                  }

                  if (t.session.protocol === 'rdp') {
                    return (
                      <RdpTab
                        key={t.tabId}
                        sessionId={t.session.id}
                        isVisible={isVisible}
                        isFocused={t.tabId === activeTabId}
                        paneStyle={resolvedPaneStyle}
                        splitMode={isSplit}
                        sessionLabel={label}
                        sessionSubtitle={`${t.session.username ? `${t.session.username}@` : ''}${t.session.host}:${t.session.port || 3389}`}
                        onFocusPane={() => {
                          setActiveTabId(t.tabId);
                          clearTabAlert(t.tabId);
                        }}
                        onMaximizePane={() => maximizePane(t.tabId)}
                        onRemovePane={() => removePaneFromSplit(t.tabId)}
                      />
                    );
                  }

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
                          ? getSlotStyle(layoutMode, paneIndex, colSplitPct, rowSplitPct, visiblePaneIds.length + emptySlots.length, colWeights, rowWeights)
                          : undefined
                      }
                      splitMode={isSplit}
                      sessionLabel={label}
                      sessionSubtitle={`${t.session.username}@${t.session.host}`}
                      settings={terminalSettings}
                      alertSettings={alertSettings}
                      credentials={credentials}
                      currentCredentialId={
                        sessions.find((s) => s.id === t.session.id)?.credential_id ??
                        t.session.credential_id ??
                        ''
                      }
                      onChangeSessionCredential={async (sessId, credId) => {
                        await api.updateSessionCredential(sessId, credId);
                        setTabs((prev) =>
                          prev.map((tab) =>
                            tab.session.id === sessId
                              ? { ...tab, session: { ...tab.session, credential_id: credId } }
                              : tab
                          )
                        );
                        await refreshAll();
                      }}
                      onOpenVaultModal={() => setShowVaultModal(true)}
                      telemetryEnabled={telemetryEnabled}
                      onNotify={notify}
                      initialCommand={t.initialCommand}
                      broadcastMode={broadcastMode}
                      broadcastMuted={mutedBroadcastTabIds.includes(t.tabId)}
                      onToggleBroadcastMute={() => toggleTabBroadcastMute(t.tabId)}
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

          {rightDrawer === 'vpn' && (
            <VpnDrawer
              sessions={sessions}
              status={vpnStatus}
              onStatusChange={setVpnStatus}
              onProfilesChange={setVpnProfiles}
              onClose={() => setRightDrawer('none')}
            />
          )}

          {rightDrawer === 'tunnels' && (
            <TunnelsDrawer
              credentials={credentials}
              sessions={sessions}
              tunnels={tunnels}
              onChanged={refreshAll}
              onOpenTopology={() => {
                setRightDrawer('none');
                setShowTopologyModal(true);
              }}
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
      </div>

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
          shortcutLabel={shortcuts.commandPalette.label}
          onOpenSessionSplit={(sess) => openSessionInSplit(sess, 'top-right')}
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

      {movingSessions && movingSessions.length > 0 && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4" data-modal-backdrop="true" onMouseDown={() => setMovingSessions(null)}>
          <div className="w-full max-w-md rounded-xl border border-slate-800 bg-slate-900 p-5 shadow-2xl space-y-4" onMouseDown={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <Folder className="h-4 w-4 text-emerald-400" />
                <h3 className="text-sm font-semibold text-white">
                  Move {movingSessions.length > 1 ? `${movingSessions.length} Servers` : `"${movingSessions[0].name}"`} to Folder
                </h3>
              </div>
              <button type="button" onClick={() => setMovingSessions(null)} className="text-slate-400 hover:text-white"><X className="h-4 w-4" /></button>
            </div>
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">Select Existing Folder</label>
                <SearchableSelect
                  value={moveTargetFolder}
                  onChange={(val) => { setMoveTargetFolder(val); setMoveNewFolder(''); }}
                  options={[
                    { value: '', label: 'No Folder (Root)', sublabel: 'Top-level session list' },
                    ...Array.from(new Set(sessions.map((s) => (s.folder_id || '').trim()).filter((f) => f && f !== 'General' && f !== '~/.ssh/config'))).sort((a, b) => a.localeCompare(b)).map((f) => ({ value: f, label: f })),
                  ]}
                  placeholder="No Folder (Root)"
                  searchPlaceholder="Search folders..."
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">Or Create New Folder Name</label>
                <input
                  type="text"
                  placeholder="e.g. Production / Europe"
                  value={moveNewFolder}
                  onChange={(e) => setMoveNewFolder(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void handleConfirmMoveToFolder(); } }}
                  className="h-10 w-full rounded-lg border border-slate-700/90 bg-slate-950 px-3 text-sm text-white placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 border-t border-slate-800 pt-3">
              <button type="button" onClick={() => setMovingSessions(null)} className="h-9 rounded-lg px-4 text-xs text-slate-400 hover:text-white">Cancel</button>
              <button type="button" disabled={moveBusy} onClick={() => void handleConfirmMoveToFolder()} className="h-9 rounded-lg bg-emerald-600 px-4 text-xs font-medium text-white hover:bg-emerald-500 disabled:opacity-50">
                {moveBusy ? 'Moving...' : 'Move Here'}
              </button>
            </div>
          </div>
        </div>
      )}

      {replayModal !== null && (
        <SessionReplayModal
          initialCastData={replayModal.castData}
          initialTitle={replayModal.title}
          onNotify={notify}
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

      {showClipboardHistory && (
        <ClipboardHistoryModal
          shortcutLabel={shortcuts.clipboardHistory.label}
          hasActiveTerminal={Boolean(activeTabId && tabRefs.current[activeTabId])}
          onPasteItem={(text) => {
            if (activeTabId && tabRefs.current[activeTabId]) {
              tabRefs.current[activeTabId].pasteText(text);
              notify('Pasted from clipboard history');
            } else {
              notify('Copied to clipboard');
            }
          }}
          onClose={() => {
            setShowClipboardHistory(false);
            if (activeTabId) {
              window.setTimeout(() => tabRefs.current[activeTabId]?.focus(), 10);
            }
          }}
        />
      )}

      {showShortcutsModal && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-xs"
            onMouseDown={(e) => {
              if (e.target === e.currentTarget) {
                setRecordingAction(null);
                setDraftShortcuts(mergeShortcutsMap(shortcuts));
                setDraftTabJumpMod(tabJumpMod);
                setShowShortcutsModal(false);
              }
            }}
          >
            <div className="flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-700/90 bg-slate-900 shadow-2xl shadow-black/80">
              {/* Header */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 bg-slate-950/75 px-5 py-3.5 shrink-0">
                <div className="flex items-center gap-2.5">
                  <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-indigo-500/40 bg-indigo-500/15 text-indigo-300">
                    <Keyboard className="h-4 w-4" />
                  </div>
                  <div>
                    <h3 className="text-sm font-bold text-white">Keyboard Shortcuts</h3>
                    <p className="text-[11px] text-slate-400">
                      Click any shortcut badge to record a custom key combination, then click Save
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const fresh = mergeShortcutsMap(null);
                      setDraftShortcuts(fresh);
                      setDraftTabJumpMod('alt');
                      setRecordingAction(null);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 px-2.5 py-1 text-[11px] font-medium text-slate-300 hover:border-slate-600 hover:text-white"
                    title="Restore all shortcuts to defaults"
                  >
                    <RotateCcw className="h-3 w-3" />
                    <span>Reset All</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setRecordingAction(null);
                      setDraftShortcuts(mergeShortcutsMap(shortcuts));
                      setDraftTabJumpMod(tabJumpMod);
                      setShowShortcutsModal(false);
                    }}
                    className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
                    aria-label="Close shortcuts modal"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>

              {/* Browser-Safe Keybinding Tip */}
              <div className="border-b border-slate-800/80 bg-indigo-950/25 px-5 py-2 text-[11px] text-slate-300 shrink-0">
                <span className="font-semibold text-indigo-300">Tip:</span>{' '}
                <kbd className="rounded border border-slate-700 bg-slate-800 px-1 py-0.5 font-mono text-[10px] text-slate-200">
                  Ctrl + `
                </kbd>{' '}
                (right above <kbd className="rounded border border-slate-700 bg-slate-800 px-1 py-0.5 font-mono text-[10px] text-slate-200">Tab</kbd>) cycles NedShell tabs in both regular Chrome tabs and the installed desktop app without triggering Chrome&apos;s own tab switcher.
              </div>

              {/* Scrollable Shortcut Categories */}
              <div className="flex-1 overflow-y-auto p-5 space-y-5 text-xs">
                {(['Tab Navigation', 'Workspace', 'Terminal'] as const).map((category) => {
                  const items = SHORTCUT_DEFINITIONS.filter((d) => d.category === category);
                  return (
                    <div key={category} className="space-y-2">
                      <div className="text-[11px] font-bold uppercase tracking-wider text-indigo-300">
                        {category}
                      </div>
                      <div className="divide-y divide-slate-800/80 overflow-hidden rounded-xl border border-slate-800 bg-slate-950/60">
                        {items.map((def) => {
                          const current = draftShortcuts[def.id] || DEFAULT_SHORTCUTS[def.id];
                          const defaultVal = DEFAULT_SHORTCUTS[def.id];
                          const isRecording = recordingAction === def.id;
                          const isModified = current.label !== defaultVal.label;
                          const hasConflict = Object.entries(draftShortcuts).some(
                            ([otherId, otherBinding]) =>
                              otherId !== def.id && otherBinding?.label === current.label
                          );

                          return (
                            <div
                              key={def.id}
                              className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 hover:bg-slate-900/50"
                            >
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-2">
                                  <span className="font-medium text-slate-200">{def.title}</span>
                                  {hasConflict && (
                                    <span className="rounded border border-amber-500/40 bg-amber-500/15 px-1.5 py-0 text-[10px] font-medium text-amber-300">
                                      Conflict
                                    </span>
                                  )}
                                </div>
                                <p className="text-[11px] text-slate-400">{def.description}</p>
                              </div>

                              <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setRecordingAction((prev) => (prev === def.id ? null : def.id))
                                  }
                                  className={`min-w-[138px] rounded-lg border px-2.5 py-1 text-center font-mono text-[11px] font-semibold transition-all ${
                                    isRecording
                                      ? 'border-cyan-400 bg-cyan-500/20 text-cyan-200 ring-2 ring-cyan-500/30 animate-pulse'
                                      : hasConflict
                                      ? 'border-amber-500/50 bg-amber-500/10 text-amber-200 hover:border-amber-400'
                                      : isModified
                                      ? 'border-indigo-500/50 bg-indigo-500/15 text-indigo-200 hover:border-indigo-400'
                                      : 'border-slate-700 bg-slate-800/90 text-slate-200 hover:border-indigo-500/60 hover:text-white'
                                  }`}
                                  title="Click to record a new shortcut (Esc to cancel)"
                                >
                                  {isRecording ? 'Press shortcut...' : current.label}
                                </button>

                                {isModified && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setDraftShortcuts((prev) => ({
                                        ...prev,
                                        [def.id]: { ...DEFAULT_SHORTCUTS[def.id] },
                                      }))
                                    }
                                    className="rounded-lg border border-slate-800 bg-slate-900 p-1.5 text-slate-400 hover:border-slate-700 hover:text-white"
                                    title={`Reset to default (${defaultVal.label})`}
                                  >
                                    <RotateCcw className="h-3 w-3" />
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })}

                        {category === 'Tab Navigation' && (
                          <div className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 bg-slate-950/80">
                            <div>
                              <div className="font-medium text-slate-200">
                                Direct Tab Jump (Keys 1 – 9)
                              </div>
                              <p className="text-[11px] text-slate-400">
                                Hold modifier to peek tab numbers; press 1–8 for tab or 9 for last tab
                              </p>
                            </div>
                            <SearchableSelect
                              size="sm"
                              value={draftTabJumpMod}
                              onChange={(val) => setDraftTabJumpMod(val as TabJumpModifier)}
                              options={[{ value: 'alt', label: 'Alt + 1..9' }, { value: 'ctrl+alt', label: 'Ctrl + Alt + 1..9' }, { value: 'off', label: 'Disabled' }]}
                              placeholder="Alt + 1..9"
                              searchPlaceholder="Filter shortcut mode..."
                              className="w-44"
                            />
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Footer: Cancel & Save */}
              <div className="flex items-center justify-end gap-2.5 border-t border-slate-800 bg-slate-950/80 px-5 py-3 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setRecordingAction(null);
                    setDraftShortcuts(mergeShortcutsMap(shortcuts));
                    setDraftTabJumpMod(tabJumpMod);
                    setShowShortcutsModal(false);
                  }}
                  className="rounded-lg border border-slate-700 bg-slate-800/80 px-4 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-800 hover:text-white transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const committed = mergeShortcutsMap(draftShortcuts);
                    setRecordingAction(null);
                    setShortcuts(committed);
                    setTabJumpMod(draftTabJumpMod);
                    persistShortcutsToBackend(committed, draftTabJumpMod);
                    setShowShortcutsModal(false);
                    notify('Keyboard shortcuts saved');
                  }}
                  className="rounded-lg bg-indigo-600 px-4 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-indigo-500 transition-colors"
                >
                  Save
                </button>
              </div>
            </div>
          </div>
        )}

        {showAppearanceModal && (
        <TerminalAppearancePopover
          settings={terminalSettings}
          onChange={handleSettingsChange}
          onClose={() => setShowAppearanceModal(false)}
        />
      )}

      {status.auth_enabled && !status.authenticated && <LoginModal onLoggedIn={refreshAll} />}

      {showTopologyModal && (
        <TopologyMapModal
          sessions={sessions}
          tunnels={tunnels}
          tabs={tabs}
          onConnectSession={(sess) => openSessionTab(sess)}
          onConnectSessionSplit={(sess) => openSessionInSplit(sess, 'top-right')}
          onOpenTunnelsDrawer={() => setRightDrawer('tunnels')}
          onRefresh={() => void refreshAll()}
          onClose={() => setShowTopologyModal(false)}
        />
      )}

      {workspaceModalOpen && (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center bg-black/65 p-4 backdrop-blur-xs"
          onClick={(e) => {
            if (e.target === e.currentTarget) setWorkspaceModalOpen(false);
          }}
        >
          <form
            onSubmit={handleSaveWorkspaceSubmit}
            className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-700/90 bg-slate-900 shadow-2xl shadow-black/80"
          >
            <div className="flex items-center justify-between gap-3 border-b border-slate-800 bg-slate-950/85 px-5 py-3.5">
              <div className="flex items-center gap-2.5">
                <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-violet-500/40 bg-violet-500/15 text-violet-300">
                  <Layers className="h-4 w-4" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-white">
                    {editingWorkspaceId ? 'Edit Saved Workspace' : 'Save Workspace Preset'}
                  </h3>
                  <p className="text-[11px] text-slate-400">
                    Launch a split-pane host layout and required SSH/SOCKS5 tunnels in one click
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setWorkspaceModalOpen(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-300 mb-1">Workspace Name</label>
                  <input
                    required
                    value={wsNameDraft}
                    onChange={(e) => setWsNameDraft(e.target.value)}
                    placeholder="e.g. Prod K8s Cluster + SOCKS5"
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-violet-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-300 mb-1">Description (optional)</label>
                  <input
                    value={wsDescDraft}
                    onChange={(e) => setWsDescDraft(e.target.value)}
                    placeholder="3 control-plane panes + bastion proxy"
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-violet-500 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block font-medium text-slate-300 mb-1.5">Split Layout Mode</label>
                <div className="grid grid-cols-4 gap-2">
                  {(
                    [
                      { id: 'single', label: 'Single', Icon: Square },
                      { id: 'cols', label: '2 Columns', Icon: Columns },
                      { id: 'rows', label: '2 Rows', Icon: Rows },
                      { id: 'grid', label: '2×2 Grid', Icon: LayoutGrid },
                    ] as const
                  ).map(({ id, label, Icon }) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setWsLayoutDraft(id)}
                      className={`flex items-center justify-center gap-1.5 rounded-lg border py-2 text-xs font-medium transition-colors ${
                        wsLayoutDraft === id
                          ? 'border-violet-500 bg-violet-500/20 text-white'
                          : 'border-slate-700 bg-slate-950/70 text-slate-400 hover:text-white'
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5" />
                      <span>{label}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="font-medium text-slate-300">
                    Panes / Tabs ({wsTabsDraft.length})
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      setWsTabsDraft((prev) => [
                        ...prev,
                        { sessionId: '__local__', type: 'local', label: 'Localhost' },
                      ])
                    }
                    className="inline-flex items-center gap-1 rounded-md border border-emerald-500/40 bg-emerald-500/15 px-2 py-1 text-[11px] font-medium text-emerald-200 hover:bg-emerald-500/25"
                  >
                    <Plus className="h-3 w-3" />
                    <span>Add Localhost</span>
                  </button>
                </div>

                {wsTabsDraft.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 rounded-xl border border-slate-800 bg-slate-950/70 p-2.5">
                    {wsTabsDraft.map((t, idx) => (
                      <span
                        key={`draft-tab-${idx}`}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-slate-200"
                      >
                        <span className="font-mono text-[10px] text-slate-500">{idx + 1}.</span>
                        <span>{t.label}</span>
                        <button
                          type="button"
                          onClick={() =>
                            setWsTabsDraft((prev) => prev.filter((_, i) => i !== idx))
                          }
                          className="text-slate-400 hover:text-rose-300"
                          title="Remove pane"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}

                {sessions.length > 0 && (
                  <div className="max-h-36 overflow-y-auto rounded-xl border border-slate-800 bg-slate-950/50 p-2 grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    {sessions.map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() =>
                          setWsTabsDraft((prev) => [
                            ...prev,
                            { sessionId: s.id, type: 'ssh', label: s.name },
                          ])
                        }
                        className="flex items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-900/70 px-2.5 py-1.5 text-left hover:border-violet-500/50 hover:bg-slate-800"
                      >
                        <span className="truncate font-medium text-slate-200">{s.name}</span>
                        <span className="shrink-0 font-mono text-[10px] text-slate-500">
                          + Add
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {tunnels.length > 0 && (
                <div className="space-y-1.5">
                  <label className="block font-medium text-slate-300">
                    Auto-Start Tunnels ({wsTunnelIdsDraft.length} selected)
                  </label>
                  <div className="max-h-32 overflow-y-auto rounded-xl border border-slate-800 bg-slate-950/50 p-2 space-y-1">
                    {tunnels.map((tun) => {
                      const checked = wsTunnelIdsDraft.includes(tun.id);
                      return (
                        <label
                          key={tun.id}
                          className="flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 hover:bg-slate-900 cursor-pointer"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() =>
                                setWsTunnelIdsDraft((prev) =>
                                  prev.includes(tun.id)
                                    ? prev.filter((id) => id !== tun.id)
                                    : [...prev, tun.id]
                                )
                              }
                              className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-900 text-violet-500"
                            />
                            <span className="truncate text-slate-200">{tun.name}</span>
                          </div>
                          <span className="shrink-0 font-mono text-[10px] text-slate-400">
                            {tun.type.toUpperCase()} :{tun.local_port}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-slate-800 bg-slate-950/85 px-5 py-3">
              <button
                type="button"
                onClick={() => setWorkspaceModalOpen(false)}
                className="rounded-lg border border-slate-700 bg-slate-800/80 px-4 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-800 hover:text-white"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-lg bg-violet-600 px-4 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-violet-500"
              >
                {editingWorkspaceId ? 'Update Workspace' : 'Save Workspace'}
              </button>
            </div>
          </form>
        </div>
      )}

      {showUpdatePopover && availableUpdate && (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
          onClick={(e) => {
            if (e.target === e.currentTarget && !applyingTopUpdate) {
              setShowUpdatePopover(false);
            }
          }}
        >
          <div className="flex max-h-[82vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-slate-700/90 bg-slate-900 shadow-2xl shadow-black/80">
            <div className="flex items-center justify-between gap-3 border-b border-slate-800 bg-slate-950/85 px-5 py-3.5">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-emerald-500/40 bg-emerald-500/15 text-emerald-300">
                  <Sparkles className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm font-bold text-white">
                    NedShell {availableUpdate.tag_name} Available
                  </h3>
                  <p className="truncate text-[11px] text-slate-400">
                    Installed v{availableUpdate.current_version} → Latest v{availableUpdate.latest_version}
                    {availableUpdate.asset_name ? ` · ${availableUpdate.asset_name}` : ''}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={applyingTopUpdate}
                onClick={() => setShowUpdatePopover(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white disabled:opacity-40"
                aria-label="Close update dialog"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-5 py-4 space-y-3 text-xs">
              <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3.5">
                <div className="mb-1.5 flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  <span>Release Notes</span>
                  {availableUpdate.published_at && (
                    <span className="font-mono font-normal normal-case text-slate-500">
                      {new Date(availableUpdate.published_at).toLocaleDateString()}
                    </span>
                  )}
                </div>
                <pre className="whitespace-pre-wrap break-words font-sans text-xs leading-relaxed text-slate-200 max-h-64 overflow-y-auto">
                  {availableUpdate.release_notes || 'View the GitHub Release page for full changelog details.'}
                </pre>
              </div>

              {updateProgress?.active && (
                <div className="rounded-lg border border-cyan-500/35 bg-slate-950/80 p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-medium text-cyan-200 truncate">
                      {updateProgress.phase === 'checking'
                        ? 'Preparing download...'
                        : updateProgress.phase === 'downloading'
                        ? `Downloading ${updateProgress.asset_name || updateProgress.tag_name || 'update'}`
                        : updateProgress.message || 'Installing update...'}
                    </span>
                    <span className="font-mono font-semibold text-cyan-300 shrink-0">
                      {updateProgress.phase === 'downloading'
                        ? updateProgress.percent >= 0
                          ? `${updateProgress.percent}%`
                          : '...'
                        : '100%'}
                    </span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-slate-800">
                    {updateProgress.phase === 'downloading' && updateProgress.percent < 0 ? (
                      <div className="h-full w-1/3 animate-pulse rounded-full bg-gradient-to-r from-cyan-500 via-sky-400 to-emerald-400" />
                    ) : (
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-cyan-500 via-sky-400 to-emerald-400 transition-[width] duration-200 ease-out"
                        style={{
                          width: `${updateProgress.phase === 'checking' ? 8 : Math.max(0, Math.min(100, updateProgress.percent))}%`,
                        }}
                      />
                    )}
                  </div>
                  <div className="flex items-center justify-between text-[11px] font-mono text-slate-400">
                    <span>
                      {updateProgress.phase === 'downloading'
                        ? `${formatUpdateBytes(updateProgress.downloaded_bytes)}${
                            updateProgress.total_bytes > 0 ? ` / ${formatUpdateBytes(updateProgress.total_bytes)}` : ''
                          }${updateProgress.speed_bps > 0 ? ` • ${formatUpdateBytes(updateProgress.speed_bps)}/s` : ''}${
                            updateProgress.eta_seconds > 0 ? ` • ${formatUpdateETA(updateProgress.eta_seconds)}` : ''
                          }`
                        : 'Runs in the background if closed'}
                    </span>
                  </div>
                </div>
              )}

              {!updateProgress?.active && topUpdateMessage && (
                <div className="rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-3 py-2 text-emerald-200">
                  {topUpdateMessage}
                </div>
              )}
              {topUpdateError && (
                <div className="rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-rose-200">
                  {topUpdateError}
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 bg-slate-950/85 px-5 py-3">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    if (!updateProgress?.active) {
                      setUpdatePillDismissed(true);
                    }
                    setShowUpdatePopover(false);
                  }}
                  className="rounded-lg border border-slate-700 bg-slate-800/70 px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-800 hover:text-white"
                >
                  {updateProgress?.active ? 'Hide (Continues)' : 'Remind Later'}
                </button>
                {updateProgress?.phase === 'downloading' && (
                  <button
                    type="button"
                    onClick={() => void cancelBackgroundUpdate()}
                    className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-1.5 text-xs font-medium text-rose-200 hover:bg-rose-500/20"
                  >
                    Cancel
                  </button>
                )}
                <a
                  href={availableUpdate.download_url || availableUpdate.html_url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/70 px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-slate-600 hover:bg-slate-800 hover:text-white"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  <span>Direct Download</span>
                </a>
              </div>

              <button
                type="button"
                disabled={applyingTopUpdate || Boolean(updateProgress?.active)}
                onClick={() => void startBackgroundUpdate()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-emerald-500 disabled:opacity-50"
              >
                <Download className="h-3.5 w-3.5" />
                <span>
                  {updateProgress?.active
                    ? updateProgress.phase === 'downloading' && updateProgress.percent >= 0
                      ? `Downloading ${updateProgress.percent}%...`
                      : updateProgress.phase === 'relaunching'
                      ? 'Relaunching...'
                      : 'Installing...'
                    : applyingTopUpdate
                    ? 'Starting...'
                    : 'Install & Relaunch'}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {showAboutModal && (
        <AboutModal
          version="0.9.15"
          updateProgress={updateProgress}
          onStartUpdate={startBackgroundUpdate}
          onCancelUpdate={cancelBackgroundUpdate}
          onUpdateBadgeChange={(hasUpd) => setUpdateBadgeCount(hasUpd ? 1 : 0)}
          onClose={() => setShowAboutModal(false)}
        />
      )}

      {status.authenticated && (!status.unlocked || showVaultModal) && (
        <VaultModal
          initialized={status.initialized}
          unlocked={status.unlocked}
          pinEnabled={Boolean(status.pin_enabled)}
          initialTab={vaultModalTab}
          activeSessionCount={tabs.length}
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

      {status.authenticated && status.unlocked && showExportModal && (
        <ExportSessionsModal
          sessions={sessions}
          folders={folders}
          credentials={credentials}
          searchQuery={search}
          selectedSessionIds={selectedSessionIds}
          onExported={(msg) => notify(msg)}
          onClose={() => setShowExportModal(false)}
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
