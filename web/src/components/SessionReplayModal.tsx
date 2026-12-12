import { useEffect, useMemo, useRef, useState } from 'react';
import * as AsciinemaPlayer from 'asciinema-player';
import 'asciinema-player/dist/bundle/asciinema-player.css';
import {
  Download,
  FileText,
  Film,
  FolderOpen,
  Gauge,
  Timer,
  UploadCloud,
  X,
} from 'lucide-react';
import { formatDuration, stripAnsi } from '../sessionRecorder';

interface SessionReplayModalProps {
  initialCastData: string | null;
  initialTitle?: string;
  onClose: () => void;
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

function castToPlainLog(raw: string, title: string): string {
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

function downloadBlob(content: string, mime: string, filename: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function SessionReplayModal({
  initialCastData,
  initialTitle = 'Session Replay',
  onClose,
}: SessionReplayModalProps) {
  const [castData, setCastData] = useState<string | null>(initialCastData);
  const [title, setTitle] = useState<string>(initialTitle);
  const [speed, setSpeed] = useState<number>(1);
  const [idleLimit, setIdleLimit] = useState<number | undefined>(2);
  const [dragOver, setDragOver] = useState(false);
  const [error, setError] = useState('');

  const playerHostRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const summary = useMemo(
    () => (castData ? parseCastSummary(castData, title) : null),
    [castData, title]
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [onClose]);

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

    const player = AsciinemaPlayer.create(blobUrl, host, {
      autoPlay: true,
      speed,
      idleTimeLimit: idleLimit,
      fit: 'width',
      controls: true,
      terminalFontFamily:
        "'JetBrains Mono', 'Fira Code', ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
    });

    return () => {
      try {
        player.dispose();
      } catch {
        // Ignore disposal errors
      }
      host.innerHTML = '';
      URL.revokeObjectURL(blobUrl);
    };
  }, [castData, summary, speed, idleLimit]);

  const loadFile = async (file: File) => {
    try {
      const text = await file.text();
      const parsed = parseCastSummary(text, file.name.replace(/\.cast$/i, ''));
      if (!parsed) {
        setError('Selected file is not a valid Asciinema v2 (.cast) recording.');
        return;
      }
      setError('');
      setTitle(parsed.title);
      setCastData(text);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const baseFilename = (title || 'session-replay')
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'session-replay';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 backdrop-blur-sm p-4"
     data-modal-backdrop="true" onMouseDown={onClose}>
      <div
        className="flex w-full max-w-5xl max-h-[90vh] flex-col rounded-xl border border-slate-800 bg-slate-900 shadow-2xl overflow-hidden"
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
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 bg-slate-950/80 px-5 py-3.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-cyan-500/30 bg-cyan-500/10 text-cyan-400">
              <Film className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-white truncate">
                {summary ? summary.title : 'Session Recording Replay (.cast)'}
              </h2>
              <p className="text-[11px] text-slate-400">
                {summary
                  ? `${summary.width}×${summary.height} • ${formatDuration(
                      summary.durationSec
                    )} • ${summary.eventCount} frames`
                  : 'Play an in-memory session recording or load an Asciinema v2 (.cast) file'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept=".cast,application/x-asciicast,application/json"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void loadFile(file);
                e.target.value = '';
              }}
            />

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
            >
              <FolderOpen className="h-3.5 w-3.5 text-cyan-400" />
              Open .cast File
            </button>

            {castData && summary && (
              <>
                <button
                  type="button"
                  onClick={() =>
                    downloadBlob(castData, 'application/x-asciicast', `${baseFilename}.cast`)
                  }
                  className="flex items-center gap-1 rounded-lg border border-cyan-500/40 bg-cyan-500/15 px-2.5 py-1.5 font-mono text-xs text-cyan-300 hover:bg-cyan-500/25"
                  title="Download .cast file"
                >
                  <Download className="h-3.5 w-3.5" /> .cast
                </button>
                <button
                  type="button"
                  onClick={() =>
                    downloadBlob(
                      castToPlainLog(castData, summary.title),
                      'text/plain;charset=utf-8',
                      `${baseFilename}.log`
                    )
                  }
                  className="flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 font-mono text-xs text-slate-200 hover:bg-slate-700"
                  title="Export ANSI-stripped .log transcript"
                >
                  <FileText className="h-3.5 w-3.5" /> .log
                </button>
              </>
            )}

            <button
              type="button"
              onClick={onClose}
              className="ml-1 rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Playback Toolbar */}
        {castData && summary && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 bg-slate-900/90 px-5 py-2 text-xs">
            <div className="flex items-center gap-4">
              <div className="flex items-center gap-1.5">
                <Gauge className="h-3.5 w-3.5 text-indigo-400" />
                <span className="text-slate-400">Speed:</span>
                {[0.5, 1, 1.5, 2, 4].map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setSpeed(s)}
                    className={`rounded px-2 py-0.5 font-mono text-[11px] ${
                      speed === s
                        ? 'bg-indigo-600 text-white'
                        : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                    }`}
                  >
                    {s}x
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-1.5">
                <Timer className="h-3.5 w-3.5 text-emerald-400" />
                <span className="text-slate-400">Max Idle:</span>
                {[
                  { label: 'Off', val: undefined },
                  { label: '1s', val: 1 },
                  { label: '2s', val: 2 },
                  { label: '5s', val: 5 },
                ].map((opt) => (
                  <button
                    key={opt.label}
                    type="button"
                    onClick={() => setIdleLimit(opt.val)}
                    className={`rounded px-2 py-0.5 font-mono text-[11px] ${
                      idleLimit === opt.val
                        ? 'bg-emerald-600 text-white'
                        : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <span className="text-[11px] text-slate-500">
              Space: Play/Pause • Left/Right: Seek • Text is selectable when paused
            </span>
          </div>
        )}

        {/* Player Canvas or Dropzone */}
        <div className="flex-1 overflow-y-auto bg-[#090d16] p-4">
          {error && (
            <div className="mb-3 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3.5 py-2 text-xs text-rose-300">
              {error}
            </div>
          )}

          {!castData ? (
            <div
              onClick={() => fileInputRef.current?.click()}
              className={`flex min-h-[340px] cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed p-8 text-center transition-colors ${
                dragOver
                  ? 'border-cyan-400 bg-cyan-500/10'
                  : 'border-slate-700 bg-slate-900/40 hover:border-indigo-500/60 hover:bg-slate-900/70'
              }`}
            >
              <UploadCloud className="h-10 w-10 text-cyan-400 mb-3" />
              <p className="text-sm font-medium text-slate-200">
                Drop an Asciinema <code className="font-mono text-cyan-300">.cast</code> file here
                or click to browse
              </p>
              <p className="mt-1 max-w-md text-xs text-slate-400">
                Supports Asciinema v2 recordings exported from NedShell or recorded with the{' '}
                <code className="font-mono text-slate-300">asciinema rec</code> CLI.
              </p>
            </div>
          ) : (
            <div
              ref={playerHostRef}
              className="w-full overflow-hidden rounded-lg border border-slate-800 bg-black shadow-inner"
            />
          )}
        </div>
      </div>
    </div>
  );
}
