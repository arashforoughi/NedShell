import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import {
  ChevronRight,
  Clipboard,
  Maximize2,
  Minimize2,
  Monitor,
  RefreshCw,
  Send,
  SlidersHorizontal,
  X,
} from 'lucide-react';
// @ts-expect-error guacamole-common-js ships ESM without bundled TypeScript declarations
import Guacamole from 'guacamole-common-js';

interface RdpTabProps {
  sessionId: string;
  isVisible: boolean;
  isFocused: boolean;
  paneStyle?: CSSProperties;
  splitMode?: boolean;
  sessionLabel: string;
  sessionSubtitle: string;
  onFocusPane?: () => void;
  onMaximizePane?: () => void;
  onRemovePane?: () => void;
}

export function RdpTab({
  sessionId,
  isVisible,
  isFocused,
  paneStyle,
  splitMode,
  sessionLabel,
  sessionSubtitle,
  onFocusPane,
  onMaximizePane,
  onRemovePane,
}: RdpTabProps) {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const displayHostRef = useRef<HTMLDivElement | null>(null);
  const clientRef = useRef<any>(null);
  const focusStateRef = useRef({ isFocused, isVisible });
  focusStateRef.current = { isFocused, isVisible };

  const [status, setStatus] = useState<'connecting' | 'connected' | 'disconnected'>('connecting');
  const [statusMessage, setStatusMessage] = useState('Negotiating RDP session...');
  const [showClipboard, setShowClipboard] = useState(false);
  const [clipboardText, setClipboardText] = useState('');
  const [pillExpanded, setPillExpanded] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [connectSeq, setConnectSeq] = useState(0);

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(document.fullscreenElement === wrapperRef.current);
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const toggleFullscreen = useCallback(async () => {
    try {
      if (document.fullscreenElement === wrapperRef.current) {
        await document.exitFullscreen();
      } else if (wrapperRef.current?.requestFullscreen) {
        await wrapperRef.current.requestFullscreen();
      }
    } catch {
      // Ignore fullscreen permission errors
    }
  }, []);

  const handleReconnect = useCallback(() => {
    setConnectSeq((n) => n + 1);
  }, []);

  useEffect(() => {
    const viewport = viewportRef.current;
    const displayHost = displayHostRef.current;
    if (!viewport || !displayHost) return;

    displayHost.innerHTML = '';
    setStatus('connecting');
    setStatusMessage('Negotiating RDP session via guacd...');

    const rect = viewport.getBoundingClientRect();
    const initWidth = Math.max(640, Math.floor(rect.width || 1280));
    const initHeight = Math.max(480, Math.floor(rect.height || 800));
    const dpi = Math.round((window.devicePixelRatio || 1) * 96);

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${proto}//${window.location.host}/api/ws/rdp/${encodeURIComponent(sessionId)}`;

    const tunnel = new Guacamole.WebSocketTunnel(wsUrl);
    const client = new Guacamole.Client(tunnel);
    clientRef.current = client;

    const displayEl = client.getDisplay().getElement();
    displayEl.style.margin = '0 auto';
    displayHost.appendChild(displayEl);

    tunnel.onerror = (err: any) => {
      setStatus('disconnected');
      setStatusMessage(err?.message || 'RDP tunnel error');
    };

    client.onerror = (err: any) => {
      setStatus('disconnected');
      setStatusMessage(err?.message || 'RDP protocol error');
    };

    client.onstatechange = (state: number) => {
      if (state === 3) {
        setStatus('connected');
        setStatusMessage('Connected');
      } else if (state === 5) {
        setStatus('disconnected');
        setStatusMessage((prev) =>
          prev && prev !== 'Connected' && !prev.startsWith('Negotiating')
            ? prev
            : 'RDP session disconnected.'
        );
      }
    };

    client.onclipboard = (stream: any, mimetype: string) => {
      if (!mimetype.startsWith('text/')) return;
      const reader = new Guacamole.StringReader(stream);
      let collected = '';
      reader.ontext = (chunk: string) => {
        collected += chunk;
      };
      reader.onend = () => {
        setClipboardText(collected);
      };
    };

    const mouse = new Guacamole.Mouse(displayEl);
    mouse.onmousedown = mouse.onmouseup = mouse.onmousemove = (mouseState: any) => {
      client.sendMouseState(mouseState);
    };

    const keyboard = new Guacamole.Keyboard(document);
    keyboard.onkeydown = (keysym: number) => {
      const activeTag = document.activeElement?.tagName;
      if (activeTag === 'INPUT' || activeTag === 'TEXTAREA' || activeTag === 'SELECT') {
        return true;
      }
      if (!focusStateRef.current.isFocused || !focusStateRef.current.isVisible) {
        return true;
      }
      client.sendKeyEvent(1, keysym);
      return false;
    };
    keyboard.onkeyup = (keysym: number) => {
      if (!focusStateRef.current.isFocused || !focusStateRef.current.isVisible) {
        return;
      }
      client.sendKeyEvent(0, keysym);
    };

    client.connect(`width=${initWidth}&height=${initHeight}&dpi=${dpi}`);

    let resizeTimer: number | null = null;
    const ro = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      const w = Math.floor(entry.contentRect.width);
      const h = Math.floor(entry.contentRect.height);
      if (w < 200 || h < 200) return;
      if (resizeTimer) window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(() => {
        try {
          client.sendSize(w, h);
        } catch {
          // Ignore resize before connected
        }
      }, 250);
    });
    ro.observe(viewport);

    return () => {
      if (resizeTimer) window.clearTimeout(resizeTimer);
      ro.disconnect();
      keyboard.onkeydown = null;
      keyboard.onkeyup = null;
      try {
        client.disconnect();
      } catch {
        // Ignore disconnect error
      }
      clientRef.current = null;
    };
  }, [sessionId, connectSeq]);

  const handleSendCtrlAltDel = () => {
    const client = clientRef.current;
    if (!client) return;
    client.sendKeyEvent(1, 0xffe3);
    client.sendKeyEvent(1, 0xffe9);
    client.sendKeyEvent(1, 0xffff);
    client.sendKeyEvent(0, 0xffff);
    client.sendKeyEvent(0, 0xffe9);
    client.sendKeyEvent(0, 0xffe3);
  };

  const handlePushClipboard = () => {
    const client = clientRef.current;
    if (client && clipboardText) {
      const stream = client.createClipboardStream('text/plain');
      const writer = new Guacamole.StringWriter(stream);
      writer.sendText(clipboardText);
      writer.sendEnd();
    }
    setShowClipboard(false);
  };

  const handlePasteFromLocalClipboard = async () => {
    try {
      if (navigator.clipboard?.readText) {
        const text = await navigator.clipboard.readText();
        if (text) setClipboardText(text);
      }
    } catch {
      // Ignore clipboard read denial on non-HTTPS origins
    }
  };

  return (
    <div
      ref={wrapperRef}
      style={paneStyle}
      onMouseDown={onFocusPane}
      className={`${isVisible ? 'flex' : 'hidden'} flex-col min-h-0 min-w-0 bg-slate-950 ${
        splitMode
          ? isFocused
            ? 'ring-1 ring-inset ring-sky-500/70'
            : 'ring-1 ring-inset ring-slate-800'
          : 'flex-1 h-full'
      }`}
    >
      {/* Graphical RDP Control Header */}
      <div className="flex items-center justify-between gap-2 border-b border-slate-800 bg-slate-900/95 px-3 py-1.5 text-xs shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className={`h-2 w-2 rounded-full shrink-0 ${
              status === 'connected'
                ? 'bg-emerald-400'
                : status === 'connecting'
                ? 'bg-amber-400 animate-pulse'
                : 'bg-rose-400'
            }`}
          />
          <Monitor className="h-3.5 w-3.5 shrink-0 text-sky-400" />
          <span className="font-semibold text-white truncate">{sessionLabel}</span>
          <span className="rounded border border-sky-500/40 bg-sky-500/15 px-1.5 py-0 font-mono text-[10px] font-semibold text-sky-300 shrink-0">
            RDP
          </span>
          <span className="hidden sm:inline font-mono text-[11px] text-slate-400 truncate">
            {sessionSubtitle}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={handleSendCtrlAltDel}
            disabled={status !== 'connected'}
            className="rounded border border-slate-700 bg-slate-800/80 px-2 py-0.5 font-mono text-[11px] text-slate-200 hover:bg-slate-700 disabled:opacity-40"
            title="Send Ctrl+Alt+Del to Windows / RDP session"
          >
            Ctrl+Alt+Del
          </button>

          <button
            type="button"
            onClick={() => setShowClipboard((v) => !v)}
            className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] ${
              showClipboard
                ? 'border-indigo-500 bg-indigo-500/20 text-indigo-200'
                : 'border-slate-700 bg-slate-800/80 text-slate-200 hover:bg-slate-700'
            }`}
            title="RDP Clipboard Sync"
          >
            <Clipboard className="h-3 w-3" />
            <span className="hidden md:inline">Clipboard</span>
          </button>

          <button
            type="button"
            onClick={handleReconnect}
            className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800/80 px-2 py-0.5 text-[11px] text-slate-200 hover:bg-slate-700"
            title="Reconnect RDP session"
          >
            <RefreshCw className="h-3 w-3" />
          </button>

          {splitMode && onMaximizePane && (
            <button
              type="button"
              onClick={onMaximizePane}
              className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
              title="Maximize pane"
            >
              <Maximize2 className="h-3.5 w-3.5" />
            </button>
          )}
          {splitMode && onRemovePane && (
            <button
              type="button"
              onClick={onRemovePane}
              className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-rose-400"
              title="Close pane"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {showClipboard && (
        <div className="flex items-center gap-2 border-b border-slate-800 bg-slate-900 px-3 py-2 text-xs shrink-0">
          <input
            type="text"
            value={clipboardText}
            onChange={(e) => setClipboardText(e.target.value)}
            placeholder="Text to send to remote RDP clipboard (or copied from remote)..."
            className="flex-1 rounded border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs text-white focus:border-indigo-500 focus:outline-none"
          />
          <button
            type="button"
            onClick={handlePushClipboard}
            className="inline-flex items-center gap-1 rounded bg-indigo-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-indigo-500"
          >
            <Send className="h-3 w-3" /> Send to Remote
          </button>
        </div>
      )}

      {/* Guacamole Display Container */}
      <div
        ref={viewportRef}
        className="relative flex-1 min-h-0 min-w-0 overflow-auto bg-black flex items-center justify-center"
      >
        <div ref={displayHostRef} className="cursor-none" />

        {/* Collapsible Floating Action Pill */}
        <div
          onMouseDown={(e) => e.stopPropagation()}
          className="absolute top-3 right-3 z-20 flex flex-col items-end gap-1.5"
        >
          {pillExpanded ? (
            <div className="flex items-center gap-1 rounded-full border border-slate-700/90 bg-slate-900/90 px-2 py-1 text-[11px] text-slate-200 shadow-2xl shadow-black/80 backdrop-blur-md">
              <button
                type="button"
                onClick={handleSendCtrlAltDel}
                disabled={status !== 'connected'}
                className="rounded-full px-2 py-0.5 font-mono text-[10px] font-semibold text-amber-200 hover:bg-slate-800 disabled:opacity-40"
                title="Send Ctrl+Alt+Del"
              >
                Ctrl+Alt+Del
              </button>
              <span className="h-3.5 w-px bg-slate-700/80" />
              <button
                type="button"
                onClick={() => setShowClipboard((v) => !v)}
                className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium transition-colors ${
                  showClipboard
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-200 hover:bg-slate-800'
                }`}
                title="RDP Clipboard Sync"
              >
                <Clipboard className="h-3 w-3 text-sky-400" />
                <span>Clipboard</span>
              </button>
              <button
                type="button"
                onClick={handleReconnect}
                className="rounded-full p-1 text-slate-200 hover:bg-slate-800"
                title="Reconnect RDP session"
              >
                <RefreshCw className="h-3 w-3 text-emerald-400" />
              </button>
              <button
                type="button"
                onClick={() => void toggleFullscreen()}
                className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium text-slate-200 hover:bg-slate-800"
                title={isFullscreen ? 'Exit Fullscreen' : 'Fullscreen Remote Desktop'}
              >
                {isFullscreen ? (
                  <Minimize2 className="h-3 w-3 text-sky-400" />
                ) : (
                  <Maximize2 className="h-3 w-3 text-sky-400" />
                )}
                <span>{isFullscreen ? 'Exit' : 'Fullscreen'}</span>
              </button>
              <button
                type="button"
                onClick={() => setPillExpanded(false)}
                className="rounded-full p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
                title="Collapse floating controls"
              >
                <ChevronRight className="h-3 w-3" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setPillExpanded(true)}
              className="inline-flex items-center gap-1.5 rounded-full border border-slate-700/90 bg-slate-900/85 px-2.5 py-1 text-[11px] font-medium text-slate-200 shadow-xl backdrop-blur-md hover:border-sky-500/50 hover:text-white"
              title="Expand RDP Quick Controls"
            >
              <SlidersHorizontal className="h-3 w-3 text-sky-400" />
              <span>Controls</span>
            </button>
          )}

          {pillExpanded && showClipboard && (
            <div
              onKeyDown={(e) => e.stopPropagation()}
              className="flex w-80 max-w-[90vw] flex-col gap-2 rounded-xl border border-slate-700/90 bg-slate-900/95 p-2.5 text-xs shadow-2xl shadow-black/80 backdrop-blur-md"
            >
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-slate-200">
                  RDP Remote Clipboard
                </span>
                <button
                  type="button"
                  onClick={() => void handlePasteFromLocalClipboard()}
                  className="rounded border border-slate-700 bg-slate-800 px-1.5 py-0.5 text-[10px] text-sky-300 hover:bg-slate-700"
                >
                  Read Local
                </button>
              </div>
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={clipboardText}
                  onChange={(e) => setClipboardText(e.target.value)}
                  placeholder="Text to push to remote..."
                  className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs text-white focus:border-sky-500 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={handlePushClipboard}
                  className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-sky-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-sky-500"
                >
                  <Send className="h-3 w-3" /> Push
                </button>
              </div>
            </div>
          )}
        </div>

        {status !== 'connected' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-slate-950/85 p-6 text-center backdrop-blur-xs">
            <Monitor className="h-8 w-8 text-sky-400 mb-2" />
            <p className="text-sm font-medium text-white">{sessionLabel}</p>
            <p className="mt-1 text-xs text-slate-400 max-w-md">{statusMessage}</p>
            {status === 'disconnected' && (
              <button
                type="button"
                onClick={handleReconnect}
                className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-indigo-500"
              >
                <RefreshCw className="h-3.5 w-3.5" /> Reconnect RDP
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
