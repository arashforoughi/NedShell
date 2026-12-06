import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type CSSProperties,
} from 'react';
import { ChevronDown, ChevronUp, Maximize2, RotateCw, Search, X } from 'lucide-react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { SearchAddon } from '@xterm/addon-search';
import { WebLinksAddon } from '@xterm/addon-web-links';
import '@xterm/xterm/css/xterm.css';
import { TERMINAL_THEMES, type TerminalSettings } from '../terminalConfig';

export interface TerminalTabHandle {
  sendRaw: (data: string) => void;
  focus: () => void;
  openSearch: () => void;
}

interface TerminalTabProps {
  sessionId: string;
  isVisible: boolean;
  isFocused: boolean;
  paneStyle?: CSSProperties;
  splitMode?: boolean;
  sessionLabel?: string;
  sessionSubtitle?: string;
  settings: TerminalSettings;
  broadcastMode?: boolean;
  onBroadcastData?: (data: string) => void;
  onFocusPane?: () => void;
  onMaximizePane?: () => void;
  onRemovePane?: () => void;
}

export const TerminalTab = forwardRef<TerminalTabHandle, TerminalTabProps>(
  function TerminalTab(
    {
      sessionId,
      isVisible,
      isFocused,
      paneStyle,
      splitMode = false,
      sessionLabel,
      sessionSubtitle,
      settings,
      broadcastMode = false,
      onBroadcastData,
      onFocusPane,
      onMaximizePane,
      onRemovePane,
    },
    ref
  ) {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const fitRef = useRef<FitAddon | null>(null);
    const searchAddonRef = useRef<SearchAddon | null>(null);
    const wsRef = useRef<WebSocket | null>(null);
    const termRef = useRef<Terminal | null>(null);
    const searchInputRef = useRef<HTMLInputElement | null>(null);
    const encoderRef = useRef(new TextEncoder());

    const initialSettingsRef = useRef(settings);
    const broadcastRef = useRef(broadcastMode);
    broadcastRef.current = broadcastMode;
    const onBroadcastRef = useRef(onBroadcastData);
    onBroadcastRef.current = onBroadcastData;

    const [disconnected, setDisconnected] = useState(false);
    const [attempt, setAttempt] = useState(0);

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
      sendRaw: (data: string) => {
        if (wsRef.current?.readyState === WebSocket.OPEN) {
          wsRef.current.send(encoderRef.current.encode(data));
        }
      },
      focus: () => {
        termRef.current?.focus();
      },
      openSearch: openSearchBar,
    }));

    useEffect(() => {
      if (!containerRef.current) return;
      setDisconnected(false);

      const initCfg = initialSettingsRef.current;
      const preset = TERMINAL_THEMES[initCfg.theme] ?? TERMINAL_THEMES['deep-slate'];

      const term = new Terminal({
        cursorBlink: initCfg.cursorBlink,
        cursorStyle: initCfg.cursorStyle,
        fontFamily: initCfg.fontFamily,
        fontSize: initCfg.fontSize,
        lineHeight: 1.2,
        theme: preset.theme,
      });

      const fitAddon = new FitAddon();
      const searchAddon = new SearchAddon();
      term.loadAddon(fitAddon);
      term.loadAddon(searchAddon);
      term.loadAddon(new WebLinksAddon());
      term.open(containerRef.current);
      fitAddon.fit();

      fitRef.current = fitAddon;
      searchAddonRef.current = searchAddon;
      termRef.current = term;

      term.attachCustomKeyEventHandler((ev) => {
        if (
          ev.type === 'keydown' &&
          (ev.ctrlKey || ev.metaKey) &&
          ev.shiftKey &&
          ev.key.toLowerCase() === 'f'
        ) {
          openSearchBar();
          return false;
        }
        return true;
      });

      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${proto}//${window.location.host}/api/ws/ssh/${sessionId}`);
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
        setDisconnected(false);
        sendResize();
        term.focus();
      };

      ws.onmessage = (event) => {
        if (event.data instanceof ArrayBuffer) {
          term.write(new Uint8Array(event.data));
        }
      };

      ws.onclose = () => {
        term.write('\r\n\x1b[33m[SSH connection closed]\x1b[0m\r\n');
        setDisconnected(true);
      };

      const onDataDispose = term.onData((data) => {
        if (broadcastRef.current && onBroadcastRef.current) {
          onBroadcastRef.current(data);
          return;
        }
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(encoderRef.current.encode(data));
        }
      });

      const resizeObserver = new ResizeObserver(() => sendResize());
      resizeObserver.observe(containerRef.current);

      return () => {
        resizeObserver.disconnect();
        onDataDispose.dispose();
        ws.close();
        term.dispose();
      };
    }, [sessionId, attempt]);

    // Apply live theme, font, and cursor updates without reconnecting
    useEffect(() => {
      const term = termRef.current;
      const fitAddon = fitRef.current;
      if (!term || !fitAddon) return;

      const preset = TERMINAL_THEMES[settings.theme] ?? TERMINAL_THEMES['deep-slate'];
      term.options.theme = preset.theme;
      term.options.fontFamily = settings.fontFamily;
      term.options.fontSize = settings.fontSize;
      term.options.cursorStyle = settings.cursorStyle;
      term.options.cursorBlink = settings.cursorBlink;

      if (containerRef.current && containerRef.current.offsetParent !== null) {
        fitAddon.fit();
        if (wsRef.current?.readyState === WebSocket.OPEN) {
          wsRef.current.send(
            JSON.stringify({ type: 'resize', cols: term.cols, rows: term.rows })
          );
        }
      }
    }, [settings]);

    // Refit PTY dimensions whenever visibility changes
    useEffect(() => {
      if (isVisible && fitRef.current && termRef.current) {
        requestAnimationFrame(() => {
          if (!fitRef.current || !termRef.current) return;
          fitRef.current.fit();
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
    }, [isVisible]);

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

        {/* Reconnect Banner */}
        {disconnected && (
          <div
            className={`absolute right-3 ${
              splitMode ? 'top-9' : 'top-3'
            } z-20 flex items-center gap-3 rounded-lg border border-amber-500/40 bg-slate-900/95 px-3 py-1.5 text-xs shadow-lg backdrop-blur`}
          >
            <span className="text-amber-300">Session disconnected</span>
            <button
              type="button"
              onClick={() => setAttempt((a) => a + 1)}
              className="flex items-center gap-1.5 rounded-md bg-indigo-600 px-2.5 py-1 font-medium text-white hover:bg-indigo-500"
            >
              <RotateCw className="h-3.5 w-3.5" /> Reconnect
            </button>
          </div>
        )}

        <div ref={containerRef} className="flex-1 min-h-0 min-w-0 p-2" />
      </div>
    );
  }
);
