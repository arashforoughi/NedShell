import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import {
  ChevronRight,
  Clipboard,
  KeyRound,
  Maximize2,
  Minimize2,
  Monitor,
  RefreshCw,
  Send,
  SlidersHorizontal,
  X,
} from 'lucide-react';
// @ts-expect-error noVNC ships ES module without bundled TypeScript declarations
import RFB from "@novnc/novnc";

interface VncTabProps {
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

export function VncTab({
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
}: VncTabProps) {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const screenRef = useRef<HTMLDivElement | null>(null);
  const rfbRef = useRef<any>(null);

  const [status, setStatus] = useState<'connecting' | 'connected' | 'disconnected'>('connecting');
  const [statusMessage, setStatusMessage] = useState('Connecting to VNC display...');
  const [needPassword, setNeedPassword] = useState(false);
  const [promptPassword, setPromptPassword] = useState('');
  const [scaleViewport, setScaleViewport] = useState(true);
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
    setNeedPassword(false);
    setPromptPassword('');
    setConnectSeq((n) => n + 1);
  }, []);

  useEffect(() => {
    let cancelled = false;
    let rfbInstance: any = null;

    const start = async () => {
      const container = screenRef.current;
      if (!container) return;
      container.innerHTML = '';
      setStatus('connecting');
      setNeedPassword(false);
      setStatusMessage('Authenticating & opening RFB stream...');

      let vncPassword = '';
      try {
        const res = await fetch(
          `/api/sessions/${encodeURIComponent(sessionId)}/desktop-secret`,
          { credentials: 'same-origin' }
        );
        if (res.ok) {
          const data = (await res.json()) as { password?: string };
          vncPassword = data.password || '';
        }
      } catch {
        // Proceed without stored password; RFB will emit credentialsrequired if needed
      }

      if (cancelled || !screenRef.current) return;

      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${proto}//${window.location.host}/api/ws/vnc/${encodeURIComponent(sessionId)}`;

      try {
        rfbInstance = new RFB(screenRef.current, wsUrl, {
          credentials: vncPassword ? { password: vncPassword } : undefined,
        });
        rfbInstance.scaleViewport = scaleViewport;
        rfbInstance.resizeSession = false;
        rfbInstance.clipViewport = !scaleViewport;
        rfbRef.current = rfbInstance;

        rfbInstance.addEventListener('connect', () => {
          if (cancelled) return;
          setNeedPassword(false);
          setStatus('connected');
          setStatusMessage('Connected');
        });

        rfbInstance.addEventListener('disconnect', (e: any) => {
          if (cancelled) return;
          setNeedPassword(false);
          setStatus('disconnected');
          setStatusMessage(
            e?.detail?.clean
              ? 'VNC session closed.'
              : 'Disconnected from VNC host (check host/port, password, or jump host).'
          );
        });

        rfbInstance.addEventListener('credentialsrequired', () => {
          if (cancelled) return;
          setNeedPassword(true);
          setStatusMessage('VNC server requires a password.');
        });

        rfbInstance.addEventListener('clipboard', (e: any) => {
          if (e?.detail?.text) {
            setClipboardText(e.detail.text);
          }
        });
      } catch (err) {
        if (!cancelled) {
          setStatus('disconnected');
          setStatusMessage((err as Error).message || 'Failed to initialize VNC client');
        }
      }
    };

    void start();

    return () => {
      cancelled = true;
      if (rfbRef.current) {
        try {
          rfbRef.current.disconnect();
        } catch {
          // Ignore disconnect errors during unmount
        }
        rfbRef.current = null;
      }
    };
  }, [sessionId, connectSeq]);

  useEffect(() => {
    if (rfbRef.current) {
      rfbRef.current.scaleViewport = scaleViewport;
      rfbRef.current.clipViewport = !scaleViewport;
    }
  }, [scaleViewport]);

  const handleSubmitPromptPassword = (e: React.FormEvent) => {
    e.preventDefault();
    if (!rfbRef.current) return;
    setNeedPassword(false);
    setStatusMessage('Verifying VNC password...');
    rfbRef.current.sendCredentials({ password: promptPassword });
    setPromptPassword('');
  };

  const handleSendCtrlAltDel = () => {
    rfbRef.current?.sendCtrlAltDel();
  };

  const handlePushClipboard = () => {
    if (rfbRef.current && clipboardText) {
      rfbRef.current.clipboardPasteFrom(clipboardText);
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
            ? 'ring-1 ring-inset ring-cyan-500/70'
            : 'ring-1 ring-inset ring-slate-800'
          : 'flex-1 h-full'
      }`}
    >
      {/* Graphical VNC Control Header */}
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
          <Monitor className="h-3.5 w-3.5 shrink-0 text-cyan-400" />
          <span className="font-semibold text-white truncate">{sessionLabel}</span>
          <span className="rounded border border-cyan-500/40 bg-cyan-500/15 px-1.5 py-0 font-mono text-[10px] font-semibold text-cyan-300 shrink-0">
            VNC
          </span>
          <span className="hidden sm:inline font-mono text-[11px] text-slate-400 truncate">
            {sessionSubtitle}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setScaleViewport((v) => !v)}
            className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800/80 px-2 py-0.5 text-[11px] text-slate-200 hover:bg-slate-700"
            title="Toggle Fit-to-Window scaling vs 1:1 native resolution"
          >
            {scaleViewport ? <Minimize2 className="h-3 w-3" /> : <Maximize2 className="h-3 w-3" />}
            <span>{scaleViewport ? 'Fit' : '1:1'}</span>
          </button>

          <button
            type="button"
            onClick={handleSendCtrlAltDel}
            disabled={status !== 'connected'}
            className="rounded border border-slate-700 bg-slate-800/80 px-2 py-0.5 font-mono text-[11px] text-slate-200 hover:bg-slate-700 disabled:opacity-40"
            title="Send Ctrl+Alt+Del to remote VNC host"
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
            title="Remote VNC Clipboard"
          >
            <Clipboard className="h-3 w-3" />
            <span className="hidden md:inline">Clipboard</span>
          </button>

          <button
            type="button"
            onClick={handleReconnect}
            className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800/80 px-2 py-0.5 text-[11px] text-slate-200 hover:bg-slate-700"
            title="Reconnect VNC session"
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
            placeholder="Text to send to remote VNC clipboard (or copied from remote)..."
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

      {/* Canvas Container */}
      <div className="relative flex-1 min-h-0 min-w-0 overflow-hidden bg-black">
        <div ref={screenRef} className="h-full w-full" />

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
                title="Remote Clipboard Sync"
              >
                <Clipboard className="h-3 w-3 text-cyan-400" />
                <span>Clipboard</span>
              </button>
              <button
                type="button"
                onClick={() => setScaleViewport((v) => !v)}
                className="rounded-full px-2 py-0.5 text-[10px] font-medium text-slate-200 hover:bg-slate-800"
                title="Toggle Fit-to-Window vs 1:1 scaling"
              >
                {scaleViewport ? 'Fit' : '1:1'}
              </button>
              <button
                type="button"
                onClick={() => void toggleFullscreen()}
                className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium text-slate-200 hover:bg-slate-800"
                title={isFullscreen ? 'Exit Fullscreen' : 'Fullscreen Remote Desktop'}
              >
                {isFullscreen ? (
                  <Minimize2 className="h-3 w-3 text-cyan-400" />
                ) : (
                  <Maximize2 className="h-3 w-3 text-cyan-400" />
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
              className="inline-flex items-center gap-1.5 rounded-full border border-slate-700/90 bg-slate-900/85 px-2.5 py-1 text-[11px] font-medium text-slate-200 shadow-xl backdrop-blur-md hover:border-cyan-500/50 hover:text-white"
              title="Expand VNC Quick Controls"
            >
              <SlidersHorizontal className="h-3 w-3 text-cyan-400" />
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
                  VNC Remote Clipboard
                </span>
                <button
                  type="button"
                  onClick={() => void handlePasteFromLocalClipboard()}
                  className="rounded border border-slate-700 bg-slate-800 px-1.5 py-0.5 text-[10px] text-cyan-300 hover:bg-slate-700"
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
                  className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs text-white focus:border-cyan-500 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={handlePushClipboard}
                  className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-cyan-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-cyan-500"
                >
                  <Send className="h-3 w-3" /> Push
                </button>
              </div>
            </div>
          )}
        </div>

        {status !== 'connected' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-slate-950/85 p-6 text-center backdrop-blur-xs">
            <Monitor className="h-8 w-8 text-cyan-400 mb-2" />
            <p className="text-sm font-medium text-white">{sessionLabel}</p>
            <p className="mt-1 text-xs text-slate-400 max-w-md">{statusMessage}</p>

            {needPassword && (
              <form
                onSubmit={handleSubmitPromptPassword}
                className="mt-4 flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-900 p-2.5"
              >
                <KeyRound className="h-4 w-4 text-cyan-400 shrink-0" />
                <input
                  type="password"
                  autoFocus
                  required
                  value={promptPassword}
                  onChange={(e) => setPromptPassword(e.target.value)}
                  placeholder="Enter VNC password..."
                  className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white focus:border-cyan-500 focus:outline-none"
                />
                <button
                  type="submit"
                  className="rounded-lg bg-cyan-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-cyan-500"
                >
                  Unlock
                </button>
              </form>
            )}

            {status === 'disconnected' && (
              <button
                type="button"
                onClick={handleReconnect}
                className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-indigo-500"
              >
                <RefreshCw className="h-3.5 w-3.5" /> Reconnect VNC
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
