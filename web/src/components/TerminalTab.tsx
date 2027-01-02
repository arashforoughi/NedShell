import { TmuxControlBar } from "./TmuxControlBar";
import { stripAnsiForMatch, type AlertSettings } from "../alertConfig";
import type { EnvironmentTag } from "../types";
import { SessionRecorder } from "../sessionRecorder";
import { forwardRef, memo, useCallback, useEffect, useImperativeHandle, useRef, useState, type CSSProperties } from "react";
import {
  Activity,
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronUp,
  Cpu,
  HardDrive,
  Maximize2,
  Radio,
  MemoryStick,
  Search,
  X,
  KeyRound,
  RefreshCw } from "lucide-react";

function formatNetRate(bytesPerSec = 0): string {
  if (!Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return '0 B/s';
  if (bytesPerSec < 1024) return `${Math.round(bytesPerSec)} B/s`;
  if (bytesPerSec < 1024 * 1024) return `${(bytesPerSec / 1024).toFixed(1)} KB/s`;
  if (bytesPerSec < 1024 * 1024 * 1024) return `${(bytesPerSec / (1024 * 1024)).toFixed(2)} MB/s`;
  return `${(bytesPerSec / (1024 * 1024 * 1024)).toFixed(2)} GB/s`;
}
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { SearchAddon } from '@xterm/addon-search';
import { WebLinksAddon } from '@xterm/addon-web-links';
import '@xterm/xterm/css/xterm.css';
import { api } from '../api';
import { SearchableSelect } from './SearchableSelect';
import { recordLocalClipboardHistory } from './ClipboardHistoryModal';
import { TELEMETRY_THEMES, TERMINAL_THEMES,
  resolveTerminalFontFamily, type TerminalSettings } from '../terminalConfig';
import { loadShortcuts, loadTabJumpModifier, matchesShortcut, SHORTCUT_EVENT, type ShortcutMap, type TabJumpModifier } from '../shortcutConfig';
import type { CredentialMeta, HostTelemetry } from '../types';

export interface TerminalTabHandle {
  reconnect: () => void;
  sendRaw: (data: string) => void;
  pasteText: (data: string) => void;
  focus: () => void;
  openSearch: () => void;
  toggleTmuxBar: () => void;

  startRecording: () => void;
  stopRecording: () => void;
  toggleRecording: () => void;
  downloadCast: () => void;
  downloadLog: () => void;
  getCastData: () => string | null;
}

interface TerminalTabProps {
  alertSettings?: AlertSettings;
  onBackgroundAlert?: (alert: { kind: "bell" | "pattern"; detail: string }) => void;
  environment?: EnvironmentTag;
  sessionId: string;
  isVisible: boolean;
  isFocused: boolean;
  paneStyle?: CSSProperties;
  splitMode?: boolean;
  sessionLabel?: string;
  sessionSubtitle?: string;
  settings: TerminalSettings;
  telemetryEnabled?: boolean;
  onNotify?: (msg: string) => void;
  initialCommand?: string;
  broadcastMode?: boolean;
  broadcastMuted?: boolean;
  onToggleBroadcastMute?: () => void;
  onBroadcastData?: (data: string) => void;
  onFocusPane?: () => void;
  onMaximizePane?: () => void;
  onRemovePane?: () => void;

  credentials?: CredentialMeta[];
  currentCredentialId?: string;
  onChangeSessionCredential?: (sessionId: string, credentialId: string) => Promise<void>;
  onOpenVaultModal?: () => void;
  onRecordingStateChange?: (state: {
    isRecording: boolean;
    hasRecording: boolean;
    startedAtMs: number | null;
  }) => void;
}

function formatGiB(bytes: number): string {
  if (!bytes) return '0 B';
  if (bytes < 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(0)} MB`;
  }
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

function formatUptime(secs: number): string {
  if (!secs || secs < 60) return '<1m';
  const days = Math.floor(secs / 86400);
  const hours = Math.floor((secs % 86400) / 3600);
  const mins = Math.floor((secs % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${mins}m`;
}

function gaugeFillColor(pct: number, kind: 'cpu' | 'ram' | 'disk'): string {
  if (pct >= 90) return 'bg-rose-500';
  if (pct >= 75) return kind === 'disk' ? 'bg-sky-400' : 'bg-amber-400';
  if (kind === 'disk' && pct >= 55) return 'bg-sky-400';
  return 'bg-emerald-400';
}

function renderTelemetryGauge(
  pct: number,
  kind: 'cpu' | 'ram' | 'disk',
  style: 'bar' | 'segmented' | 'none',
  trackClass: string,
  heightPx: number
) {
  if (style === 'none') return null;
  const clamped = Math.max(0, Math.min(100, Number.isFinite(pct) ? pct : 0));
  const fillClass = gaugeFillColor(clamped, kind);
  const barH = Math.max(6, Math.min(11, Math.round(heightPx * 0.28)));
  if (style === 'segmented') {
    const activeBlocks = Math.round(clamped / 10);
    return (
      <span className="inline-flex items-center gap-0.5 shrink-0">
        {Array.from({ length: 10 }).map((_, idx) => (
          <span
            key={idx}
            style={{ height: `${barH}px` }}
            className={`w-1 rounded-[1px] ${idx < activeBlocks ? fillClass : 'bg-slate-800'}`}
          />
        ))}
      </span>
    );
  }
  return (
    <span
      style={{ height: `${barH}px` }}
      className={`inline-flex w-14 sm:w-16 shrink-0 overflow-hidden rounded-full ${trackClass}`}
    >
      <span
        style={{ width: `${clamped}%` }}
        className={`h-full rounded-full transition-all duration-300 ${fillClass}`}
      />
    </span>
  );
}

function metricColor(pct: number): string {
  if (pct >= 90) return 'text-rose-400';
  if (pct >= 70) return 'text-amber-400';
  return 'text-emerald-400';
}

export const TerminalTab = memo(forwardRef<TerminalTabHandle, TerminalTabProps>(
  function TerminalTab(
    {
    onRecordingStateChange,
      sessionId,
      isVisible,
      isFocused,
      paneStyle,
      splitMode = false,
      sessionLabel,
      sessionSubtitle,
      settings,
      telemetryEnabled = true,
      onNotify,
      initialCommand,
      broadcastMode = false,
      broadcastMuted = false,
      onToggleBroadcastMute,
      onBroadcastData,
      onFocusPane,
      onMaximizePane,
      onRemovePane,
    
    alertSettings,
    onBackgroundAlert,
        credentials = [],
      currentCredentialId = '',
      onChangeSessionCredential,
      onOpenVaultModal,
    },
    ref
  ) {
  const recorderRef = useRef<SessionRecorder>(new SessionRecorder());
  const isVisibleRef = useRef(isVisible);
  isVisibleRef.current = isVisible;
  const isFocusedRef = useRef(isFocused);
  isFocusedRef.current = isFocused;
  const alertSettingsRef = useRef(alertSettings);
  alertSettingsRef.current = alertSettings;
  const onBackgroundAlertRef = useRef(onBackgroundAlert);
  onBackgroundAlertRef.current = onBackgroundAlert;
  const alertTailRef = useRef("");
  const lastAlertAtRef = useRef(0);
  const [connectSeq, setConnectSeq] = useState(0);
  const [disconnectedMsg, setDisconnectedMsg] = useState<string | null>(null);
  const [connLogs, setConnLogs] = useState<Array<{ ts: string; level: 'info' | 'ok' | 'warn' | 'error'; message: string }>>([]);
  const [connError, setConnError] = useState<string | null>(null);
  const [showConnLogs, setShowConnLogs] = useState(false);
  const [copiedConnLogs, setCopiedConnLogs] = useState(false);
  const [needsVaultChange, setNeedsVaultChange] = useState(false);
  const [selectedVaultId, setSelectedVaultId] = useState(currentCredentialId);
  const [savingVaultChange, setSavingVaultChange] = useState(false);

  useEffect(() => {
    setSelectedVaultId(currentCredentialId);
  }, [currentCredentialId]);
  const [tmuxBarOpen, setTmuxBarOpen] = useState(false);

  const triggerReconnect = useCallback(() => {
    setDisconnectedMsg(null);
    setConnError(null);
    setConnLogs([]);
    setShowConnLogs(false);
    setConnectSeq((n) => n + 1);
  }, []);

  useEffect(() => {
    if (!disconnectedMsg || !isFocused) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Enter") {
        e.preventDefault();
        triggerReconnect();
      }
    };
    window.addEventListener("keydown", onKey);
return () => window.removeEventListener("keydown", onKey);
  }, [disconnectedMsg, isFocused, triggerReconnect]);
  const termInstanceRef = useRef<Terminal | null>(null);
  const emitRecordingState = () => {
    onRecordingStateChange?.({
      isRecording: recorderRef.current.isRecording,
      hasRecording: recorderRef.current.hasData(),
      startedAtMs: recorderRef.current.startedAtMs,
    });
  };

    const containerRef = useRef<HTMLDivElement | null>(null);
    const fitRef = useRef<FitAddon | null>(null);
    const searchAddonRef = useRef<SearchAddon | null>(null);
    const wsRef = useRef<WebSocket | null>(null);
    const termRef = useRef<Terminal | null>(null);
    const searchInputRef = useRef<HTMLInputElement | null>(null);
    const encoderRef = useRef(new TextEncoder());

    const initialSettingsRef = useRef(settings);
    const shortcutsRef = useRef<ShortcutMap>(loadShortcuts());
    const tabJumpModRef = useRef<TabJumpModifier>(loadTabJumpModifier());
    useEffect(() => {
      const syncShortcuts = () => {
        shortcutsRef.current = loadShortcuts();
        tabJumpModRef.current = loadTabJumpModifier();
      };
      window.addEventListener(SHORTCUT_EVENT, syncShortcuts);
      window.addEventListener('storage', syncShortcuts);
      return () => {
        window.removeEventListener(SHORTCUT_EVENT, syncShortcuts);
        window.removeEventListener('storage', syncShortcuts);
      };
    }, []);
    const broadcastRef = useRef(broadcastMode);
    broadcastRef.current = broadcastMode;
    const broadcastMutedRef = useRef(broadcastMuted);
    broadcastMutedRef.current = broadcastMuted;
    const onBroadcastRef = useRef(onBroadcastData);
    onBroadcastRef.current = onBroadcastData;

    const [connected, setConnected] = useState(false);
    const initialCommandSentRef = useRef(false);
    useEffect(() => {
      if (!connected || !initialCommand || initialCommandSentRef.current) return;
      initialCommandSentRef.current = true;
      const t = window.setTimeout(() => {
        if (wsRef.current?.readyState === WebSocket.OPEN) {
          wsRef.current.send(encoderRef.current.encode(`${initialCommand}\r`));
        }
      }, 260);
      return () => window.clearTimeout(t);
    }, [connected, initialCommand]);
    const [disconnected, setDisconnected] = useState(false);
    const [attempt] = useState(0);
    const [telemetry, setTelemetry] = useState<HostTelemetry | null>(null);
    const [customDiskMount, setCustomDiskMount] = useState<string>("");
    const [editingMount, setEditingMount] = useState(false);
    const [mountDraft, setMountDraft] = useState("");
    const [telemetryBarHeight, setTelemetryBarHeight] = useState<number>(() => {
      try {
        const saved = localStorage.getItem('nedshell_telemetry_bar_height');
        const parsed = saved ? Number(saved) : NaN;
        if (Number.isFinite(parsed) && parsed >= 22 && parsed <= 52) return Math.round(parsed);
      } catch {
        // ignore storage errors
      }
      return settings.telemetryHeight || 26;
    });

    useEffect(() => {
      if (settings.telemetryHeight && settings.telemetryHeight >= 22 && settings.telemetryHeight <= 52) {
        setTelemetryBarHeight(settings.telemetryHeight);
      }
    }, [settings.telemetryHeight]);

    useEffect(() => {
      const id = window.setTimeout(() => {
        window.dispatchEvent(new Event('resize'));
      }, 20);
      return () => window.clearTimeout(id);
    }, [telemetryBarHeight, telemetryEnabled]);

    const startTelemetryResize = (e: React.MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const startY = e.clientY;
      const startH = telemetryBarHeight;
      let latestH = startH;
      const onMove = (ev: MouseEvent) => {
        const delta = startY - ev.clientY;
        latestH = Math.max(22, Math.min(52, Math.round(startH + delta)));
        setTelemetryBarHeight(latestH);
      };
      const onUp = () => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
        try {
          localStorage.setItem('nedshell_telemetry_bar_height', String(latestH));
          const raw = localStorage.getItem('nedshell_terminal_settings');
          if (raw) {
            const parsed = JSON.parse(raw);
            parsed.telemetryHeight = latestH;
            localStorage.setItem('nedshell_terminal_settings', JSON.stringify(parsed));
          }
        } catch {
          // ignore storage errors
        }
        window.dispatchEvent(new Event('resize'));
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    };

    const [searchOpen, setSearchOpen] = useState(false);
    const [searchQuery, setSearchQuery] = useState('');
    const [caseSensitive, setCaseSensitive] = useState(false);
    const [useRegex, setUseRegex] = useState(false);

    const openSearchBar = () => {
      setSearchOpen(true);
      requestAnimationFrame(() => {
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      });
    };

    const closeSearchBar = () => {
      setSearchOpen(false);
      searchAddonRef.current?.clearDecorations();
      termRef.current?.focus();
    };

    useImperativeHandle(ref, () => ({
      toggleTmuxBar: () => setTmuxBarOpen((v) => !v),
      sendRaw: (data: string) => {
      if (sendInputRef.current) {
        sendInputRef.current(data);
      } else if (wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(encoderRef.current.encode(data));
      }
    },
      pasteText: (data: string) => {
        if (!data) return;
        const t = termRef.current;
        if (t) {
          if (t.hasSelection()) t.clearSelection();
          t.paste(data);
          t.focus();
        }
      },
      focus: () => {
        termRef.current?.focus();
      },
      openSearch: openSearchBar,
    startRecording: () => {
      const t = termInstanceRef.current;
      recorderRef.current.start(
        t?.cols ?? 80,
        t?.rows ?? 24,
        (sessionLabel || 'NedShell Session'),
        sessionSubtitle || ''
      );
      emitRecordingState();
    },
    stopRecording: () => {
      if (recorderRef.current.isRecording) {
        recorderRef.current.stop();
        if (recorderRef.current.hasData()) {
          void api
            .saveRecording({
              title: recorderRef.current.getTitle(),
              subtitle: recorderRef.current.getSubtitle(),
              session_id: sessionId,
              cast_data: recorderRef.current.toCast(),
              duration_sec: recorderRef.current.getDurationSec(),
              event_count: recorderRef.current.getEventCount(),
            })
            .catch(() => {});
        }
      }
      emitRecordingState();
    },
    toggleRecording: () => {
      if (recorderRef.current.isRecording) {
        recorderRef.current.stop();
        if (recorderRef.current.hasData()) {
          void api
            .saveRecording({
              title: recorderRef.current.getTitle(),
              subtitle: recorderRef.current.getSubtitle(),
              session_id: sessionId,
              cast_data: recorderRef.current.toCast(),
              duration_sec: recorderRef.current.getDurationSec(),
              event_count: recorderRef.current.getEventCount(),
            })
            .then(() => {
              onNotify?.('Recording saved to Session Replay History');
            })
            .catch(() => {});
        }
      } else {
        const t = termInstanceRef.current;
        recorderRef.current.start(
          t?.cols ?? 80,
          t?.rows ?? 24,
          sessionLabel || 'NedShell Session',
          sessionSubtitle || ''
        );
      }
      emitRecordingState();
    },
    downloadCast: () => {
      void recorderRef.current.downloadCast().then((saved) => {
        onNotify?.(`Saved .cast to ${saved}`);
      });
    },
    downloadLog: () => {
      void recorderRef.current.downloadLog().then((saved) => {
        onNotify?.(`Saved .log to ${saved}`);
      });
    },
    reconnect: triggerReconnect,
    getCastData: () => {
      return recorderRef.current.hasData() ? recorderRef.current.toCast() : null;
    },
  }));

    // nedshell-enter-reconnect
    const disconnectedRef = useRef(false);
    disconnectedRef.current = disconnected || Boolean(disconnectedMsg);

    useEffect(() => {
      if (!disconnected && !disconnectedMsg) return;
      if (!isVisible) return;
      const onWinKeyDown = (e: KeyboardEvent) => {
        if (e.key !== "Enter" || e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
        if (!isFocusedRef.current) return;
        const target = e.target as HTMLElement | null;
        if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT")) {
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        triggerReconnect();
      };
      window.addEventListener("keydown", onWinKeyDown, true);
      return () => window.removeEventListener("keydown", onWinKeyDown, true);
    }, [disconnected, disconnectedMsg, isVisible]);

    const fetchTelemetry = useCallback(async (overrideMount?: string) => {
      try {
        const m = overrideMount !== undefined ? overrideMount : customDiskMount;
        const res = await api.getTelemetry(sessionId, m || undefined);
        setTelemetry(res);
      } catch {
        // Ignore transient polling errors
      }
    }, [sessionId, customDiskMount]);

    useEffect(() => {
      if (!isVisible || !telemetryEnabled || !connected || disconnected) {
        return;
      }
      fetchTelemetry();
      const timer = setInterval(fetchTelemetry, 5000);
      return () => clearInterval(timer);
    }, [isVisible, telemetryEnabled, connected, disconnected, fetchTelemetry]);

    const [clipboardHint, setClipboardHint] = useState<string | null>(null);
  const [quickPasteOpen, setQuickPasteOpen] = useState(false);
  const quickPasteInputRef = useRef<HTMLInputElement | null>(null);
    const clipboardHintTimerRef = useRef<number | null>(null);
  const sendInputRef = useRef<((data: string) => void) | null>(null);
    const lastCopiedRef = useRef<string>('');

    const flashClipboardHint = useCallback((label: string) => {
      setClipboardHint(label);
      if (clipboardHintTimerRef.current !== null) {
        window.clearTimeout(clipboardHintTimerRef.current);
      }
      clipboardHintTimerRef.current = window.setTimeout(() => {
        setClipboardHint(null);
        clipboardHintTimerRef.current = null;
      }, 1200);
    }, []);

    useEffect(() => {
      return () => {
        if (clipboardHintTimerRef.current !== null) {
          window.clearTimeout(clipboardHintTimerRef.current);
        }
      };
    }, []);

    useEffect(() => {
      if (!containerRef.current) return;
      setDisconnected(false);
      setConnected(false);

      const initCfg = initialSettingsRef.current;
      const preset = TERMINAL_THEMES[initCfg.theme] ?? TERMINAL_THEMES['deep-slate'];

      const term = new Terminal({
        scrollback: 50000,
        cursorBlink: initCfg.cursorBlink,
        cursorStyle: initCfg.cursorStyle,
        fontFamily: resolveTerminalFontFamily(initCfg.fontFamily),
        fontSize: initCfg.fontSize,
        lineHeight: 1.2,
        theme: preset.theme,
      });
    termInstanceRef.current = term;
    const origWrite = term.write.bind(term);
    term.write = ((data: string | Uint8Array, callback?: () => void) => {
      if (recorderRef.current.isRecording) {
        if (typeof data === 'string') {
          recorderRef.current.recordOutput(data);
        } else if (data instanceof Uint8Array) {
          recorderRef.current.recordOutput(new TextDecoder().decode(data));
        }
      }
      return origWrite(data, callback);
    }) as typeof term.write;


      const fitAddon = new FitAddon();
      const searchAddon = new SearchAddon();
      term.loadAddon(fitAddon);
      term.loadAddon(searchAddon);
      term.loadAddon(new WebLinksAddon());
      term.open(containerRef.current);
      // Use xterm.js v6 native DOM renderer to prevent WebGL glyph atlas corruption across tabs
    term.onBell(() => {
      const cfg = alertSettingsRef.current;
      if (!cfg?.enabled || !cfg.bellEnabled) return;
      if (isVisibleRef.current && isFocusedRef.current) return;
      const now = Date.now();
      if (now - lastAlertAtRef.current < 2500) return;
      lastAlertAtRef.current = now;
      onBackgroundAlertRef.current?.({
        kind: "bell",
        detail: "Terminal bell (\a) triggered",
      });
    });
      fitAddon.fit();

      fitRef.current = fitAddon;
      searchAddonRef.current = searchAddon;
      termRef.current = term;

      const copyTextToClipboard = async (text: string): Promise<boolean> => {
        if (!text) return false;
        recordLocalClipboardHistory(text);
        void api.writeClipboard(text).catch(() => {});
        try {
          if (navigator.clipboard && window.isSecureContext) {
            await navigator.clipboard.writeText(text);
            return true;
          }
        } catch {
          // Fall through to execCommand fallback
        }
        try {
          const ta = document.createElement('textarea');
          ta.value = text;
          ta.setAttribute('readonly', '');
          ta.style.position = 'fixed';
          ta.style.left = '-9999px';
          ta.style.top = '0';
          document.body.appendChild(ta);
          ta.select();
          const ok = document.execCommand('copy');
          document.body.removeChild(ta);
          return ok;
        } catch {
          return false;
        }
      };

      const pasteFromClipboard = async () => {
        const applyPastedText = (text: string) => {
          lastCopiedRef.current = text;
          recordLocalClipboardHistory(text);
          if (term.hasSelection()) {
            term.clearSelection();
          }
          term.paste(text);
          term.focus();
          flashClipboardHint('Pasted');
        };

        // 1. Try browser/WebView clipboard immediately while transient user gesture is active
        try {
          if (navigator.clipboard?.readText) {
            const browserText = await navigator.clipboard.readText();
            if (browserText && browserText.length > 0) {
              applyPastedText(browserText);
              return;
            }
          }
        } catch {
          // Fall through to native OS pasteboard bridge
        }

        // 2. Native OS pasteboard bridge (pbpaste / wl-paste / xclip / xsel / python3 tk)
        try {
          const res = await api.readClipboard();
          if (res && typeof res.text === 'string' && res.text.length > 0) {
            applyPastedText(res.text);
            return;
          }
        } catch {
          // Fall through to execCommand fallback
        }

        // 3. Hidden textarea + execCommand("paste")
        try {
          const ta = document.createElement('textarea');
          ta.setAttribute('spellcheck', 'false');
          ta.setAttribute('autocorrect', 'off');
          ta.style.position = 'fixed';
          ta.style.left = '-9999px';
          ta.style.top = '0';
          ta.style.opacity = '0';
          document.body.appendChild(ta);
          ta.focus();
          const ok = document.execCommand('paste');
          const pastedVal = ta.value;
          document.body.removeChild(ta);
          if (ok && pastedVal) {
            applyPastedText(pastedVal);
            return;
          }
        } catch {
          // Ignore execCommand restriction
        }

        // 4. Last selection copied inside NedShell
        if (lastCopiedRef.current) {
          if (term.hasSelection()) {
            term.clearSelection();
          }
          term.paste(lastCopiedRef.current);
          term.focus();
          flashClipboardHint('Pasted selection');
        } else {
          flashClipboardHint('Clipboard empty');
        }
      };

      term.attachCustomKeyEventHandler((ev) => {
        if (
          !ev.ctrlKey &&
          !ev.altKey &&
          !ev.metaKey &&
          (ev.code === 'KeyF' || ev.key === 'f' || ev.key === 'F')
        ) {
          return true;
        }
        const sc = shortcutsRef.current;
        const jumpMod = tabJumpModRef.current;

        // Intercept workspace-level & font-zoom shortcuts so xterm never leaks escape sequences
        const workspaceBindings = [
          sc.nextTab,
          sc.prevTab,
          sc.newTab,
          sc.closeTab,
          sc.commandPalette,
          sc.toggleSidebar,
          sc.toggleBroadcast,
          sc.clipboardHistory,
          sc.shortcutsModal,
          sc.fontZoomIn,
          sc.fontZoomOut,
          sc.fontZoomReset,
          sc.appZoomIn,
          sc.appZoomOut,
          sc.appZoomReset,
        ];
        if (workspaceBindings.some((b) => matchesShortcut(ev, b))) {
          return false;
        }
        if ((ev.ctrlKey || ev.metaKey) && !ev.altKey) {
          if (
            ev.code === 'Equal' ||
            ev.code === 'Minus' ||
            ev.code === 'NumpadAdd' ||
            ev.code === 'NumpadSubtract' ||
            ev.key === '+' ||
            ev.key === '=' ||
            ev.key === '*' ||
            ev.key === '+' ||
            ev.key === '=' ||
            ev.key === '-' ||
            ev.key === '_' ||
            ev.key === ')' ||
            ev.code === 'Digit0' ||
            ev.code === 'Numpad0'
          ) {
            return false;
          }
        }

        // Direct tab jump (1..9)
        if (/^Digit[1-9]$/.test(ev.code) && !ev.shiftKey && !ev.metaKey) {
          if (jumpMod === 'alt' && ev.altKey && !ev.ctrlKey) return false;
          if (jumpMod === 'ctrl+alt' && ev.altKey && ev.ctrlKey) return false;
        }

        if (ev.type === 'keydown' && ev.key === 'Enter' && disconnectedRef.current) {
          ev.preventDefault();
          triggerReconnect();
          return false;
        }
        if (ev.type === 'keydown' && matchesShortcut(ev, sc.terminalSearch)) {
          ev.preventDefault();
          openSearchBar();
          return false;
        }
        if (ev.type === 'keydown' && matchesShortcut(ev, sc.terminalCopy)) {
          if (term.hasSelection()) {
            const selected = term.getSelection();
            if (selected) {
              lastCopiedRef.current = selected;
              void copyTextToClipboard(selected).then((ok) => {
                if (ok) flashClipboardHint('Copied');
              });
            }
          }
          return false;
        }
        if (ev.type === 'keydown' && matchesShortcut(ev, sc.terminalPaste)) {
          ev.preventDefault();
          void pasteFromClipboard();
          return false;
        }
        if (ev.type === 'keydown') {
          const sendSeq = (seq: string) => {
            if (ws.readyState === WebSocket.OPEN) {
              ws.send(encoderRef.current.encode(seq));
            }
            if (broadcastRef.current && !broadcastMutedRef.current && onBroadcastRef.current) {
              onBroadcastRef.current(seq);
            }
          };

          // Home / End line start & end (macOS WKWebView & Linux)
          if (ev.key === 'Home' && !ev.ctrlKey && !ev.altKey && !ev.metaKey) {
            ev.preventDefault();
            sendSeq('\x1b[H');
            return false;
          }
          if (ev.key === 'End' && !ev.ctrlKey && !ev.altKey && !ev.metaKey) {
            ev.preventDefault();
            sendSeq('\x1b[F');
            return false;
          }

          // Option + Left/Right (word-by-word navigation on macOS & Linux)
          if (ev.altKey && !ev.ctrlKey && !ev.metaKey && !ev.shiftKey && ev.key === 'ArrowLeft') {
            ev.preventDefault();
            sendSeq('\x1bb');
            return false;
          }
          if (ev.altKey && !ev.ctrlKey && !ev.metaKey && !ev.shiftKey && ev.key === 'ArrowRight') {
            ev.preventDefault();
            sendSeq('\x1bf');
            return false;
          }

          // Cmd + Left/Right (beginning / end of command line on macOS)
          if (ev.metaKey && !ev.ctrlKey && !ev.altKey && !ev.shiftKey && ev.key === 'ArrowLeft') {
            ev.preventDefault();
            sendSeq('\x01');
            return false;
          }
          if (ev.metaKey && !ev.ctrlKey && !ev.altKey && !ev.shiftKey && ev.key === 'ArrowRight') {
            ev.preventDefault();
            sendSeq('\x05');
            return false;
          }
        }

        if (matchesShortcut(ev, sc.deleteWordBackward)) {
          if (ev.type === 'keydown') {
            ev.preventDefault();
            if (ws.readyState === WebSocket.OPEN) {
              ws.send(encoderRef.current.encode('\x17'));
            }
            if (broadcastRef.current && !broadcastMutedRef.current && onBroadcastRef.current) {
              onBroadcastRef.current('\x17');
            }
          }
          return false;
        }
        return true;
      });

      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsPath =
        sessionId === '__host__'
          ? '/api/ws/host'
          : sessionId === '__local__'
          ? '/api/ws/local'
          : `/api/ws/ssh/${encodeURIComponent(sessionId)}`;
      setConnLogs([]);
      setConnError(null);
      setShowConnLogs(false);
      let lastConnError: string | null = null;
      let shellReady = false;
      const ws = new WebSocket(`${proto}//${window.location.host}${wsPath}`);
      ws.binaryType = 'arraybuffer';
      wsRef.current = ws;

      const sendResize = () => {
        if (!containerRef.current || containerRef.current.offsetParent === null) return;
        fitAddon.fit();
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'resize', cols: term.cols, rows: term.rows }));
        }
      };

      ws.onopen = () => {
      setDisconnectedMsg(null);
        setDisconnected(false);
        setConnected(true);
        sendResize();
        term.focus();
      };

      ws.onmessage = (event) => {
      if (typeof event.data === "string") {
        if (event.data.startsWith("{")) {
          try {
            const ctrl = JSON.parse(event.data) as {
              type?: string;
              ts?: string;
              level?: 'info' | 'ok' | 'warn' | 'error';
              message?: string;
            };
            if (ctrl.type === 'conn_log') {
              setConnLogs((prev) => [
                ...prev.slice(-199),
                {
                  ts: ctrl.ts || new Date().toLocaleTimeString(),
                  level: ctrl.level || 'info',
                  message: ctrl.message || '',
                },
              ]);
              return;
            }
            if (ctrl.type === 'conn_error') {
              const errMsg = ctrl.message || 'SSH connection failed';
              lastConnError = errMsg;
              setConnError(errMsg);
              setShowConnLogs(true);
              if (/unable to authenticate|permission denied|no authentication|credential|parse private key/i.test(errMsg)) {
                setNeedsVaultChange(true);
              }
              return;
            }
            if (ctrl.type === 'conn_ready') {
              shellReady = true;
              return;
            }
          } catch {
            // Non-JSON text payload; continue to pattern alert matching
          }
        }
        const cfg = alertSettingsRef.current;
        if (
          cfg?.enabled &&
          cfg.patternEnabled &&
          cfg.patterns.length > 0 &&
          !(isVisibleRef.current && isFocusedRef.current)
        ) {
          const cleanChunk = stripAnsiForMatch(event.data);
          const combined = (alertTailRef.current + cleanChunk).slice(-600);
          alertTailRef.current = combined.slice(-120);
          const matched = cfg.patterns.find((pat: string) => pat && combined.includes(pat));
          if (matched) {
            const now = Date.now();
            if (now - lastAlertAtRef.current >= 4000) {
              lastAlertAtRef.current = now;
              const lines = cleanChunk
                .split(/\r?\n/)
                .map((l) => l.trim())
                .filter(Boolean);
              const snippet = lines.find((l) => l.includes(matched)) || matched;
              onBackgroundAlertRef.current?.({
                kind: "pattern",
                detail: snippet.slice(0, 90),
              });
            }
          }
        }
      }
        if (event.data instanceof ArrayBuffer) {
          term.write(new Uint8Array(event.data));
        }
      };

      // PTY-safe streaming paste: 256 B / 15 ms (~17 KiB/s) stays safely below
      // macOS (1 KiB) and Linux (4 KiB) kernel TTY input buffers for unlimited-line pastes.
      const MAX_WS_CHUNK_BYTES = 256;
      const WS_BUFFER_HIGH_WATER = 32 * 1024;
      const CHUNK_PACE_MS = 15;
      const PROGRESS_HINT_THRESHOLD = 4096;
      const pendingInputChunks: Uint8Array<ArrayBuffer>[] = [];
      let inputDrainTimer: number | null = null;
      let activeBracketedPaste = false;
      let pasteTotalBytes = 0;
      let pasteSentBytes = 0;
      let lastPasteHintAt = 0;

      const formatKB = (n: number) => (n >= 1024 ? `${(n / 1024).toFixed(1)} KB` : `${n} B`);

      const clearPendingInput = () => {
        pendingInputChunks.length = 0;
        activeBracketedPaste = false;
        pasteTotalBytes = 0;
        pasteSentBytes = 0;
        lastPasteHintAt = 0;
        if (inputDrainTimer !== null) {
          window.clearTimeout(inputDrainTimer);
          inputDrainTimer = null;
        }
      };

      const updatePasteProgress = (done: boolean) => {
        if (pasteTotalBytes < PROGRESS_HINT_THRESHOLD) return;
        const now = Date.now();
        if (done) {
          flashClipboardHint(`Pasted ${formatKB(pasteTotalBytes)}`);
          pasteTotalBytes = 0;
          pasteSentBytes = 0;
          lastPasteHintAt = 0;
          return;
        }
        if (now - lastPasteHintAt >= 180) {
          lastPasteHintAt = now;
          const pct = Math.min(99, Math.round((pasteSentBytes / pasteTotalBytes) * 100));
          flashClipboardHint(
            `Pasting ${pct}% (${formatKB(pasteSentBytes)} / ${formatKB(pasteTotalBytes)}) • Ctrl+C to cancel`
          );
        }
      };

      const scheduleInputDrain = () => {
        if (inputDrainTimer !== null) return;
        inputDrainTimer = window.setTimeout(() => {
          inputDrainTimer = null;
          if (ws.readyState !== WebSocket.OPEN) {
            clearPendingInput();
            return;
          }
          if (ws.bufferedAmount > WS_BUFFER_HIGH_WATER) {
            scheduleInputDrain();
            return;
          }
          const next = pendingInputChunks.shift();
          if (next) {
            ws.send(next);
            pasteSentBytes += next.length;
          }
          if (pendingInputChunks.length > 0) {
            updatePasteProgress(false);
            scheduleInputDrain();
          } else {
            activeBracketedPaste = false;
            updatePasteProgress(true);
          }
        }, CHUNK_PACE_MS);
      };

      const sendTerminalInput = (data: string) => {
        if (ws.readyState !== WebSocket.OPEN || !data) return;

        // Allow Ctrl+C to immediately cancel an in-progress large paste
        if (data === '\x03' && pendingInputChunks.length > 0) {
          const wasBracketed = activeBracketedPaste;
          clearPendingInput();
          if (wasBracketed) {
            ws.send(encoderRef.current.encode('\x1b[201~'));
          }
          ws.send(encoderRef.current.encode('\x03'));
          flashClipboardHint('Paste cancelled');
          return;
        }

        const bytes = encoderRef.current.encode(data);
        if (
          bytes.length <= MAX_WS_CHUNK_BYTES &&
          pendingInputChunks.length === 0 &&
          ws.bufferedAmount <= WS_BUFFER_HIGH_WATER
        ) {
          ws.send(bytes);
          return;
        }

        if (data.startsWith('\x1b[200~')) {
          activeBracketedPaste = true;
        }
        pasteTotalBytes += bytes.length;

        for (let offset = 0; offset < bytes.length; ) {
          let end = Math.min(offset + MAX_WS_CHUNK_BYTES, bytes.length);
          if (end < bytes.length) {
            // 1. Avoid splitting inside a multi-byte UTF-8 sequence
            while (end > offset && (bytes[end] & 0xc0) === 0x80) {
              end--;
            }
            // 2. Avoid splitting inside an ANSI / bracketed-paste escape sequence
            const escMin = Math.max(offset + 1, end - 8);
            for (let i = end - 1; i >= escMin; i--) {
              if (bytes[i] === 0x1b) {
                end = i;
                break;
              }
            }
            // 3. Prefer splitting on a clean newline boundary when near the chunk end
            const nlMin = Math.max(offset + 64, end - 64);
            for (let i = end - 1; i >= nlMin; i--) {
              if (bytes[i] === 0x0d || bytes[i] === 0x0a) {
                end = i + 1;
                break;
              }
            }
            if (end <= offset) {
              end = Math.min(offset + MAX_WS_CHUNK_BYTES, bytes.length);
            }
          }
          pendingInputChunks.push(bytes.slice(offset, end));
          offset = end;
        }

        if (inputDrainTimer === null && ws.bufferedAmount <= WS_BUFFER_HIGH_WATER) {
          const first = pendingInputChunks.shift();
          if (first) {
            ws.send(first);
            pasteSentBytes += first.length;
          }
        }
        if (pendingInputChunks.length > 0) {
          updatePasteProgress(false);
          scheduleInputDrain();
        } else {
          activeBracketedPaste = false;
          updatePasteProgress(true);
        }
      };

      sendInputRef.current = sendTerminalInput;

      ws.onclose = (ev) => {
        clearPendingInput();
        if (sendInputRef.current === sendTerminalInput) {
          sendInputRef.current = null;
        }
        const isLocal = sessionId === '__local__' || sessionId === '__host__';
        if (!isLocal && !shellReady && !lastConnError) {
          const fallback = `WebSocket closed before shell started (code ${ev.code}${ev.reason ? `: ${ev.reason}` : ''})`;
          lastConnError = fallback;
          setConnError(fallback);
          setShowConnLogs(true);
          setConnLogs((prev) => [
            ...prev.slice(-199),
            { ts: new Date().toLocaleTimeString(), level: 'error', message: fallback },
          ]);
        }
        setDisconnectedMsg(
          sessionId === '__host__'
            ? 'Localhost terminal disconnected'
            : sessionId === '__local__'
            ? 'Local terminal exited'
            : lastConnError
            ? 'SSH connection failed'
            : 'SSH session disconnected'
        );
        term.write(isLocal ? '\r\n\x1b[33m[Local session exited]\x1b[0m\r\n' : '\r\n\x1b[33m[SSH connection closed]\x1b[0m\r\n');
        setConnected(false);
        setDisconnected(true);
      };

      const onDataDispose = term.onData((data) => {
        if (broadcastRef.current && !broadcastMutedRef.current && onBroadcastRef.current) {
          onBroadcastRef.current(data);
          return;
        }
        sendTerminalInput(data);
      });

      const containerEl = containerRef.current;

      const handleMouseUp = (ev: MouseEvent) => {
        if (ev.button !== 0) return;
        window.setTimeout(() => {
          if (!term.hasSelection()) return;
          const selected = term.getSelection();
          if (!selected) return;
          lastCopiedRef.current = selected;
          void copyTextToClipboard(selected).then((ok) => {
            if (ok) {
              flashClipboardHint('Copied');
            }
          });
        }, 0);
      };

      const handleContextMenu = (ev: MouseEvent) => {
        if (ev.shiftKey) return;
        ev.preventDefault();
        ev.stopPropagation();
        void pasteFromClipboard();
      };

      containerEl.addEventListener('mouseup', handleMouseUp);
      containerEl.addEventListener('contextmenu', handleContextMenu);

      let resizeRafId = 0;
      let lastObservedW = 0;
      let lastObservedH = 0;
      let lastSentCols = term.cols;
      let lastSentRows = term.rows;
      let wsResizeTimer: ReturnType<typeof setTimeout> | null = null;

      const scheduleResize = () => {
        if (resizeRafId) return;
        resizeRafId = requestAnimationFrame(() => {
          resizeRafId = 0;
          const el = containerRef.current;
          if (!el || el.offsetParent === null) return;
          const w = el.clientWidth;
          const h = el.clientHeight;
          if (w <= 0 || h <= 0 || (w === lastObservedW && h === lastObservedH)) return;
          lastObservedW = w;
          lastObservedH = h;
          fitAddon.fit();
          if (term.cols === lastSentCols && term.rows === lastSentRows) return;
          lastSentCols = term.cols;
          lastSentRows = term.rows;
          if (wsResizeTimer) clearTimeout(wsResizeTimer);
          wsResizeTimer = setTimeout(() => {
            wsResizeTimer = null;
            if (ws.readyState === WebSocket.OPEN) {
              ws.send(JSON.stringify({ type: 'resize', cols: term.cols, rows: term.rows }));
            }
          }, 45);
        });
      };

      const resizeObserver = new ResizeObserver(() => scheduleResize());
      resizeObserver.observe(containerEl);

      return () => {
        if (resizeRafId) cancelAnimationFrame(resizeRafId);
        if (wsResizeTimer) clearTimeout(wsResizeTimer);
        containerEl.removeEventListener('mouseup', handleMouseUp);
        containerEl.removeEventListener('contextmenu', handleContextMenu);
        resizeObserver.disconnect();
        if (sendInputRef.current === sendTerminalInput) {
          sendInputRef.current = null;
        }
        clearPendingInput();
        onDataDispose.dispose();
        ws.close();
        term.dispose();
      };
    }, [sessionId, attempt, connectSeq]);

    const prevTermOptsRef = useRef<{
      theme: string;
      fontFamily: string;
      fontSize: number;
      cursorStyle: string;
      cursorBlink: boolean;
      appZoom: number;
    } | null>(null);

    // Apply live theme, font, and cursor updates without reconnecting (diff-only + RAF-coalesced)
    useEffect(() => {
      const term = termRef.current;
      const fitAddon = fitRef.current;
      if (!term || !fitAddon || !isVisible) return;

      const prev = prevTermOptsRef.current;
      const themeChanged = !prev || prev.theme !== settings.theme;
      const fontFamilyChanged = !prev || prev.fontFamily !== settings.fontFamily;
      const fontSizeChanged = !prev || prev.fontSize !== settings.fontSize;
      const cursorStyleChanged = !prev || prev.cursorStyle !== settings.cursorStyle;
      const cursorBlinkChanged = !prev || prev.cursorBlink !== settings.cursorBlink;
      const appZoomChanged = !prev || prev.appZoom !== settings.appZoom;

      prevTermOptsRef.current = {
        theme: settings.theme,
        fontFamily: settings.fontFamily,
        fontSize: settings.fontSize,
        cursorStyle: settings.cursorStyle,
        cursorBlink: settings.cursorBlink,
        appZoom: settings.appZoom,
      };

      if (
        !themeChanged &&
        !fontFamilyChanged &&
        !fontSizeChanged &&
        !cursorStyleChanged &&
        !cursorBlinkChanged &&
        !appZoomChanged
      ) {
        return;
      }

      const resolvedFont = resolveTerminalFontFamily(settings.fontFamily);
      if (themeChanged) {
        const preset = TERMINAL_THEMES[settings.theme] ?? TERMINAL_THEMES['deep-slate'];
        term.options.theme = preset.theme;
      }
      if (fontFamilyChanged) {
        term.options.fontFamily = resolvedFont;
      }
      if (fontSizeChanged) {
        term.options.fontSize = settings.fontSize;
      }
      if (cursorStyleChanged) {
        term.options.cursorStyle = settings.cursorStyle;
      }
      if (cursorBlinkChanged) {
        term.options.cursorBlink = settings.cursorBlink;
      }

      if (!fontFamilyChanged && !fontSizeChanged && !appZoomChanged && !themeChanged) {
        return;
      }

      let cancelled = false;
      let rafId = 0;
      let wsTimer: ReturnType<typeof setTimeout> | null = null;

      const scheduleFit = (clearAtlas: boolean) => {
        if (rafId) cancelAnimationFrame(rafId);
        rafId = requestAnimationFrame(() => {
          rafId = 0;
          if (cancelled) return;
          if (
            clearAtlas &&
            typeof (term as unknown as { clearTextureAtlas?: () => void }).clearTextureAtlas === 'function'
          ) {
            (term as unknown as { clearTextureAtlas: () => void }).clearTextureAtlas();
          }
          if (containerRef.current && containerRef.current.offsetParent !== null) {
            const prevCols = term.cols;
            const prevRows = term.rows;
            fitAddon.fit();
            if (term.cols !== prevCols || term.rows !== prevRows) {
              if (wsTimer) clearTimeout(wsTimer);
              wsTimer = setTimeout(() => {
                wsTimer = null;
                if (!cancelled && wsRef.current?.readyState === WebSocket.OPEN) {
                  wsRef.current.send(
                    JSON.stringify({ type: 'resize', cols: term.cols, rows: term.rows })
                  );
                }
              }, 45);
            }
          }
        });
      };

      scheduleFit(fontFamilyChanged || themeChanged);

      if (fontFamilyChanged && typeof document !== 'undefined' && 'fonts' in document) {
        document.fonts
          .load(`${settings.fontSize}px ${resolvedFont}`)
          .then(() => {
            if (!cancelled) scheduleFit(true);
          })
          .catch(() => {});
      }

      return () => {
        cancelled = true;
        if (rafId) cancelAnimationFrame(rafId);
        if (wsTimer) clearTimeout(wsTimer);
      };
    }, [
      settings.theme,
      settings.fontFamily,
      settings.fontSize,
      settings.cursorStyle,
      settings.cursorBlink,
      settings.appZoom,
      isVisible,
    ]);

    // Refit PTY dimensions whenever visibility or telemetry footer changes
    useEffect(() => {
      if (isVisible && fitRef.current && termRef.current) {
        requestAnimationFrame(() => {
          if (!fitRef.current || !termRef.current) return;
          fitRef.current.fit();
          termRef.current.refresh(0, termRef.current.rows - 1);
          if (wsRef.current?.readyState === WebSocket.OPEN) {
            wsRef.current.send(
              JSON.stringify({
                type: 'resize',
                cols: termRef.current.cols,
                rows: termRef.current.rows,
              })
            );
          }
        });
      }
    }, [isVisible, telemetryEnabled]);

    // Focus xterm instance when this pane becomes the active focus
    useEffect(() => {
      if (isVisible && isFocused && termRef.current) {
        termRef.current.focus();
      }
    }, [isVisible, isFocused]);

    // Run incremental search
    useEffect(() => {
      if (!searchOpen || !searchAddonRef.current) return;
      if (!searchQuery) {
        searchAddonRef.current.clearDecorations();
        return;
      }
      searchAddonRef.current.findNext(searchQuery, {
        caseSensitive,
        regex: useRegex,
        incremental: true,
      });
    }, [searchOpen, searchQuery, caseSensitive, useRegex]);

    const runFind = (direction: 'next' | 'prev') => {
      if (!searchQuery || !searchAddonRef.current) return;
      const opts = { caseSensitive, regex: useRegex };
      if (direction === 'next') {
        searchAddonRef.current.findNext(searchQuery, opts);
      } else {
        searchAddonRef.current.findPrevious(searchQuery, opts);
      }
    };

    const themeBg = (TERMINAL_THEMES[settings.theme] ?? TERMINAL_THEMES['deep-slate']).theme.background;

  const sendLocalRaw = (raw: string) => {
    if (sendInputRef.current) {
      sendInputRef.current(raw);
    } else if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(encoderRef.current.encode(raw));
    }
  };

  return (
      <div
        onMouseDown={() => onFocusPane?.()}
        className={
          isVisible
            ? `flex min-h-0 min-w-0 flex-col overflow-hidden ${
                splitMode
                  ? isFocused
                    ? 'ring-1 ring-inset ring-indigo-500/70'
                    : 'ring-1 ring-inset ring-slate-800/90'
                  : ''
              }`
            : 'hidden'
        }
        style={isVisible ? { backgroundColor: themeBg, ...paneStyle } : undefined}
      >
        {/* Compact Pane Header shown during Split Mode */}
        {splitMode && (
          <div
            className={`flex h-7 shrink-0 items-center justify-between border-b px-2.5 text-[11px] select-none ${
              isFocused
                ? 'border-indigo-500/40 bg-slate-900/95 text-slate-200'
                : 'border-slate-800 bg-slate-950/90 text-slate-400'
            }`}
          >
            <div className="flex items-center gap-2 min-w-0">
              <span
                className={`h-2 w-2 rounded-full shrink-0 ${
                  disconnected
                    ? 'bg-rose-400'
                    : isFocused
                    ? 'bg-cyan-400'
                    : 'bg-emerald-500/70'
                }`}
              />
              <span className="font-semibold truncate">{sessionLabel || sessionId}</span>
              {sessionSubtitle && (
                <span className="font-mono text-[10px] text-slate-500 truncate">
                  {sessionSubtitle}
                </span>
              )}
            </div>

            <div className="flex items-center gap-1 shrink-0">
              {broadcastMode && onToggleBroadcastMute && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleBroadcastMute();
                  }}
                  className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-semibold transition-colors ${
                    broadcastMuted
                      ? 'border-slate-700 bg-slate-800/90 text-slate-400 hover:border-amber-500/40 hover:text-amber-300'
                      : 'border-amber-500/45 bg-amber-500/15 text-amber-300 hover:bg-amber-500/25'
                  }`}
                  title={
                    broadcastMuted
                      ? 'Broadcast Muted for this pane — Click to include in broadcast'
                      : 'Receiving Broadcast Input — Click to mute this pane'
                  }
                >
                  <Radio className="h-2.5 w-2.5" />
                  <span>{broadcastMuted ? 'Muted' : 'Live'}</span>
                </button>
              )}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  openSearchBar();
                }}
                className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
                title="Find in pane (Ctrl+Shift+F)"
              >
                <Search className="h-3 w-3" />
              </button>
              {onMaximizePane && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onMaximizePane();
                  }}
                  className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-cyan-300"
                  title="Maximize this pane (Single view)"
                >
                  <Maximize2 className="h-3 w-3" />
                </button>
              )}
              {onRemovePane && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onRemovePane();
                  }}
                  className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-rose-400"
                  title="Remove pane from split view"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>
          </div>
        )}

        {/* Floating In-Terminal Search Bar */}
        {searchOpen && (
          <div
            className={`absolute right-3 ${
              splitMode ? 'top-9' : 'top-3'
            } z-30 flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900/95 px-2.5 py-1.5 text-xs shadow-xl backdrop-blur`}
          >
            <Search className="h-3.5 w-3.5 text-slate-400 shrink-0" />
            <input
              ref={searchInputRef}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.preventDefault();
                  closeSearchBar();
                } else if (e.key === 'Enter') {
                  e.preventDefault();
                  runFind(e.shiftKey ? 'prev' : 'next');
                }
              }}
              placeholder="Find in terminal..."
              className="w-40 bg-transparent text-xs text-white placeholder-slate-500 focus:outline-none"
            />
            <button
              type="button"
              onClick={() => setCaseSensitive((v) => !v)}
              className={`rounded px-1.5 py-0.5 font-mono text-[11px] border ${
                caseSensitive
                  ? 'border-indigo-500 bg-indigo-500/25 text-indigo-300'
                  : 'border-transparent text-slate-400 hover:text-white'
              }`}
              title="Match Case"
            >
              Aa
            </button>
            <button
              type="button"
              onClick={() => setUseRegex((v) => !v)}
              className={`rounded px-1.5 py-0.5 font-mono text-[11px] border ${
                useRegex
                  ? 'border-indigo-500 bg-indigo-500/25 text-indigo-300'
                  : 'border-transparent text-slate-400 hover:text-white'
              }`}
              title="Use Regular Expression"
            >
              .*
            </button>
            <button
              type="button"
              onClick={() => runFind('prev')}
              className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
              title="Previous Match (Shift+Enter)"
            >
              <ChevronUp className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => runFind('next')}
              className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
              title="Next Match (Enter)"
            >
              <ChevronDown className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={closeSearchBar}
              className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
              title="Close (Esc)"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {!tmuxBarOpen && !disconnected && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setTmuxBarOpen(true);
            }}
            title="Open Graphical tmux Control Bar"
            className={`absolute right-3 ${
              splitMode ? "top-8" : "top-2"
            } z-10 rounded-md border border-slate-800/90 bg-slate-900/75 px-2 py-0.5 font-mono text-[10px] text-slate-400 opacity-70 hover:opacity-100 hover:border-emerald-500/40 hover:text-emerald-300 transition-opacity`}
          >
            tmux
          </button>
        )}

        {tmuxBarOpen && (
          <TmuxControlBar
            sessionId={sessionId}
            onSendRaw={sendLocalRaw}
            onFocusTerminal={() => termRef.current?.focus()}
            onClose={() => setTmuxBarOpen(false)}
          />
        )}

        {quickPasteOpen && (
          <div
            onMouseDown={(e) => e.stopPropagation()}
            className={`absolute right-3 ${splitMode ? 'top-9' : 'top-3'} z-30 flex items-center gap-1.5 rounded-lg border border-cyan-500/50 bg-slate-900/95 px-2.5 py-1.5 text-xs shadow-xl backdrop-blur`}
          >
            <input
              ref={quickPasteInputRef}
              type="text"
              placeholder="Press Cmd+V / Ctrl+V here to paste..."
              onPaste={(e) => {
                e.preventDefault();
                const text = e.clipboardData?.getData('text/plain') || '';
                if (text && termRef.current) {
                  lastCopiedRef.current = text;
                  if (termRef.current.hasSelection()) termRef.current.clearSelection();
                  termRef.current.paste(text);
                  flashClipboardHint('Pasted');
                }
                setQuickPasteOpen(false);
                termRef.current?.focus();
              }}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.preventDefault();
                  setQuickPasteOpen(false);
                  termRef.current?.focus();
                }
              }}
              className="w-56 rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-white placeholder-slate-400 focus:border-cyan-400 focus:outline-none"
            />
            <button
              type="button"
              onClick={() => {
                setQuickPasteOpen(false);
                termRef.current?.focus();
              }}
              className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
              title="Close (Esc)"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {clipboardHint && (
          <div
            className={`pointer-events-none absolute right-14 ${
              splitMode ? 'top-8' : 'top-2'
            } z-20 rounded-md border border-cyan-500/40 bg-slate-900/90 px-2 py-0.5 text-[10px] font-medium text-cyan-200 shadow-lg backdrop-blur`}
          >
            {clipboardHint}
          </div>
        )}

        <div ref={containerRef} className="flex-1 min-h-0 min-w-0 overflow-hidden px-2.5 pt-2 pb-2.5 box-border" />

        {/* Live Host Health Footer Bar (Themed & Resizable) */}
        {telemetryEnabled && (() => {
          const barPreset = TELEMETRY_THEMES[settings.telemetryTheme] ?? TELEMETRY_THEMES.gauges;
          const barFontPx = Math.max(10, Math.min(16, Math.round(telemetryBarHeight * 0.42)));
          const barIconPx = Math.max(12, Math.min(19, Math.round(telemetryBarHeight * 0.5)));
          return (
            <div
              onContextMenu={(e) => {
                e.preventDefault();
                e.stopPropagation();
              }}
              onClick={(e) => {
                e.stopPropagation();
                if (connected && !disconnected) fetchTelemetry();
              }}
              style={{ height: `${telemetryBarHeight}px`, fontSize: `${barFontPx}px` }}
              title="Live host telemetry (5s interval · drag top edge to resize · click to refresh)"
              className={`relative flex shrink-0 items-center justify-between px-3 font-mono select-none cursor-pointer transition-colors ${barPreset.barClass}`}
            >
              {/* Drag-Resize Handle */}
              <div
                onMouseDown={startTelemetryResize}
                onClick={(e) => e.stopPropagation()}
                title="Drag up or down to resize status bar"
                className="absolute inset-x-0 -top-1 h-2 cursor-ns-resize hover:bg-indigo-500/35 transition-colors z-10"
              />
              {!connected || disconnected ? (
                <span className={barPreset.labelClass}>Telemetry offline</span>
              ) : !telemetry ? (
                <span className={`flex items-center gap-1.5 ${barPreset.labelClass}`}>
                  <Activity style={{ width: barIconPx, height: barIconPx }} className={`animate-pulse ${barPreset.cpuIconClass}`} />
                  Probing host health...
                </span>
              ) : !telemetry.supported ? (
                <span className={`truncate ${barPreset.labelClass}`}>
                  Telemetry unavailable{telemetry.error ? `: ${telemetry.error}` : ''}
                </span>
              ) : (
                <>
                  <div className="flex items-center gap-3.5 overflow-x-auto">
                    <span className={`flex items-center gap-2 shrink-0 ${barPreset.dividerClass} ${barPreset.pillClass}`}>
                      <Cpu style={{ width: barIconPx, height: barIconPx }} className={barPreset.cpuIconClass} />
                      <span className={barPreset.labelClass}>CPU</span>
                      {renderTelemetryGauge(telemetry.cpu_percent, 'cpu', barPreset.gaugeStyle, barPreset.trackClass, telemetryBarHeight)}
                      <span className={barPreset.gaugeStyle === 'none' ? metricColor(telemetry.cpu_percent) : barPreset.valueClass}>
                        {Math.round(telemetry.cpu_percent)}%
                      </span>
                      {barPreset.gaugeStyle === 'none' && (
                        <span className={`hidden xl:inline ${barPreset.labelClass}`}>
                          ({telemetry.load_1.toFixed(2)} · {telemetry.cpu_cores}c)
                        </span>
                      )}
                    </span>

                    <span className={`flex items-center gap-2 shrink-0 ${barPreset.dividerClass} ${barPreset.pillClass}`}>
                      <MemoryStick style={{ width: barIconPx, height: barIconPx }} className={barPreset.ramIconClass} />
                      <span className={barPreset.labelClass}>RAM</span>
                      {renderTelemetryGauge(telemetry.mem_percent, 'ram', barPreset.gaugeStyle, barPreset.trackClass, telemetryBarHeight)}
                      <span className={barPreset.gaugeStyle === 'none' ? metricColor(telemetry.mem_percent) : barPreset.valueClass}>
                        {Math.round(telemetry.mem_percent)}%
                      </span>
                      {barPreset.gaugeStyle === 'none' && (
                        <span className={`hidden lg:inline ${barPreset.labelClass}`}>
                          ({formatGiB(telemetry.mem_used_bytes)}/{formatGiB(telemetry.mem_total_bytes)})
                        </span>
                      )}
                    </span>

                    <span
                      onClick={(e) => {
                        e.stopPropagation();
                        if (!editingMount) {
                          setMountDraft(customDiskMount || telemetry.disk_mount || '/');
                          setEditingMount(true);
                        }
                      }}
                      title={`Disk mount: ${telemetry.disk_mount || '/'} (click to change filesystem mount)`}
                      className={`flex items-center gap-2 shrink-0 cursor-pointer hover:opacity-90 ${barPreset.dividerClass} ${barPreset.pillClass}`}
                    >
                      <HardDrive style={{ width: barIconPx, height: barIconPx }} className={barPreset.diskIconClass} />
                      <span className={barPreset.labelClass}>
                        DISK{telemetry.disk_mount && telemetry.disk_mount !== '/' ? ` (${telemetry.disk_mount})` : ''}
                      </span>
                      {editingMount ? (
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            const nextM = mountDraft.trim() || '/';
                            setCustomDiskMount(nextM);
                            setEditingMount(false);
                            void fetchTelemetry(nextM);
                          }}
                          onClick={(e) => e.stopPropagation()}
                          className="inline-flex items-center gap-1"
                        >
                          <input
                            autoFocus
                            list={`mounts-${sessionId}`}
                            value={mountDraft}
                            onChange={(e) => setMountDraft(e.target.value)}
                            onBlur={() => setEditingMount(false)}
                            onKeyDown={(e) => {
                              if (e.key === 'Escape') {
                                e.stopPropagation();
                                setEditingMount(false);
                              }
                            }}
                            className="h-5 w-24 rounded border border-sky-500/60 bg-slate-950 px-1.5 font-mono text-[11px] text-white focus:outline-none"
                          />
                          <datalist id={`mounts-${sessionId}`}>
                            {(telemetry.disk_mounts || ['/']).map((m) => (
                              <option key={m} value={m} />
                            ))}
                          </datalist>
                        </form>
                      ) : (
                        <>
                          {renderTelemetryGauge(telemetry.disk_percent, 'disk', barPreset.gaugeStyle, barPreset.trackClass, telemetryBarHeight)}
                          <span className={barPreset.gaugeStyle === 'none' ? metricColor(telemetry.disk_percent) : barPreset.valueClass}>
                            {Math.round(telemetry.disk_percent)}%
                          </span>
                          {barPreset.gaugeStyle === 'none' && (
                            <span className={`hidden xl:inline ${barPreset.labelClass}`}>
                              ({formatGiB(telemetry.disk_used_bytes)}/{formatGiB(telemetry.disk_total_bytes)})
                            </span>
                          )}
                        </>
                      )}
                    </span>

                    {telemetry.net_supported && (
                      <span
                        className={`flex items-center gap-2 shrink-0 ${barPreset.pillClass}`}
                        title="Server Network Download (RX) / Upload (TX)"
                      >
                        <span className={`flex items-center gap-0.5 ${barPreset.rxClass}`}>
                          <ArrowDown style={{ width: barIconPx, height: barIconPx }} />
                          <span>{formatNetRate(telemetry.net_rx_bytes_per_sec)}</span>
                        </span>
                        <span className={`flex items-center gap-0.5 ${barPreset.txClass}`}>
                          <ArrowUp style={{ width: barIconPx, height: barIconPx }} />
                          <span>{formatNetRate(telemetry.net_tx_bytes_per_sec)}</span>
                        </span>
                      </span>
                    )}
                  </div>

                  <div className={`hidden sm:flex items-center gap-2 shrink-0 ${barPreset.labelClass}`}>
                    <span>up {formatUptime(telemetry.uptime_seconds)}</span>
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                  </div>
                </>
              )}
            </div>
          );
        })()}

      {disconnectedMsg && (
        <div className="absolute inset-x-0 bottom-10 z-30 flex justify-center px-4 pointer-events-none">
          <div className={`pointer-events-auto flex flex-col gap-2.5 rounded-xl border ${connError ? 'border-rose-500/45' : 'border-amber-500/40'} bg-slate-900/95 px-4 py-3 shadow-2xl shadow-black/80 backdrop-blur-md w-full max-w-3xl`}>
            <div className="flex flex-wrap items-center gap-3">
            <span className={`h-2 w-2 shrink-0 rounded-full ${connError ? 'bg-rose-400' : 'bg-amber-400'} animate-pulse`} />
            <div className="text-xs min-w-0 flex-1">
              <div className="font-semibold text-white">{disconnectedMsg}</div>
              <div className={`text-[11px] break-words ${connError ? 'text-rose-300/90' : 'text-slate-400'}`}>
                {connError
                  ? connError
                  : needsVaultChange
                  ? 'Select a different Vault key/password below and reconnect:'
                  : `${sessionLabel || 'Remote host'} closed the connection`}
              </div>
            </div>

            {sessionId !== '__host__' &&
              sessionId !== '__local__' &&
              onChangeSessionCredential && (
                <div className="flex items-center gap-1.5">
                  <KeyRound className="h-3.5 w-3.5 text-indigo-400 shrink-0" />
                  <SearchableSelect
                    size="sm"
                    value={selectedVaultId}
                    onChange={setSelectedVaultId}
                    options={[{ value: '', label: 'Default / None' }, ...credentials.map((c) => ({ value: c.id, label: c.name, sublabel: c.type === 'key' ? 'SSH Key' : 'Password' }))]}
                    placeholder="Default / None"
                    searchPlaceholder="Search Vault..."
                    className="w-52"
                  />
                  {onOpenVaultModal && (
                    <button
                      type="button"
                      onClick={onOpenVaultModal}
                      className="rounded-lg border border-slate-700 bg-slate-800 px-2 py-1.5 text-[11px] text-slate-200 hover:bg-slate-700"
                      title="Open Vault to add a new key or password"
                    >
                      + Vault
                    </button>
                  )}
                </div>
              )}

            <button
              type="button"
              disabled={savingVaultChange}
              onClick={async () => {
                if (
                  sessionId !== '__host__' &&
                  sessionId !== '__local__' &&
                  onChangeSessionCredential &&
                  selectedVaultId !== currentCredentialId
                ) {
                  setSavingVaultChange(true);
                  try {
                    await onChangeSessionCredential(sessionId, selectedVaultId);
                  } finally {
                    setSavingVaultChange(false);
                  }
                }
                setNeedsVaultChange(false);
                triggerReconnect();
              }}
              className="ml-auto flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              {selectedVaultId !== currentCredentialId ? 'Switch Vault & Reconnect' : 'Reconnect'}
              <kbd className="rounded bg-indigo-800/80 px-1 py-0.2 font-mono text-[10px]">
                Enter
              </kbd>
            </button>
            </div>

            {connLogs.length > 0 && (
              <div className="border-t border-slate-800 pt-2">
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setShowConnLogs((v) => !v)}
                    className="text-[11px] font-medium text-slate-300 hover:text-white flex items-center gap-1.5"
                  >
                    <span>{showConnLogs ? '▾' : '▸'}</span>
                    <span>Connection Log ({connLogs.length})</span>
                  </button>
                  {showConnLogs && (
                    <button
                      type="button"
                      onClick={() => {
                        const text = connLogs.map((l) => `[${l.ts}] [${l.level.toUpperCase()}] ${l.message}`).join('\n');
                        navigator.clipboard?.writeText(text).then(() => {
                          setCopiedConnLogs(true);
                          window.setTimeout(() => setCopiedConnLogs(false), 1800);
                        }).catch(() => {});
                      }}
                      className="rounded border border-slate-700 bg-slate-800/80 px-2 py-0.5 text-[10px] text-slate-300 hover:bg-slate-700 hover:text-white"
                    >
                      {copiedConnLogs ? 'Copied' : 'Copy Log'}
                    </button>
                  )}
                </div>
                {showConnLogs && (
                  <div className="mt-2 max-h-48 overflow-y-auto rounded-lg border border-slate-800 bg-slate-950/90 p-2.5 font-mono text-[11px] leading-relaxed select-text">
                    {connLogs.map((entry, idx) => (
                      <div key={idx} className="flex gap-2">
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
        </div>
      )}
    </div>
    );
  }
));
