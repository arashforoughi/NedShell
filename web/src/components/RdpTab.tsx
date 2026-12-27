import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import {
  Check,
  Clipboard,
  Copy,
  Download,
  ExternalLink,
  Maximize2,
  Monitor,
  Play,
  RefreshCw,
  Send,
  Terminal,
  X,
} from 'lucide-react';
import { api, type RdpStatus } from '../api';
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
  const [connectSeq, setConnectSeq] = useState(0);
  const [rdpReadySeq, setRdpReadySeq] = useState(0);
  const [rdpStatus, setRdpStatus] = useState<RdpStatus | null>(null);
  const [startingGuacd, setStartingGuacd] = useState(false);
  const [launchingNative, setLaunchingNative] = useState(false);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const handleStartGuacd = useCallback(async () => {
    setStartingGuacd(true);
    setActionMessage(null);
    try {
      const nextStatus = await api.startLocalGuacd();
      setRdpStatus(nextStatus);
      if (nextStatus.guacd_reachable) {
        setActionMessage('Local guacd started. Connecting Web RDP...');
        setConnectSeq((n) => n + 1);
      } else {
        setActionMessage('guacd started but port 4822 is still not reachable.');
      }
    } catch (err) {
      setActionMessage(err instanceof Error ? err.message : 'Failed to start local guacd.');
    } finally {
      setStartingGuacd(false);
    }
  }, []);

  const handleLaunchNative = useCallback(async (clientName?: string) => {
    setLaunchingNative(true);
    setActionMessage(null);
    try {
      const res = await api.launchNativeRdp(sessionId, clientName);
      setActionMessage(`Launched native RDP client (${res.client}).`);
    } catch (err) {
      setActionMessage(err instanceof Error ? err.message : 'Failed to launch native RDP client.');
    } finally {
      setLaunchingNative(false);
    }
  }, [sessionId]);

  const handleDownloadRdpFile = useCallback(async () => {
    setActionMessage(null);
    try {
      const { filename, content } = await api.getRdpFile(sessionId);
      const blob = new Blob([content], { type: 'application/x-rdp;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      setActionMessage(`Downloaded ${filename}`);
    } catch (err) {
      setActionMessage(err instanceof Error ? err.message : 'Failed to generate .rdp file.');
    }
  }, [sessionId]);

  const handleCopyCommand = useCallback(async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1800);
    } catch {
      setActionMessage('Copy failed — select and copy the command manually.');
    }
  }, []);

  // Pre-flight check for guacd availability before opening Guacamole WebSocket
  useEffect(() => {
    let cancelled = false;
    setStatus('connecting');
    setStatusMessage('Checking RDP proxy (guacd)...');
    setActionMessage(null);

    api
      .getRdpStatus()
      .then((res) => {
        if (cancelled) return;
        setRdpStatus(res);
        if (res.guacd_reachable) {
          setRdpReadySeq((n) => n + 1);
        } else {
          setStatus('disconnected');
          setStatusMessage(
            `Embedded Web RDP requires Apache Guacamole's guacd service at ${res.guacd_address}.`
          );
        }
      })
      .catch(() => {
        if (cancelled) return;
        setRdpReadySeq((n) => n + 1);
      });

    return () => {
      cancelled = true;
    };
  }, [sessionId, rdpReadySeq]);



  const handleReconnect = useCallback(() => {
    setConnectSeq((n) => n + 1);
  }, []);

  useEffect(() => {
    if (rdpReadySeq === 0) return;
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
      void api.getRdpStatus().then(setRdpStatus).catch(() => {});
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
            onClick={() =>
              rdpStatus?.preferred_native
                ? void handleLaunchNative(rdpStatus.preferred_native)
                : void handleDownloadRdpFile()
            }
            disabled={launchingNative}
            className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800/80 px-2 py-0.5 text-[11px] text-slate-200 hover:bg-slate-700 disabled:opacity-50"
            title={
              rdpStatus?.preferred_native
                ? `Open in native RDP client (${rdpStatus.preferred_native})`
                : 'Download .rdp file for your native RDP client'
            }
          >
            <ExternalLink className="h-3 w-3" />
            <span className="hidden md:inline">
              {rdpStatus?.preferred_native ? rdpStatus.preferred_native : '.rdp'}
            </span>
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

        {/* Remote Clipboard Popover (toggled from top toolbar) */}
        {showClipboard && (
          <div
            onMouseDown={(e) => e.stopPropagation()}
            className="absolute top-2 right-2 z-20 flex flex-col items-end gap-1.5"
          >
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
          </div>
        )}

        {status !== 'connected' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center overflow-auto bg-slate-950/90 p-6 backdrop-blur-xs">
            {status === 'disconnected' && rdpStatus && !rdpStatus.guacd_reachable ? (
              <div className="w-full max-w-lg rounded-2xl border border-slate-800 bg-slate-900/95 p-5 text-left shadow-2xl">
                <div className="flex items-start gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-sky-500/30 bg-sky-500/10 text-sky-400">
                    <Monitor className="h-5 w-5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <h3 className="text-sm font-semibold text-white">{sessionLabel}</h3>
                    <p className="mt-0.5 text-xs text-slate-400">
                      Embedded Web RDP needs <code className="rounded bg-slate-800 px-1 py-0.5 text-sky-300">guacd</code> running at{' '}
                      <code className="rounded bg-slate-800 px-1 py-0.5 text-slate-200">{rdpStatus.guacd_address}</code>, or you can open this session in a native RDP app immediately.
                    </p>
                  </div>
                </div>

                {/* Primary Actions */}
                <div className="mt-4 flex flex-wrap gap-2">
                  {rdpStatus.guacd_installed && (
                    <button
                      type="button"
                      onClick={() => void handleStartGuacd()}
                      disabled={startingGuacd}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-500 disabled:opacity-50"
                    >
                      <Play className="h-3.5 w-3.5" />
                      {startingGuacd ? 'Starting guacd...' : 'Start Local guacd & Connect'}
                    </button>
                  )}

                  {rdpStatus.preferred_native && (
                    <button
                      type="button"
                      onClick={() => void handleLaunchNative(rdpStatus.preferred_native)}
                      disabled={launchingNative}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      {launchingNative ? 'Launching...' : `Open in ${rdpStatus.preferred_native}`}
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => void handleDownloadRdpFile()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
                  >
                    <Download className="h-3.5 w-3.5" /> Download .rdp
                  </button>

                  <button
                    type="button"
                    onClick={handleReconnect}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/70 px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-700"
                  >
                    <RefreshCw className="h-3.5 w-3.5" /> Retry Web RDP
                  </button>
                </div>

                {actionMessage && (
                  <div className="mt-3 rounded-lg border border-sky-500/30 bg-sky-500/10 px-3 py-2 text-xs text-sky-200">
                    {actionMessage}
                  </div>
                )}

                {/* Setup Commands */}
                <div className="mt-4 space-y-2.5 border-t border-slate-800 pt-3.5">
                  <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-slate-400">
                    <Terminal className="h-3.5 w-3.5 text-slate-500" />
                    Enable Embedded Web RDP
                  </div>

                  {!rdpStatus.guacd_installed && (
                    <div>
                      <div className="mb-1 text-[11px] text-slate-400">Option 1 — Install guacd locally</div>
                      <div className="flex items-center gap-2 rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-2">
                        <code className="flex-1 overflow-x-auto whitespace-nowrap font-mono text-[11px] text-emerald-300">
                          {rdpStatus.install_hint}
                        </code>
                        <button
                          type="button"
                          onClick={() => void handleCopyCommand('install', rdpStatus.install_hint)}
                          className="shrink-0 rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
                          title="Copy command"
                        >
                          {copiedKey === 'install' ? (
                            <Check className="h-3.5 w-3.5 text-emerald-400" />
                          ) : (
                            <Copy className="h-3.5 w-3.5" />
                          )}
                        </button>
                      </div>
                    </div>
                  )}

                  <div>
                    <div className="mb-1 text-[11px] text-slate-400">
                      {rdpStatus.guacd_installed ? 'Or run guacd via Docker' : 'Option 2 — Run guacd via Docker'}
                      {rdpStatus.docker_available ? ' (Docker detected)' : ''}
                    </div>
                    <div className="flex items-center gap-2 rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-2">
                      <code className="flex-1 overflow-x-auto whitespace-nowrap font-mono text-[11px] text-sky-300">
                        {rdpStatus.docker_command}
                      </code>
                      <button
                        type="button"
                        onClick={() => void handleCopyCommand('docker', rdpStatus.docker_command)}
                        className="shrink-0 rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
                        title="Copy Docker command"
                      >
                        {copiedKey === 'docker' ? (
                          <Check className="h-3.5 w-3.5 text-emerald-400" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <div className="flex flex-col items-center text-center">
                <Monitor className="h-8 w-8 text-sky-400 mb-2" />
                <p className="text-sm font-medium text-white">{sessionLabel}</p>
                <p className="mt-1 text-xs text-slate-400 max-w-md">{statusMessage}</p>
                {actionMessage && (
                  <p className="mt-2 text-xs text-sky-300 max-w-md">{actionMessage}</p>
                )}
                {status === 'disconnected' && (
                  <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={handleReconnect}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-indigo-500"
                    >
                      <RefreshCw className="h-3.5 w-3.5" /> Reconnect RDP
                    </button>
                    {rdpStatus?.preferred_native && (
                      <button
                        type="button"
                        onClick={() => void handleLaunchNative(rdpStatus.preferred_native)}
                        disabled={launchingNative}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-50"
                      >
                        <ExternalLink className="h-3.5 w-3.5" /> Open in {rdpStatus.preferred_native}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleDownloadRdpFile()}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
                    >
                      <Download className="h-3.5 w-3.5" /> Download .rdp
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
