import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { RotateCw } from 'lucide-react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { WebLinksAddon } from '@xterm/addon-web-links';
import '@xterm/xterm/css/xterm.css';

export interface TerminalTabHandle {
  sendRaw: (data: string) => void;
  focus: () => void;
}

interface TerminalTabProps {
  sessionId: string;
  isActive: boolean;
  broadcastMode?: boolean;
  onBroadcastData?: (data: string) => void;
}

export const TerminalTab = forwardRef<TerminalTabHandle, TerminalTabProps>(
  function TerminalTab({ sessionId, isActive, broadcastMode = false, onBroadcastData }, ref) {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const fitRef = useRef<FitAddon | null>(null);
    const wsRef = useRef<WebSocket | null>(null);
    const termRef = useRef<Terminal | null>(null);
    const encoderRef = useRef(new TextEncoder());

    // Keep latest broadcast props in refs so toggling broadcast never reconnects the WebSocket
    const broadcastRef = useRef(broadcastMode);
    broadcastRef.current = broadcastMode;
    const onBroadcastRef = useRef(onBroadcastData);
    onBroadcastRef.current = onBroadcastData;

    const [disconnected, setDisconnected] = useState(false);
    const [attempt, setAttempt] = useState(0);

    useImperativeHandle(ref, () => ({
      sendRaw: (data: string) => {
        if (wsRef.current?.readyState === WebSocket.OPEN) {
          wsRef.current.send(encoderRef.current.encode(data));
        }
      },
      focus: () => {
        termRef.current?.focus();
      },
    }));

    useEffect(() => {
      if (!containerRef.current) return;
      setDisconnected(false);

      const term = new Terminal({
        cursorBlink: true,
        fontFamily: '"JetBrains Mono", "Fira Code", monospace',
        fontSize: 14,
        lineHeight: 1.2,
        theme: {
          background: '#090d16',
          foreground: '#e2e8f0',
          cursor: '#38bdf8',
          selectionBackground: '#312e81',
        },
      });

      const fitAddon = new FitAddon();
      term.loadAddon(fitAddon);
      term.loadAddon(new WebLinksAddon());
      term.open(containerRef.current);
      fitAddon.fit();

      fitRef.current = fitAddon;
      termRef.current = term;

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

    useEffect(() => {
      if (isActive && fitRef.current && termRef.current) {
        fitRef.current.fit();
        termRef.current.focus();
        if (wsRef.current?.readyState === WebSocket.OPEN) {
          wsRef.current.send(
            JSON.stringify({
              type: 'resize',
              cols: termRef.current.cols,
              rows: termRef.current.rows,
            })
          );
        }
      }
    }, [isActive]);

    return (
      <div className={isActive ? 'relative h-full w-full' : 'hidden'}>
        {disconnected && (
          <div className="absolute right-4 top-3 z-20 flex items-center gap-3 rounded-lg border border-amber-500/40 bg-slate-900/95 px-3.5 py-2 text-xs shadow-lg backdrop-blur">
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
        <div ref={containerRef} className="h-full w-full p-2" />
      </div>
    );
  }
);