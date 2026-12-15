import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as AsciinemaPlayer from 'asciinema-player';
import 'asciinema-player/dist/bundle/asciinema-player.css';
import {
  Clock,
  Download,
  FileText,
  Film,
  FolderOpen,
  Gauge,
  History,
  Maximize2,
  Minimize2,
  Minus,
  Play,
  Plus,
  Timer,
  Trash2,
  UploadCloud,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { api } from '../api';
import {
  formatDuration,
  recordingFileTimestamp,
  sanitizeRecordingFilename,
  saveRecordingContentToDownloads,
  stripAnsi,
} from '../sessionRecorder';

interface SessionReplayModalProps {
  initialCastData: string | null;
  initialTitle?: string;
  onNotify?: (msg: string) => void;
  onClose: () => void;
}

interface RecordingHistoryItem {
  id: string;
  title: string;
  subtitle?: string;
  session_id?: string;
  created_at: string;
  duration_sec: number;
  event_count: number;
  size_bytes: number;
}

interface CastSummary {
  title: string;
  width: number;
  height: number;
  durationSec: number;
  eventCount: number;
}

function parseCastSummary(raw: string, fallbackTitle: string): CastSummary | null {
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return null;

  try {
    const header = JSON.parse(lines[0]) as {
      version?: number;
      width?: number;
      height?: number;
      title?: string;
    };
    if (header.version !== 2) return null;

    let maxTime = 0;
    let eventCount = 0;
    for (let i = 1; i < lines.length; i++) {
      const ev = JSON.parse(lines[i]) as [number, string, string];
      if (Array.isArray(ev) && typeof ev[0] === 'number') {
        if (ev[0] > maxTime) maxTime = ev[0];
        eventCount++;
      }
    }

    return {
      title: header.title || fallbackTitle || 'Session Replay',
      width: header.width || 80,
      height: header.height || 24,
      durationSec: maxTime,
      eventCount,
    };
  } catch {
    return null;
  }
}

export function castToPlainLog(raw: string, title: string): string {
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const chunks: string[] = [];
  for (let i = 1; i < lines.length; i++) {
    try {
      const ev = JSON.parse(lines[i]) as [number, string, string];
      if (Array.isArray(ev) && ev[1] === 'o' && typeof ev[2] === 'string') {
        chunks.push(ev[2]);
      }
    } catch {
      // Skip malformed event lines
    }
  }
  const banner = [
    `# NedShell Session Transcript`,
    `# Title: ${title}`,
    `# ------------------------------------------------------------`,
    '',
  ].join('\n');
  return banner + stripAnsi(chunks.join(''));
}

function formatRecordedDate(iso: string): string {
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleString(undefined, {
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

export function SessionReplayModal({
  initialCastData,
  initialTitle = 'Session Replay',
  onNotify,
  onClose,
}: SessionReplayModalProps) {
  const [castData, setCastData] = useState<string | null>(initialCastData);
  const [title, setTitle] = useState<string>(initialTitle);
  const [activeRecId, setActiveRecId] = useState<string | null>(null);
  const [historyItems, setHistoryItems] = useState<RecordingHistoryItem[]>([]);
  const [historyLimit, setHistoryLimit] = useState<number>(20);
  const [loadingHistory, setLoadingHistory] = useState<boolean>(true);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [speed, setSpeed] = useState<number>(1);
  const [idleLimit, setIdleLimit] = useState<number | undefined>(2);
  const [zoomPct, setZoomPct] = useState<number>(100);
  const [dragOver, setDragOver] = useState(false);
  const [isPlayerFullscreen, setIsPlayerFullscreen] = useState(false);
  const [error, setError] = useState('');
  const [statusBanner, setStatusBanner] = useState('');

  const canvasRef = useRef<HTMLDivElement | null>(null);
  const playerHostRef = useRef<HTMLDivElement | null>(null);
  const playerInstanceRef = useRef<ReturnType<typeof AsciinemaPlayer.create> | null>(null);
  const resumeTimeRef = useRef<number>(0);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const captureCurrentTime = useCallback(async () => {
    const p = playerInstanceRef.current as { getCurrentTime?: () => Promise<number> | number } | null;
    if (!p?.getCurrentTime) return;
    try {
      const t = await Promise.resolve(p.getCurrentTime());
      if (typeof t === 'number' && Number.isFinite(t) && t >= 0) {
        resumeTimeRef.current = t;
      }
    } catch {
      // Ignore if player is already disposed
    }
  }, []);

  const handleToggleFullscreen = useCallback(async () => {
    await captureCurrentTime();
    setZoomPct(100);
    setIsPlayerFullscreen((v) => !v);
  }, [captureCurrentTime]);

  const handleZoomStep = useCallback(
    async (delta: number) => {
      await captureCurrentTime();
      setZoomPct((prev) => Math.max(50, Math.min(260, prev + delta)));
    },
    [captureCurrentTime]
  );

  const handleResetZoom = useCallback(async () => {
    await captureCurrentTime();
    setZoomPct(100);
  }, [captureCurrentTime]);

  const showNotice = useCallback(
    (msg: string) => {
      setStatusBanner(msg);
      onNotify?.(msg);
      window.setTimeout(() => {
        setStatusBanner((cur) => (cur === msg ? '' : cur));
      }, 4000);
    },
    [onNotify]
  );

  const loadHistory = useCallback(async () => {
    setLoadingHistory(true);
    try {
      const res = await api.getRecordings();
      const items = res.items || [];
      setHistoryItems(items);
      setHistoryLimit(res.limit || 20);
      if (!initialCastData && items.length > 0) {
        const latest = items[0];
        const detail = await api.getRecordingById(latest.id);
        resumeTimeRef.current = 0;
        setActiveRecId(latest.id);
        setTitle(detail.meta.title || latest.title);
        setCastData(detail.cast_data);
      }
    } catch {
      // Ignore transient errors
    } finally {
      setLoadingHistory(false);
    }
  }, [initialCastData]);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  const summary = useMemo(
    () => (castData ? parseCastSummary(castData, title) : null),
    [castData, title]
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement
      ) {
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (isPlayerFullscreen) {
          void handleToggleFullscreen();
        } else {
          onClose();
        }
        return;
      }
      if (!castData) return;
      if ((e.key === 'f' || e.key === 'F') && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        e.stopPropagation();
        void handleToggleFullscreen();
      } else if (e.key === '=' || e.key === '+') {
        e.preventDefault();
        e.stopPropagation();
        void handleZoomStep(20);
      } else if (e.key === '-' || e.key === '_') {
        e.preventDefault();
        e.stopPropagation();
        void handleZoomStep(-20);
      } else if (e.key === '0') {
        e.preventDefault();
        e.stopPropagation();
        void handleResetZoom();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [onClose, isPlayerFullscreen, castData, handleToggleFullscreen, handleZoomStep, handleResetZoom]);

  useEffect(() => {
    const host = playerHostRef.current;
    if (!host || !castData) return;

    if (!summary) {
      setError('Invalid asciicast v2 (.cast) file format.');
      return;
    }

    setError('');
    host.innerHTML = '';

    const blob = new Blob([castData], { type: 'application/x-asciicast' });
    const blobUrl = URL.createObjectURL(blob);

    // Calculate base fitted font size so manual zoom scales proportionally from 100%
    const canvasEl = canvasRef.current;
    const availW = Math.max(320, (canvasEl?.clientWidth ?? 960) - (isPlayerFullscreen ? 16 : 40));
    const availH = Math.max(240, (canvasEl?.clientHeight ?? 620) - (isPlayerFullscreen ? 16 : 40));
    const fitByWidth = availW / Math.max(20, summary.width * 0.605);
    const fitByHeight = availH / Math.max(10, summary.height * 1.36);
    const fittedBasePx = isPlayerFullscreen
      ? Math.max(12, Math.min(26, Math.min(fitByWidth, fitByHeight)))
      : Math.max(11, Math.min(20, fitByWidth));

    const isAutoFit = zoomPct === 100;
    const scaledFontPx = Math.max(8, Math.min(54, Math.round(fittedBasePx * (zoomPct / 100))));

    const playerOpts = {
      autoPlay: true,
      startAt: resumeTimeRef.current,
      speed,
      idleTimeLimit: idleLimit,
      fit: isAutoFit ? (isPlayerFullscreen ? 'both' : 'width') : false,
      terminalFontSize: isAutoFit ? undefined : `${scaledFontPx}px`,
      controls: true,
      terminalFontFamily:
        "'JetBrains Mono', 'Fira Code', ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
    } as Parameters<typeof AsciinemaPlayer.create>[2];
    const player = AsciinemaPlayer.create(blobUrl, host, playerOpts);
    playerInstanceRef.current = player;

    const onHostClickCapture = (ev: MouseEvent) => {
      const target = ev.target as HTMLElement | null;
      if (!target) return;
      const fsBtn = target.closest(
        '.ap-fullscreen-button, .fullscreen-button, [title*="Fullscreen" i], [aria-label*="Fullscreen" i]'
      );
      if (fsBtn) {
        ev.preventDefault();
        ev.stopPropagation();
        void handleToggleFullscreen();
      }
    };
    host.addEventListener('click', onHostClickCapture, true);

    return () => {
      host.removeEventListener('click', onHostClickCapture, true);
      playerInstanceRef.current = null;
      try {
        player.dispose();
      } catch {
        // Ignore disposal errors
      }
      host.innerHTML = '';
      URL.revokeObjectURL(blobUrl);
    };
  }, [castData, summary, speed, idleLimit, isPlayerFullscreen, zoomPct, handleToggleFullscreen]);

  const handlePlayHistoryItem = async (item: RecordingHistoryItem) => {
    setBusyId(item.id);
    setError('');
    try {
      const detail = await api.getRecordingById(item.id);
      resumeTimeRef.current = 0;
      setZoomPct(100);
      setActiveRecId(item.id);
      setTitle(detail.meta.title || item.title);
      setCastData(detail.cast_data);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  const handleDownloadHistoryItem = async (item: RecordingHistoryItem, format: 'cast' | 'log') => {
    setBusyId(item.id);
    setError('');
    try {
      const detail = await api.getRecordingById(item.id);
      const base = sanitizeRecordingFilename(detail.meta.title || item.title);
      const ts = recordingFileTimestamp();
      if (format === 'cast') {
        const saved = await saveRecordingContentToDownloads(
          detail.cast_data,
          'application/x-asciicast',
          `${base}-${ts}.cast`
        );
        showNotice(`Saved .cast to ${saved}`);
      } else {
        const logText = castToPlainLog(detail.cast_data, detail.meta.title || item.title);
        const saved = await saveRecordingContentToDownloads(
          logText,
          'text/plain;charset=utf-8',
          `${base}-${ts}.log`
        );
        showNotice(`Saved .log to ${saved}`);
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteHistoryItem = async (id: string) => {
    setBusyId(id);
    try {
      await api.deleteRecording(id);
      setHistoryItems((prev) => prev.filter((x) => x.id !== id));
      if (activeRecId === id) {
        resumeTimeRef.current = 0;
        setActiveRecId(null);
        setCastData(null);
        setIsPlayerFullscreen(false);
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  const handleChangeLimit = async (nextLimit: number) => {
    const clamped = Math.max(1, Math.min(200, Math.round(nextLimit)));
    setHistoryLimit(clamped);
    try {
      const res = await api.updateRecordingSettings(clamped);
      setHistoryLimit(res.limit);
      setHistoryItems(res.items || []);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const loadFile = async (file: File) => {
    try {
      const text = await file.text();
      const parsed = parseCastSummary(text, file.name.replace(/\.cast$/i, ''));
      if (!parsed) {
        setError('Selected file is not a valid Asciinema v2 (.cast) recording.');
        return;
      }
      setError('');
      resumeTimeRef.current = 0;
      setZoomPct(100);
      setActiveRecId(null);
      setTitle(parsed.title);
      setCastData(text);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleDownloadActive = async (format: 'cast' | 'log') => {
    if (!castData) return;
    const base = sanitizeRecordingFilename(title || 'session-replay');
    const ts = recordingFileTimestamp();
    if (format === 'cast') {
      const saved = await saveRecordingContentToDownloads(
        castData,
        'application/x-asciicast',
        `${base}-${ts}.cast`
      );
      showNotice(`Saved .cast to ${saved}`);
    } else {
      const saved = await saveRecordingContentToDownloads(
        castToPlainLog(castData, title),
        'text/plain;charset=utf-8',
        `${base}-${ts}.log`
      );
      showNotice(`Saved .log to ${saved}`);
    }
  };

  return (
    <div
      className={`fixed inset-0 z-50 flex items-center justify-center bg-slate-950/90 backdrop-blur-sm ${
        isPlayerFullscreen ? 'p-0' : 'p-4'
      }`}
      data-modal-backdrop="true"
      onMouseDown={isPlayerFullscreen ? undefined : onClose}
    >
      <style>{`
        .nedshell-replay-fit .ap-wrapper {
          width: 100% !important;
          height: 100% !important;
        }
        .nedshell-replay-zoom .ap-wrapper {
          width: auto !important;
          height: auto !important;
          min-width: 100%;
        }
      `}</style>

      <div
        className={`flex flex-col bg-slate-900 shadow-2xl overflow-hidden ${
          isPlayerFullscreen
            ? 'h-screen w-screen rounded-none border-0'
            : 'w-full max-w-6xl h-[86vh] rounded-xl border border-slate-800'
        }`}
        onMouseDown={(e) => e.stopPropagation()}
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          const file = e.dataTransfer.files?.[0];
          if (file) void loadFile(file);
        }}
      >
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-slate-800 bg-slate-950/90 px-5 py-2.5 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-cyan-500/30 bg-cyan-500/10 text-cyan-400">
              <Film className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-white truncate">
                {summary ? summary.title : 'Session Recording History & Replay (.cast)'}
              </h2>
              <p className="text-[11px] text-slate-400">
                {summary
                  ? `${summary.width}×${summary.height} · ${formatDuration(summary.durationSec)} · ${summary.eventCount} frames`
                  : 'Select a recorded session from history or open a local .cast file'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Zoom Controls */}
            {castData && (
              <div className="flex items-center gap-0.5 rounded-lg border border-slate-800 bg-slate-900 px-1.5 py-1 text-xs">
                <button
                  type="button"
                  disabled={zoomPct <= 50}
                  onClick={() => void handleZoomStep(-20)}
                  className="rounded p-1 text-slate-300 hover:bg-slate-800 hover:text-white disabled:opacity-35"
                  title="Zoom Out (-)"
                >
                  <ZoomOut className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => void handleResetZoom()}
                  className="min-w-[44px] rounded px-1.5 py-0.5 font-mono text-[11px] font-medium text-slate-200 hover:bg-slate-800"
                  title="Reset Zoom to Fit (0)"
                >
                  {zoomPct === 100 ? 'Fit' : `${zoomPct}%`}
                </button>
                <button
                  type="button"
                  disabled={zoomPct >= 260}
                  onClick={() => void handleZoomStep(20)}
                  className="rounded p-1 text-slate-300 hover:bg-slate-800 hover:text-white disabled:opacity-35"
                  title="Zoom In (+)"
                >
                  <ZoomIn className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            {/* Playback Speed */}
            <div className="flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-900 px-2 py-1 text-xs">
              <Gauge className="h-3.5 w-3.5 text-slate-400" />
              {[0.5, 1, 1.5, 2, 4].map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => {
                    void captureCurrentTime();
                    setSpeed(s);
                  }}
                  className={`rounded px-1.5 py-0.5 font-mono text-[11px] ${
                    speed === s
                      ? 'bg-indigo-600 text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {s}x
                </button>
              ))}
            </div>

            {/* Idle Compression */}
            <button
              type="button"
              onClick={() => {
                void captureCurrentTime();
                setIdleLimit((prev) => (prev === 2 ? undefined : 2));
              }}
              className={`flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs ${
                idleLimit === 2
                  ? 'border-cyan-500/40 bg-cyan-500/15 text-cyan-300'
                  : 'border-slate-800 bg-slate-900 text-slate-400 hover:text-white'
              }`}
              title="Compress pauses longer than 2 seconds"
            >
              <Timer className="h-3.5 w-3.5" />
              <span>{idleLimit === 2 ? 'Skip Idle >2s' : 'Real-Time Pauses'}</span>
            </button>

            <input
              ref={fileInputRef}
              type="file"
              accept=".cast,application/json"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void loadFile(f);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs text-slate-200 hover:bg-slate-700"
            >
              <FolderOpen className="h-3.5 w-3.5 text-amber-400" />
              <span>Open .cast</span>
            </button>

            {castData && (
              <>
                <button
                  type="button"
                  onClick={() => void handleDownloadActive('cast')}
                  className="flex items-center gap-1 rounded-lg border border-cyan-500/40 bg-cyan-500/15 px-2.5 py-1 text-xs text-cyan-300 hover:bg-cyan-500/25"
                  title="Save .cast to ~/Downloads"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>.cast</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleDownloadActive('log')}
                  className="flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs text-slate-200 hover:bg-slate-700"
                  title="Save plain-text .log to ~/Downloads"
                >
                  <FileText className="h-3.5 w-3.5 text-emerald-400" />
                  <span>.log</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleToggleFullscreen()}
                  className={`flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-medium ${
                    isPlayerFullscreen
                      ? 'border-indigo-500 bg-indigo-600 text-white'
                      : 'border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700'
                  }`}
                  title="Toggle Fullscreen Player (f)"
                >
                  {isPlayerFullscreen ? (
                    <>
                      <Minimize2 className="h-3.5 w-3.5" />
                      <span>Exit Fullscreen</span>
                    </>
                  ) : (
                    <>
                      <Maximize2 className="h-3.5 w-3.5" />
                      <span>Fullscreen</span>
                    </>
                  )}
                </button>
              </>
            )}

            <button
              type="button"
              onClick={() => {
                setIsPlayerFullscreen(false);
                onClose();
              }}
              className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {statusBanner && (
          <div className="border-b border-emerald-500/30 bg-emerald-500/15 px-5 py-1.5 text-xs font-medium text-emerald-200 shrink-0">
            {statusBanner}
          </div>
        )}

        {/* Split Body: Left Recording History (hidden in fullscreen) | Right Player */}
        <div className="flex flex-1 min-h-0 overflow-hidden">
          {!isPlayerFullscreen && (
            <aside className="flex w-80 shrink-0 flex-col border-r border-slate-800 bg-slate-950/75">
              <div className="flex items-center justify-between border-b border-slate-800 px-3.5 py-2.5">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-200">
                  <History className="h-3.5 w-3.5 text-cyan-400" />
                  <span>Saved History ({historyItems.length}/{historyLimit})</span>
                </div>

                <div className="flex items-center gap-1" title="Max recordings kept in history">
                  <span className="text-[10px] text-slate-500 mr-0.5">Keep</span>
                  <button
                    type="button"
                    onClick={() => void handleChangeLimit(historyLimit - 5)}
                    disabled={historyLimit <= 1}
                    className="rounded border border-slate-700 bg-slate-900 p-0.5 text-slate-300 hover:bg-slate-800 disabled:opacity-40"
                    title="Decrease history limit"
                  >
                    <Minus className="h-3 w-3" />
                  </button>
                  <span className="min-w-[26px] text-center font-mono text-[11px] font-semibold text-cyan-300">
                    {historyLimit}
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleChangeLimit(historyLimit + 5)}
                    disabled={historyLimit >= 200}
                    className="rounded border border-slate-700 bg-slate-900 p-0.5 text-slate-300 hover:bg-slate-800 disabled:opacity-40"
                    title="Increase history limit"
                  >
                    <Plus className="h-3 w-3" />
                  </button>
                </div>
              </div>

              <div className="flex-1 overflow-y-auto p-2.5 space-y-2">
                {loadingHistory ? (
                  <div className="py-10 text-center text-xs text-slate-500">
                    Loading recording history...
                  </div>
                ) : historyItems.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-slate-800 p-4 text-center text-xs text-slate-500">
                    No saved recordings yet. Click <span className="text-rose-400 font-medium">Rec</span> in any terminal session to capture and archive replays here.
                  </div>
                ) : (
                  historyItems.map((item) => {
                    const isActive = activeRecId === item.id;
                    const isBusy = busyId === item.id;
                    return (
                      <div
                        key={item.id}
                        className={`rounded-lg border p-2.5 transition-colors ${
                          isActive
                            ? 'border-cyan-500/60 bg-cyan-500/10'
                            : 'border-slate-800 bg-slate-900/90 hover:border-slate-700'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handlePlayHistoryItem(item)}
                            className="min-w-0 flex-1 text-left"
                          >
                            <div className="truncate text-xs font-semibold text-white">
                              {item.title}
                            </div>
                            {item.subtitle && (
                              <div className="truncate font-mono text-[10px] text-slate-400">
                                {item.subtitle}
                              </div>
                            )}
                            <div className="mt-1 flex items-center gap-2 text-[10px] text-slate-500">
                              <span className="inline-flex items-center gap-0.5">
                                <Clock className="h-2.5 w-2.5" />
                                {formatRecordedDate(item.created_at)}
                              </span>
                              <span>·</span>
                              <span className="font-mono text-slate-400">
                                {formatDuration(item.duration_sec)}
                              </span>
                            </div>
                          </button>

                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleDeleteHistoryItem(item.id)}
                            className="rounded p-1 text-slate-500 hover:bg-slate-800 hover:text-rose-400"
                            title="Delete recording"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>

                        <div className="mt-2 flex items-center gap-1.5 pt-1.5 border-t border-slate-800/80">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handlePlayHistoryItem(item)}
                            className="flex flex-1 items-center justify-center gap-1 rounded border border-emerald-500/40 bg-emerald-500/15 py-1 text-[11px] font-medium text-emerald-300 hover:bg-emerald-500/25"
                          >
                            <Play className="h-3 w-3" /> Replay
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleDownloadHistoryItem(item, 'cast')}
                            className="flex items-center gap-1 rounded border border-cyan-500/35 bg-cyan-500/10 px-2 py-1 font-mono text-[10px] text-cyan-300 hover:bg-cyan-500/20"
                            title="Download .cast to ~/Downloads"
                          >
                            <Download className="h-2.5 w-2.5" /> .cast
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleDownloadHistoryItem(item, 'log')}
                            className="flex items-center gap-1 rounded border border-slate-700 bg-slate-800 px-2 py-1 font-mono text-[10px] text-slate-300 hover:bg-slate-700"
                            title="Download .log to ~/Downloads"
                          >
                            <FileText className="h-2.5 w-2.5 text-emerald-400" /> .log
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </aside>
          )}

          {/* Right Player Canvas */}
          <div
            ref={canvasRef}
            className={`relative flex-1 min-h-0 min-w-0 overflow-auto ${
              isPlayerFullscreen ? 'bg-black p-2' : 'bg-slate-950 p-4'
            }`}
          >
            {dragOver && (
              <div className="absolute inset-3 z-20 flex flex-col items-center justify-center rounded-xl border-2 border-dashed border-cyan-400 bg-slate-950/90 text-cyan-300">
                <UploadCloud className="h-10 w-10 mb-2" />
                <p className="text-sm font-medium">Drop .cast recording file to play</p>
              </div>
            )}

            {error && (
              <div className="mb-3 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
                {error}
              </div>
            )}

            {!castData ? (
              <div className="flex h-full flex-col items-center justify-center rounded-xl border border-dashed border-slate-800 py-16 text-center">
                <Film className="h-10 w-10 text-slate-600 mb-3" />
                <p className="text-sm font-medium text-slate-300">
                  Select a recording from History or open a <code className="text-cyan-400">.cast</code> file
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  Up to {historyLimit} session recordings are automatically preserved for browser replay and export.
                </p>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="mt-4 flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-medium text-white hover:bg-indigo-500"
                >
                  <FolderOpen className="h-3.5 w-3.5" />
                  Choose .cast File
                </button>
              </div>
            ) : (
              <div
                ref={playerHostRef}
                className={`nedshell-replay-host ${
                  zoomPct === 100 ? 'nedshell-replay-fit' : 'nedshell-replay-zoom'
                } ${
                  isPlayerFullscreen
                    ? 'w-full h-full'
                    : 'w-full rounded-lg border border-slate-800 shadow-inner overflow-hidden'
                }`}
              />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
