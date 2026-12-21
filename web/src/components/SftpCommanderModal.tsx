import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { useEscapeKey } from '../hooks/usePanelDismiss';
import {
  AlertCircle,
  ArrowLeftRight,
  CheckCircle2,
  Loader2,
  ArrowRightLeft,
  ArrowUp,
  FileText,
  Folder,
  HardDrive,
  Minimize2,
  Search,
  UploadCloud,
  X,
} from 'lucide-react';
import { api } from '../api';
import type { Session } from '../types';
import { SftpFileEditorModal } from './SftpFileEditorModal';

export interface SftpCommanderModalProps {
  sessionId: string;
  sessions?: Session[];
  onDockToDrawer: () => void;
  onClose: () => void;
}

interface RemoteEntry {
  name: string;
  path: string;
  size: number;
  mode: string;
  octal_mode?: string;
  is_dir: boolean;
  mod_time?: string;
}

interface DragPayload {
  side: 'local' | 'remote';
  entry: RemoteEntry;
}

function joinRemotePath(base: string, child: string): string {
  if (child.startsWith('/') || /^[A-Za-z]:/.test(child)) return child;
  const cleanBase = base === '/' ? '' : base.replace(/\/+$/, '');
  return `${cleanBase}/${child}`;
}

function parentRemotePath(p: string): string {
  const clean = p.replace(/\/+$/, '');
  if (!clean || clean === '/') return '/';
  if (/^[A-Za-z]:$/.test(clean)) return '/';
  const idx = clean.lastIndexOf('/');
  if (idx <= 0) return '/';
  const parent = clean.slice(0, idx);
  return /^[A-Za-z]:$/.test(parent) ? `${parent}/` : parent;
}

interface TransferRequest {
  srcSessionId: string;
  srcPath: string;
  srcName: string;
  dstSessionId: string;
  dstDir: string;
  targetSide: 'local' | 'remote';
}

interface ActiveTransferState {
  id: number;
  name: string;
  srcLabel: string;
  dstLabel: string;
  dstDir: string;
  currentFile: string;
  sent: number;
  total: number;
  percent: number;
  filesDone: number;
  filesTotal: number;
  startedAt: number;
  speedBps: number;
  etaSec: number | null;
  status: 'running' | 'done' | 'error' | 'cancelled';
  error?: string;
}

function formatEta(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds) || seconds < 0) return '';
  if (seconds < 1) return '<1s left';
  const s = Math.round(seconds);
  if (s < 60) return `~${s}s left`;
  const m = Math.floor(s / 60);
  const remS = s % 60;
  if (m < 60) return `~${m}m ${remS}s left`;
  const h = Math.floor(m / 60);
  const remM = m % 60;
  return `~${h}h ${remM}m left`;
}

function getEndpointLabel(sessionId: string, sessions: Session[]): string {
  if (sessionId === '__host__' || sessionId === '__local__') return 'Localhost';
  return sessions.find((s) => s.id === sessionId)?.name || sessionId;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatModTime(raw?: string): string {
  if (!raw) return '';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return raw.slice(0, 16);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function splitBreadcrumbs(cwd: string): Array<{ label: string; path: string }> {
  const clean = cwd.trim().replace(/\\/g, '/');
  if (!clean || clean === '.' || clean === '/') return [{ label: '/', path: '/' }];
  const parts = clean.split('/').filter(Boolean);
  const isWinDrive = /^[A-Za-z]:$/.test(parts[0] || '');
  const crumbs: Array<{ label: string; path: string }> = [{ label: '/', path: '/' }];
  let acc = '';
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (isWinDrive && i === 0) {
      acc = `${part}/`;
      crumbs.push({ label: part, path: acc });
    } else if (isWinDrive) {
      acc = `${acc.replace(/\/+$/, '')}/${part}`;
      crumbs.push({ label: part, path: acc });
    } else {
      acc += `/${part}`;
      crumbs.push({ label: part, path: acc });
    }
  }
  return crumbs;
}

interface CommanderPaneProps {
  side: 'local' | 'remote';
  sessions: Session[];
  targetSessionId: string;
  onSelectSessionId: (nextId: string) => void;
  cwd: string;
  onCwdChange: (nextCwd: string) => void;
  otherPaneCwd: string;
  otherSessionId: string;
  draggedItem: DragPayload | null;
  onStartDrag: (payload: DragPayload) => void;
  onEndDrag: () => void;
  isPointerTarget: boolean;
  onBeginPointerDrag: (payload: DragPayload & { startX: number; startY: number }) => void;
  onTransferSuccess: (targetSide: 'local' | 'remote') => void;
  onRunTransfer: (req: TransferRequest) => Promise<void>;
  onOpenEditor: (targetSessId: string, entry: RemoteEntry) => void;
  refreshSignal: number;
}

function CommanderPane({
  side,
  sessions,
  targetSessionId,
  onSelectSessionId,
  cwd,
  onCwdChange,
  otherPaneCwd,
  otherSessionId,
  draggedItem,
  onStartDrag,
  onEndDrag,
  isPointerTarget,
  onBeginPointerDrag,
  onTransferSuccess,
  onRunTransfer,
  onOpenEditor,
  refreshSignal,
}: CommanderPaneProps) {
  const [pathInput, setPathInput] = useState('.');
  void onStartDrag;
  void onTransferSuccess;
  const [entries, setEntries] = useState<RemoteEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyMsg, setBusyMsg] = useState('');
  const [statusMsg, setStatusMsg] = useState('');
  const [confirmDeleteEntry, setConfirmDeleteEntry] = useState<RemoteEntry | null>(null);
  const [mkdirPromptOpen, setMkdirPromptOpen] = useState(false);
  const [mkdirPromptName, setMkdirPromptName] = useState('');
  const nameInputRef = useRef<HTMLInputElement | null>(null);

  const flashStatus = useCallback((msg: string) => {
    setStatusMsg(msg);
    window.setTimeout(() => {
      setStatusMsg((curr) => (curr === msg ? '' : curr));
    }, 3200);
  }, []);
  const [error, setError] = useState('');

  const [filter, setFilter] = useState('');
  const [showHidden, setShowHidden] = useState(false);
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [calculatedSizes, setCalculatedSizes] = useState<Record<string, number>>({});

  const [nameInput, setNameInput] = useState('');
  const [permsInput, setPermsInput] = useState('');

  const [pickerOpen, setPickerOpen] = useState(false);
  const [serverQuery, setServerQuery] = useState('');

  const selectedSession = useMemo(
    () => sessions.find((s) => s.id === targetSessionId),
    [sessions, targetSessionId]
  );
  const isLocalHost = targetSessionId === '__host__' || targetSessionId === '__local__';
  const currentHostLabel = isLocalHost
    ? 'Localhost (This Machine)'
    : selectedSession
    ? `${selectedSession.name} (${selectedSession.username}@${selectedSession.host})`
    : targetSessionId;

  const filteredSessions = useMemo(() => {
    const q = serverQuery.trim().toLowerCase();
    if (!q) return sessions;
    return sessions.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        s.host.toLowerCase().includes(q) ||
        (s.username || '').toLowerCase().includes(q) ||
        (s.folder_id || '').toLowerCase().includes(q)
    );
  }, [sessions, serverQuery]);
  const [dropHighlight, setDropHighlight] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadDir = useCallback(
    async (targetPath: string) => {
      setLoading(true);
      setError('');
      try {
        const res = await api.sftpBrowse(targetSessionId, targetPath);
        const resolved = res.cwd || targetPath;
        onCwdChange(resolved);
        setPathInput(resolved);
        const list: RemoteEntry[] = (res.entries || []).map((item) => ({
          name: item.name,
          path: item.path || joinRemotePath(resolved, item.name),
          size: item.size ?? 0,
          mode: item.mode || '',
          octal_mode: item.octal_mode,
          is_dir: !!item.is_dir,
          mod_time: item.mod_time,
        }));
        list.sort((a, b) => {
          if (a.is_dir !== b.is_dir) return a.is_dir ? -1 : 1;
          return a.name.localeCompare(b.name);
        });
        setEntries(list);
        setCalculatedSizes({});
      } catch (err) {
        setError((err as Error).message);
      } finally {
        setLoading(false);
      }
    },
    [targetSessionId, onCwdChange]
  );

  useEffect(() => {
    setSelectedPath(null);
    setNameInput('');
    setPermsInput('');
    void loadDir('.');
  }, [loadDir]);

  useEffect(() => {
    if (refreshSignal > 0) {
      void loadDir(cwd);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshSignal]);

  const selectedEntry = useMemo(
    () => entries.find((e) => e.path === selectedPath) || null,
    [entries, selectedPath]
  );

  const handleSelectRow = (entry: RemoteEntry) => {
    setSelectedPath(entry.path);
    setNameInput(entry.name);
    setPermsInput(entry.octal_mode ? entry.octal_mode.replace(/^0/, '') : '');
  };

  const visibleEntries = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return entries.filter((item) => {
      if (!showHidden && item.name.startsWith('.')) return false;
      if (q && !item.name.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [entries, filter, showHidden]);

  const handleRename = async () => {
    if (!selectedEntry) {
      setError('Select a file or folder first to rename');
      return;
    }
    const clean = nameInput.trim();
    if (!clean || clean === selectedEntry.name) {
      setError('Type a new name in the input box, then click Rename or press Enter');
      nameInputRef.current?.focus();
      nameInputRef.current?.select();
      return;
    }
    const nextPath = clean.startsWith('/')
      ? clean
      : joinRemotePath(parentRemotePath(selectedEntry.path), clean);
    setError('');
    setBusyMsg(`Renaming "${selectedEntry.name}"...`);
    try {
      await api.sftpRename(targetSessionId, selectedEntry.path, nextPath);
      setSelectedPath(nextPath);
      await loadDir(cwd);
      flashStatus(`Renamed to "${clean}"`);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusyMsg('');
    }
  };

  const handleDelete = () => {
    if (!selectedEntry) {
      setError('Select a file or folder first to delete');
      return;
    }
    setError('');
    setMkdirPromptOpen(false);
    setConfirmDeleteEntry(selectedEntry);
  };

  const executeConfirmedDelete = async () => {
    const target = confirmDeleteEntry;
    if (!target) return;
    setConfirmDeleteEntry(null);
    setError('');
    setBusyMsg(`Deleting "${target.name}"...`);
    try {
      await api.sftpDelete(targetSessionId, target.path);
      setSelectedPath(null);
      setNameInput('');
      setPermsInput('');
      await loadDir(cwd);
      flashStatus(`Deleted "${target.name}"`);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusyMsg('');
    }
  };

  const createFolderByName = async (rawName: string) => {
    const clean = rawName.trim();
    if (!clean) {
      setError('Enter a folder name');
      return;
    }
    const fullPath = joinRemotePath(cwd, clean);
    setError('');
    setBusyMsg(`Creating folder "${clean}"...`);
    try {
      await api.sftpMkdir(targetSessionId, fullPath);
      setMkdirPromptOpen(false);
      setMkdirPromptName('');
      if (nameInput.trim() === clean) setNameInput('');
      await loadDir(cwd);
      flashStatus(`Created folder "${clean}"`);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusyMsg('');
    }
  };

  const handleNewFolder = async () => {
    setError('');
    setConfirmDeleteEntry(null);
    const clean = nameInput.trim();
    if (clean && (!selectedEntry || clean !== selectedEntry.name)) {
      await createFolderByName(clean);
      return;
    }
    setMkdirPromptName('');
    setMkdirPromptOpen(true);
  };

  const handleEditPermissions = async () => {
    if (!selectedEntry) {
      setError('Select a file or folder first');
      return;
    }
    const mode = permsInput.trim();
    if (!mode || !/^[0-7]{3,4}$/.test(mode)) {
      setError('Enter a valid octal mode (e.g. 600, 644, or 755)');
      return;
    }
    setError('');
    setBusyMsg(`Updating permissions on "${selectedEntry.name}"...`);
    try {
      await api.sftpChmod(targetSessionId, selectedEntry.path, mode);
      await loadDir(cwd);
      flashStatus(`Permissions on "${selectedEntry.name}" set to ${mode}`);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusyMsg('');
    }
  };

  const handleShowSize = async () => {
    setError('');
    const dirTargets =
      selectedEntry && selectedEntry.is_dir
        ? [selectedEntry]
        : visibleEntries.filter((e) => e.is_dir).slice(0, 15);

    if (selectedEntry && !selectedEntry.is_dir && dirTargets.length === 0) {
      flashStatus(`${selectedEntry.name}: ${formatBytes(selectedEntry.size)} (${selectedEntry.size.toLocaleString()} B)`);
      return;
    }
    if (dirTargets.length === 0) {
      flashStatus('No folders to calculate in this directory');
      return;
    }

    setBusyMsg('Calculating sizes...');
    try {
      const next: Record<string, number> = { ...calculatedSizes };
      let total = 0;
      for (const item of dirTargets) {
        const res = await api.sftpCalcDirSize(targetSessionId, item.path);
        next[item.path] = res.size;
        total += res.size;
      }
      setCalculatedSizes(next);
      if (selectedEntry && selectedEntry.is_dir) {
        flashStatus(`${selectedEntry.name}: ${formatBytes(next[selectedEntry.path] ?? 0)}`);
      } else if (selectedEntry && !selectedEntry.is_dir) {
        flashStatus(
          `${selectedEntry.name}: ${formatBytes(selectedEntry.size)} · ${dirTargets.length} folder(s) sized`
        );
      } else {
        flashStatus(`Calculated ${dirTargets.length} folder(s) (total ${formatBytes(total)})`);
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusyMsg('');
    }
  };

  const handleDownloadSelected = async () => {
    if (!selectedEntry || selectedEntry.is_dir) {
      setError('Select a file first to download');
      return;
    }
    setError('');
    setBusyMsg(`Downloading "${selectedEntry.name}" to ~/Downloads...`);
    try {
      const res = await api.sftpSaveToDownloads(targetSessionId, selectedEntry.path);
      flashStatus(`Saved to ${res.saved_path}`);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusyMsg('');
    }
  };

  const handleTransferToOtherPane = async () => {
    if (!selectedEntry) {
      setError('Select a file or folder to transfer');
      return;
    }
    setError('');
    try {
      await onRunTransfer({
        srcSessionId: targetSessionId,
        srcPath: selectedEntry.path,
        srcName: selectedEntry.name,
        dstSessionId: otherSessionId,
        dstDir: otherPaneCwd,
        targetSide: side === 'local' ? 'remote' : 'local',
      });
      flashStatus(`Sent "${selectedEntry.name}" → ${otherPaneCwd}`);
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        setError((err as Error).message);
      }
    }
  };

  const handleBrowserFilesUpload = async (files: FileList | File[]) => {
    const list = Array.from(files);
    if (list.length === 0) return;
    setError('');
    setBusyMsg(`Uploading ${list.length} file(s)...`);
    try {
      for (const f of list) {
        await api.sftpUploadWithProgress(targetSessionId, cwd, f, () => {});
      }
      await loadDir(cwd);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusyMsg('');
    }
  };

  const handlePaneDrop = async (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setDropHighlight(false);

    if (draggedItem && draggedItem.side !== side) {
      const srcSess = otherSessionId;
      setError('');
      try {
        await onRunTransfer({
          srcSessionId: srcSess,
          srcPath: draggedItem.entry.path,
          srcName: draggedItem.entry.name,
          dstSessionId: targetSessionId,
          dstDir: cwd,
          targetSide: side,
        });
      } catch (err) {
        if ((err as Error).name !== 'AbortError') {
          setError((err as Error).message);
        }
      } finally {
        onEndDrag();
      }
      return;
    }

    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      await handleBrowserFilesUpload(e.dataTransfer.files);
    }
  };

  const breadcrumbs = splitBreadcrumbs(cwd);

  return (
    <div
      data-sftp-pane={side}
      onDragEnter={(e) => {
        e.preventDefault();
        if (!dropHighlight) setDropHighlight(true);
      }}
      onDragOver={(e) => {
        e.preventDefault();
        if (!dropHighlight) setDropHighlight(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) {
          setDropHighlight(false);
        }
      }}
      onDrop={(e) => void handlePaneDrop(e)}
      className={`relative flex min-w-0 flex-1 flex-col rounded-xl border transition-colors overflow-hidden ${
        dropHighlight || isPointerTarget
          ? 'border-cyan-400 bg-slate-900 ring-1 ring-cyan-400/50'
          : 'border-slate-800 bg-slate-900/90'
      }`}
    >
      {(dropHighlight || isPointerTarget) && (
        <div className="pointer-events-none absolute inset-0 z-30 flex flex-col items-center justify-center bg-slate-950/85 backdrop-blur-[1px]">
          <UploadCloud className="h-9 w-9 text-cyan-400 mb-1.5 animate-bounce" />
          <p className="text-xs font-semibold text-white">
            Drop to transfer into {side === 'local' ? 'Left Pane' : 'Right Pane'} ({cwd})
          </p>
        </div>
      )}

      {/* Pane Header Bar with Searchable Endpoint Selector */}
      <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-800 bg-slate-900 px-3 py-2">
        <button
          type="button"
          onClick={() => {
            setPickerOpen(true);
            setServerQuery('');
          }}
          className={`flex max-w-[245px] shrink-0 items-center justify-between gap-2 rounded-md border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs font-semibold hover:border-indigo-500/70 transition-colors ${
            side === 'local' ? 'text-cyan-300' : 'text-sky-300'
          }`}
          title="Search and select server or Localhost"
        >
          <span className="truncate">{currentHostLabel}</span>
          <Search className="h-3.5 w-3.5 shrink-0 text-slate-400" />
        </button>

        {pickerOpen && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 backdrop-blur-[2px] p-4"
            onMouseDown={() => setPickerOpen(false)}
          >
            <div
              className="w-full max-w-md rounded-xl border border-slate-700 bg-slate-900 shadow-2xl overflow-hidden"
              onMouseDown={(e) => e.stopPropagation()}
            >
              <div className="flex items-center gap-2 border-b border-slate-800 px-3.5 py-2.5">
                <Search className="h-4 w-4 text-cyan-400 shrink-0" />
                <input
                  type="text"
                  autoFocus
                  value={serverQuery}
                  onChange={(e) => setServerQuery(e.target.value)}
                  placeholder="Search server by name, IP, user, or folder..."
                  className="w-full bg-transparent text-xs text-white placeholder-slate-500 focus:outline-none"
                />
                {serverQuery && (
                  <button
                    type="button"
                    onClick={() => setServerQuery('')}
                    className="text-slate-400 hover:text-white"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              <div className="max-h-72 overflow-y-auto divide-y divide-slate-800/60">
                <button
                  type="button"
                  onClick={() => {
                    onSelectSessionId('__host__');
                    setPickerOpen(false);
                  }}
                  className={`flex w-full items-center justify-between px-3.5 py-2 text-left text-xs hover:bg-slate-800/80 ${
                    isLocalHost ? 'bg-indigo-500/15 text-cyan-300 font-semibold' : 'text-slate-200'
                  }`}
                >
                  <span>Localhost (This Machine)</span>
                  <span className="font-mono text-[10px] text-slate-400">local</span>
                </button>

                {filteredSessions.map((s) => {
                  const active = targetSessionId === s.id;
                  return (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => {
                        onSelectSessionId(s.id);
                        setPickerOpen(false);
                      }}
                      className={`flex w-full items-center justify-between gap-2 px-3.5 py-2 text-left text-xs hover:bg-slate-800/80 ${
                        active ? 'bg-indigo-500/15 text-sky-300 font-semibold' : 'text-slate-200'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="truncate font-medium">{s.name}</div>
                        <div className="truncate font-mono text-[10px] text-slate-400">
                          {s.username}@{s.host}
                        </div>
                      </div>
                      {s.folder_id && (
                        <span className="shrink-0 rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
                          {s.folder_id}
                        </span>
                      )}
                    </button>
                  );
                })}

                {filteredSessions.length === 0 && (
                  <div className="py-6 text-center text-xs text-slate-500">
                    No matching servers for &ldquo;{serverQuery}&rdquo;
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        <input
          value={pathInput}
          onChange={(e) => setPathInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void loadDir(pathInput);
          }}
          className="min-w-[130px] flex-1 rounded-md border border-slate-700/80 bg-slate-950 px-2.5 py-1 font-mono text-xs text-slate-100 focus:border-indigo-500 focus:outline-none"
        />

        <button
          type="button"
          onClick={() => void loadDir(parentRemotePath(cwd))}
          className="rounded-md border border-slate-700/80 bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:bg-slate-700"
        >
          Up
        </button>
        <button
          type="button"
          onClick={() => void loadDir(pathInput)}
          className="rounded-md border border-slate-700/80 bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:bg-slate-700"
        >
          Go
        </button>
        <button
          type="button"
          onClick={() => void loadDir(cwd)}
          className="rounded-md border border-slate-700/80 bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:bg-slate-700"
        >
          Refresh
        </button>
      </div>

      {/* Breadcrumbs + Filter + Show hidden */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-800/80 bg-slate-950/60 px-3 py-1.5">
        <div className="flex items-center gap-1 overflow-x-auto text-[11px] shrink-0 max-w-[45%]">
          {breadcrumbs.map((crumb, idx) => (
            <div key={crumb.path} className="flex items-center gap-1 shrink-0">
              {idx > 0 && <span className="text-slate-600">&gt;</span>}
              <button
                type="button"
                onClick={() => void loadDir(crumb.path)}
                className="rounded-full border border-slate-700/80 bg-slate-800/80 px-2 py-0.5 font-mono text-[10px] text-slate-200 hover:border-indigo-500/60 hover:text-white"
              >
                {crumb.label}
              </button>
            </div>
          ))}
        </div>

        <input
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder="Filter files..."
          className="min-w-[110px] flex-1 rounded-md border border-slate-800 bg-slate-950 px-2.5 py-1 text-[11px] text-slate-200 focus:border-indigo-500 focus:outline-none"
        />

        <label className="flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer shrink-0 select-none">
          <input
            type="checkbox"
            checked={showHidden}
            onChange={(e) => setShowHidden(e.target.checked)}
            className="rounded border-slate-700 bg-slate-900 text-indigo-500"
          />
          <span>Show hidden</span>
        </label>
      </div>

      {(error || busyMsg || statusMsg) && (
        <div
          className={`flex items-center justify-between px-3 py-1.5 text-[11px] border-b ${
            error
              ? 'border-rose-500/30 bg-rose-500/10 text-rose-300'
              : busyMsg
              ? 'border-cyan-500/30 bg-cyan-500/10 text-cyan-200'
              : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
          }`}
        >
          <span className="truncate">{error || busyMsg || statusMsg}</span>
          {error && (
            <button
              type="button"
              onClick={() => setError('')}
              className="ml-2 text-rose-300 hover:text-white"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>
      )}

      {/* Table Header */}
      <div className="grid grid-cols-[1fr_92px_124px] items-center border-b border-slate-800 bg-slate-900/95 px-3 py-1.5 text-[11px] font-semibold text-slate-300 select-none">
        <span>Name</span>
        <span className="text-right pr-3">Size</span>
        <span className="text-right">Modified</span>
      </div>

      {/* Directory Listing */}
      <div className="flex-1 overflow-y-auto divide-y divide-slate-800/40 bg-slate-950/35 text-xs">
        <div
          onClick={() => void loadDir(parentRemotePath(cwd))}
          className="grid grid-cols-[1fr_92px_124px] items-center px-3 py-1.5 text-slate-300 hover:bg-slate-800/60 cursor-pointer select-none"
        >
          <div className="flex items-center gap-2">
            <ArrowUp className="h-3.5 w-3.5 text-slate-400" />
            <span>Go up</span>
          </div>
          <span />
          <span />
        </div>

        {loading && entries.length === 0 ? (
          <div className="py-10 text-center text-xs text-slate-500">Loading directory...</div>
        ) : visibleEntries.length === 0 ? (
          <div className="py-10 text-center text-xs text-slate-500">Empty directory</div>
        ) : (
          visibleEntries.map((entry) => {
            const isSelected = selectedPath === entry.path;
            const displaySize =
              calculatedSizes[entry.path] !== undefined
                ? formatBytes(calculatedSizes[entry.path])
                : formatBytes(entry.size);

            return (
              <div
                key={entry.path}
                onMouseDown={(e) => {
                  if (e.button !== 0) return;
                  onBeginPointerDrag({ side, entry, startX: e.clientX, startY: e.clientY });
                }}
                onClick={() => handleSelectRow(entry)}
                onDoubleClick={() => {
                  if (entry.is_dir) {
                    void loadDir(entry.path);
                  } else {
                    onOpenEditor(targetSessionId, entry);
                  }
                }}
                className={`grid grid-cols-[1fr_92px_124px] items-center px-3 py-1.5 cursor-pointer select-none transition-colors ${
                  isSelected
                    ? 'bg-indigo-600/25 text-white'
                    : 'text-slate-200 hover:bg-slate-800/60'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0 pr-2">
                  {entry.is_dir ? (
                    <Folder className="h-3.5 w-3.5 shrink-0 text-sky-400 fill-sky-400/20" />
                  ) : (
                    <FileText className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                  )}
                  <span className="truncate text-[12px]">{entry.name}</span>
                </div>
                <span className="text-right pr-3 font-mono text-[11px] text-slate-300">
                  {displaySize}
                </span>
                <span className="text-right font-mono text-[10px] text-slate-400">
                  {formatModTime(entry.mod_time)}
                </span>
              </div>
            );
          })
        )}
      </div>

      {/* Bottom Action Controls */}
      <div className="border-t border-slate-800 bg-slate-900 p-2.5 space-y-2">
        {confirmDeleteEntry && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-500/40 bg-rose-500/15 px-2.5 py-1.5 text-xs">
            <span className="text-rose-200 truncate">
              Delete <span className="font-mono font-semibold text-white">{confirmDeleteEntry.name}</span>?
            </span>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => void executeConfirmedDelete()}
                className="rounded-md bg-rose-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-rose-500"
              >
                Confirm Delete
              </button>
              <button
                type="button"
                onClick={() => setConfirmDeleteEntry(null)}
                className="rounded-md border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] text-slate-300 hover:text-white"
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {mkdirPromptOpen && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void createFolderByName(mkdirPromptName);
            }}
            className="flex items-center gap-1.5 rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-2.5 py-1.5"
          >
            <input
              autoFocus
              value={mkdirPromptName}
              onChange={(e) => setMkdirPromptName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') setMkdirPromptOpen(false);
              }}
              placeholder="New folder name..."
              className="min-w-0 flex-1 rounded border border-slate-700 bg-slate-950 px-2 py-1 font-mono text-xs text-white focus:border-cyan-400 focus:outline-none"
            />
            <button
              type="submit"
              className="rounded-md bg-cyan-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-cyan-500"
            >
              Create
            </button>
            <button
              type="button"
              onClick={() => setMkdirPromptOpen(false)}
              className="rounded-md border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] text-slate-300 hover:text-white"
            >
              Cancel
            </button>
          </form>
        )}

        <div className="grid grid-cols-2 gap-2">
          <input
            ref={nameInputRef}
            value={nameInput}
            onChange={(e) => setNameInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void handleRename();
              }
            }}
            placeholder="Name / new name"
            className="rounded-md border border-slate-700/80 bg-slate-950 px-2.5 py-1 text-xs text-slate-200 focus:border-indigo-500 focus:outline-none"
          />
          <input
            value={permsInput}
            onChange={(e) => setPermsInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void handleEditPermissions();
              }
            }}
            placeholder="Perms (e.g. 755)"
            className="rounded-md border border-slate-700/80 bg-slate-950 px-2.5 py-1 font-mono text-xs text-slate-200 focus:border-indigo-500 focus:outline-none"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => void handleRename()}
            className="rounded-md border border-slate-700/80 bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:bg-slate-700"
          >
            Rename
          </button>
          <button
            type="button"
            onClick={() => {
              void loadDir(cwd).then(() => flashStatus('Refreshed'));
            }}
            className="rounded-md border border-slate-700/80 bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:bg-slate-700"
          >
            Refresh
          </button>
          <button
            type="button"
            onClick={() => handleDelete()}
            className="rounded-md border border-slate-700/80 bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:border-rose-500/50 hover:text-rose-300"
          >
            Delete
          </button>
          <button
            type="button"
            onClick={() => void handleNewFolder()}
            className="rounded-md border border-slate-700/80 bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:bg-slate-700"
          >
            New Folder
          </button>
          <button
            type="button"
            onClick={() => void handleEditPermissions()}
            className="rounded-md border border-slate-700/80 bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:bg-slate-700"
          >
            Edit Permissions
          </button>
          <button
            type="button"
            onClick={() => void handleShowSize()}
            className="rounded-md border border-slate-700/80 bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:bg-slate-700"
          >
            Show Size
          </button>

          {selectedEntry && !selectedEntry.is_dir && (
            <button
              type="button"
              onClick={() => void handleDownloadSelected()}
              className="rounded-md border border-slate-700/80 bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:bg-slate-700"
            >
              Download
            </button>
          )}

          <button
            type="button"
            onClick={() => void handleTransferToOtherPane()}
            title={
              side === 'local'
                ? 'Transfer selected item to Right pane'
                : 'Transfer selected item to Left pane'
            }
            className="ml-auto inline-flex items-center gap-1 rounded-md border border-indigo-500/40 bg-indigo-500/20 px-2.5 py-1 text-[11px] font-medium text-indigo-200 hover:bg-indigo-500/30"
          >
            <ArrowLeftRight className="h-3 w-3" />
            <span>{side === 'local' ? 'Send →' : '← Send'}</span>
          </button>

          <input
            ref={fileInputRef}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => {
              if (e.target.files) void handleBrowserFilesUpload(e.target.files);
              e.target.value = '';
            }}
          />
        </div>
      </div>
    </div>
  );
}

export function SftpCommanderModal({
  sessionId,
  sessions = [],
  onDockToDrawer,
  onClose,
}: SftpCommanderModalProps) {
  const [draggedItem, setDraggedItem] = useState<DragPayload | null>(null);
  const [pointerDrag, setPointerDrag] = useState<{
    side: 'local' | 'remote';
    entry: RemoteEntry;
    startX: number;
    startY: number;
    x: number;
    y: number;
    active: boolean;
  } | null>(null);
  const [pointerHoverSide, setPointerHoverSide] = useState<'local' | 'remote' | null>(null);
  const [transferBanner, setTransferBanner] = useState('');
  const [activeTransfer, setActiveTransfer] = useState<ActiveTransferState | null>(null);
  const transferAbortRef = useRef<AbortController | null>(null);
  const transferSeqRef = useRef(0);
  const transferClearTimerRef = useRef<number | null>(null);

  const runTransfer = useCallback(
    async (req: TransferRequest) => {
      if (transferClearTimerRef.current) {
        window.clearTimeout(transferClearTimerRef.current);
        transferClearTimerRef.current = null;
      }
      transferAbortRef.current?.abort();
      const controller = new AbortController();
      transferAbortRef.current = controller;

      const transferId = ++transferSeqRef.current;
      const startedAt = Date.now();
      const srcLabel = getEndpointLabel(req.srcSessionId, sessions);
      const dstLabel = getEndpointLabel(req.dstSessionId, sessions);

      setTransferBanner('');
      setActiveTransfer({
        id: transferId,
        name: req.srcName,
        srcLabel,
        dstLabel,
        dstDir: req.dstDir,
        currentFile: req.srcName,
        sent: 0,
        total: 0,
        percent: 0,
        filesDone: 0,
        filesTotal: 1,
        startedAt,
        speedBps: 0,
        etaSec: null,
        status: 'running',
      });

      try {
        await api.sftpTransferWithProgress(
          req.srcSessionId,
          req.srcPath,
          req.dstSessionId,
          req.dstDir,
          (p) => {
            if (transferSeqRef.current !== transferId) return;
            const elapsedSec = Math.max(0.15, (Date.now() - startedAt) / 1000);
            const speedBps = p.sent > 0 ? p.sent / elapsedSec : 0;
            const remaining = Math.max(0, p.total - p.sent);
            const etaSec = speedBps > 0 && p.total > 0 && p.percent < 100 ? remaining / speedBps : null;
            setActiveTransfer((prev) => {
              if (!prev || prev.id !== transferId) return prev;
              return {
                ...prev,
                currentFile: p.file_name || prev.currentFile,
                sent: p.sent,
                total: p.total,
                percent: p.percent,
                filesDone: p.files_done,
                filesTotal: p.files_total || prev.filesTotal,
                speedBps,
                etaSec,
              };
            });
          },
          controller.signal
        );

        if (req.targetSide === 'local') setLocalRefreshTick((t) => t + 1);
        else setRemoteRefreshTick((t) => t + 1);

        if (transferSeqRef.current === transferId) {
          setActiveTransfer((prev) =>
            prev && prev.id === transferId
              ? {
                  ...prev,
                  percent: 100,
                  sent: prev.total > prev.sent ? prev.total : prev.sent,
                  etaSec: 0,
                  status: 'done',
                }
              : prev
          );
          transferClearTimerRef.current = window.setTimeout(() => {
            setActiveTransfer((prev) => (prev && prev.id === transferId ? null : prev));
          }, 4000);
        }
      } catch (err) {
        const isAbort = (err as Error).name === 'AbortError' || controller.signal.aborted;
        if (transferSeqRef.current === transferId) {
          setActiveTransfer((prev) =>
            prev && prev.id === transferId
              ? {
                  ...prev,
                  status: isAbort ? 'cancelled' : 'error',
                  error: isAbort ? 'Transfer cancelled' : (err as Error).message,
                }
              : prev
          );
          if (isAbort) {
            transferClearTimerRef.current = window.setTimeout(() => {
              setActiveTransfer((prev) => (prev && prev.id === transferId ? null : prev));
            }, 2500);
          }
        }
        throw err;
      } finally {
        if (transferAbortRef.current === controller) {
          transferAbortRef.current = null;
        }
      }
    },
    [sessions]
  );

  const runTransferRef = useRef(runTransfer);
  runTransferRef.current = runTransfer;

  useEffect(() => {
    return () => {
      transferAbortRef.current?.abort();
      if (transferClearTimerRef.current) {
        window.clearTimeout(transferClearTimerRef.current);
      }
    };
  }, []);
  const [localCwd, setLocalCwd] = useState('.');
  const [remoteCwd, setRemoteCwd] = useState('.');
  const [localRefreshTick, setLocalRefreshTick] = useState(0);
  const [remoteRefreshTick, setRemoteRefreshTick] = useState(0);
  const [editorTarget, setEditorTarget] = useState<{
    sessionId: string;
    path: string;
    content: string;
    mode: string;
  } | null>(null);

  useEscapeKey(onClose, !editorTarget);

  const isLocalOrigin = sessionId === '__local__' || sessionId === '__host__';
  const [leftSessionId, setLeftSessionId] = useState<string>('__host__');
  const [rightSessionId, setRightSessionId] = useState<string>(() =>
    isLocalOrigin ? (sessions[0]?.id || '__host__') : sessionId
  );


  const pointerContextRef = useRef({
    leftSessionId,
    rightSessionId,
    localCwd,
    remoteCwd,
  });
  pointerContextRef.current = {
    leftSessionId,
    rightSessionId,
    localCwd,
    remoteCwd,
  };

  useEffect(() => {
    if (!pointerDrag) return;
    const onMove = (e: MouseEvent) => {
      setPointerDrag((prev) => {
        if (!prev) return null;
        const moved = Math.hypot(e.clientX - prev.startX, e.clientY - prev.startY) >= 6;
        const active = prev.active || moved;
        if (!active) return prev;
        const paneEl = document
          .elementFromPoint(e.clientX, e.clientY)
          ?.closest('[data-sftp-pane]');
        const hover = paneEl?.getAttribute('data-sftp-pane') as 'local' | 'remote' | null;
        setPointerHoverSide(hover && hover !== prev.side ? hover : null);
        return { ...prev, active: true, x: e.clientX, y: e.clientY };
      });
    };
    const onUp = (e: MouseEvent) => {
      const current = pointerDrag;
      setPointerDrag(null);
      setPointerHoverSide(null);
      if (!current.active) return;
      const paneEl = document
        .elementFromPoint(e.clientX, e.clientY)
        ?.closest('[data-sftp-pane]');
      const targetSide = paneEl?.getAttribute('data-sftp-pane') as 'local' | 'remote' | null;
      if (!targetSide || targetSide === current.side) return;

      const ctx = pointerContextRef.current;
      const srcSess = current.side === 'local' ? ctx.leftSessionId : ctx.rightSessionId;
      const dstSess = targetSide === 'local' ? ctx.leftSessionId : ctx.rightSessionId;
      const dstDir = targetSide === 'local' ? ctx.localCwd : ctx.remoteCwd;

      void runTransferRef
        .current({
          srcSessionId: srcSess,
          srcPath: current.entry.path,
          srcName: current.entry.name,
          dstSessionId: dstSess,
          dstDir,
          targetSide,
        })
        .catch(() => {
          // Error is shown in the transfer progress bar
        });
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [pointerDrag]);

    const handleOpenEditor = async (targetSessId: string, entry: RemoteEntry) => {
    try {
      const res = await api.sftpRead(targetSessId, entry.path);
      setEditorTarget({
        sessionId: targetSessId,
        path: res.path,
        content: res.content,
        mode: res.mode,
      });
    } catch (err) {
      window.alert((err as Error).message);
    }
  };

  return (
    <div
      data-modal-backdrop="true"
      onMouseDown={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4 sm:p-6"
    >
      <div
        onMouseDown={(e) => e.stopPropagation()}
        className="flex h-full w-full flex-col rounded-2xl border border-slate-700/90 bg-slate-950 text-slate-100 shadow-2xl overflow-hidden"
      >
      {/* Top Commander Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-slate-900 px-4 py-2.5">
        <div className="flex items-center gap-2">
          <HardDrive className="h-4 w-4 text-sky-400 shrink-0" />
          <span className="text-xs font-semibold uppercase tracking-wider text-slate-200">
            Dual-Pane SFTP Commander
          </span>
          <span className="hidden md:inline text-[11px] text-slate-400">
            · Select Localhost or any SSH server at the top of each pane to transfer files
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              const prevLeft = leftSessionId;
              setLeftSessionId(rightSessionId);
              setRightSessionId(prevLeft);
            }}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs font-medium text-slate-200 hover:border-indigo-500/60 hover:text-white transition-colors"
            title="Swap Left and Right servers"
          >
            <ArrowRightLeft className="h-3.5 w-3.5 text-cyan-400" />
            <span>Swap Panes</span>
          </button>

          <button
            type="button"
            onClick={onDockToDrawer}
            className="inline-flex items-center gap-1 rounded-md border border-sky-500/40 bg-sky-500/15 px-2.5 py-1 text-xs font-medium text-sky-300 hover:bg-sky-500/25 transition-colors"
            title="Return to right-side SFTP panel"
          >
            <Minimize2 className="h-3.5 w-3.5" /> Side Panel
          </button>

          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs font-medium text-slate-200 hover:bg-slate-700 hover:text-white"
            title="Close SFTP Commander"
          >
            <X className="h-3.5 w-3.5" /> Close
          </button>
        </div>
      </div>

      {activeTransfer && (
        <div
          data-sftp-transfer-progress="true"
          className={`border-b px-4 py-2.5 transition-colors ${
            activeTransfer.status === 'error'
              ? 'border-rose-500/35 bg-rose-950/35'
              : activeTransfer.status === 'done'
              ? 'border-emerald-500/35 bg-emerald-950/30'
              : activeTransfer.status === 'cancelled'
              ? 'border-amber-500/35 bg-amber-950/30'
              : 'border-cyan-500/35 bg-slate-900/95'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 min-w-0">
              {activeTransfer.status === 'running' ? (
                <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-cyan-400" />
              ) : activeTransfer.status === 'done' ? (
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
              ) : (
                <AlertCircle
                  className={`h-3.5 w-3.5 shrink-0 ${
                    activeTransfer.status === 'cancelled' ? 'text-amber-400' : 'text-rose-400'
                  }`}
                />
              )}
              <span className="truncate font-semibold text-white" title={activeTransfer.name}>
                {activeTransfer.status === 'done'
                  ? `Copied "${activeTransfer.name}"`
                  : activeTransfer.status === 'cancelled'
                  ? `Cancelled "${activeTransfer.name}"`
                  : activeTransfer.status === 'error'
                  ? `Failed "${activeTransfer.name}"`
                  : `Copying "${activeTransfer.name}"`}
              </span>
              <span className="hidden sm:inline truncate text-[11px] text-slate-400">
                {activeTransfer.srcLabel} → {activeTransfer.dstLabel}:{activeTransfer.dstDir}
              </span>
              {activeTransfer.filesTotal > 1 && (
                <span className="shrink-0 rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
                  {activeTransfer.filesDone}/{activeTransfer.filesTotal} files
                  {activeTransfer.status === 'running' && activeTransfer.currentFile
                    ? ` · ${activeTransfer.currentFile}`
                    : ''}
                </span>
              )}
            </div>

            <div className="flex items-center gap-3 shrink-0 font-mono text-[11px]">
              {activeTransfer.status === 'error' ? (
                <span className="max-w-[320px] truncate text-rose-300" title={activeTransfer.error}>
                  {activeTransfer.error}
                </span>
              ) : (
                <>
                  <span className="text-slate-200">
                    {formatBytes(activeTransfer.sent)}
                    {' / '}
                    {activeTransfer.total > 0
                      ? formatBytes(activeTransfer.total)
                      : activeTransfer.status === 'done'
                      ? formatBytes(activeTransfer.sent)
                      : 'Calculating...'}
                  </span>
                  <span
                    className={`font-bold ${
                      activeTransfer.status === 'done'
                        ? 'text-emerald-300'
                        : activeTransfer.status === 'cancelled'
                        ? 'text-amber-300'
                        : 'text-cyan-300'
                    }`}
                  >
                    {activeTransfer.percent.toFixed(1)}%
                  </span>
                  {activeTransfer.status === 'running' && activeTransfer.speedBps > 0 && (
                    <span className="hidden md:inline text-slate-400">
                      {formatBytes(activeTransfer.speedBps)}/s
                      {activeTransfer.etaSec !== null ? ` · ${formatEta(activeTransfer.etaSec)}` : ''}
                    </span>
                  )}
                </>
              )}

              {activeTransfer.status === 'running' ? (
                <button
                  type="button"
                  onClick={() => transferAbortRef.current?.abort()}
                  className="rounded border border-rose-500/45 bg-rose-500/15 px-2 py-0.5 font-sans text-[11px] font-medium text-rose-200 transition-colors hover:bg-rose-500/25 hover:text-white"
                >
                  Cancel
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setActiveTransfer(null)}
                  className="rounded p-0.5 text-slate-400 hover:bg-slate-800 hover:text-white"
                  title="Dismiss"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>

          <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-800/90">
            <div
              className={`h-full rounded-full transition-[width] duration-150 ease-out ${
                activeTransfer.status === 'error'
                  ? 'bg-rose-500'
                  : activeTransfer.status === 'done'
                  ? 'bg-emerald-400'
                  : activeTransfer.status === 'cancelled'
                  ? 'bg-amber-400'
                  : 'bg-gradient-to-r from-cyan-400 via-sky-400 to-indigo-400'
              }`}
              style={{
                width: `${Math.max(
                  activeTransfer.status === 'running' && activeTransfer.percent < 2 ? 2 : activeTransfer.percent,
                  0
                )}%`,
              }}
            />
          </div>
        </div>
      )}

      {transferBanner && (
        <div className="border-b border-cyan-500/30 bg-cyan-500/15 px-4 py-1.5 text-xs font-medium text-cyan-200">
          {transferBanner}
        </div>
      )}

      {pointerDrag?.active && (
        <div
          style={{ left: pointerDrag.x + 14, top: pointerDrag.y + 14 }}
          className="pointer-events-none fixed z-[60] flex items-center gap-2 rounded-lg border border-cyan-400/70 bg-slate-900/95 px-3 py-1.5 text-xs font-semibold text-cyan-200 shadow-2xl"
        >
          <UploadCloud className="h-3.5 w-3.5 text-cyan-400" />
          <span className="max-w-[240px] truncate">{pointerDrag.entry.name}</span>
          <span className="text-[10px] text-slate-400">→ Drop on target pane</span>
        </div>
      )}

      {/* Dual-Pane Workspace: Left Endpoint <-> Right Endpoint */}
      <div className="flex-1 grid grid-cols-1 lg:grid-cols-2 gap-3 p-3 min-h-0 overflow-hidden bg-slate-950">
        <CommanderPane
          side="local"
          sessions={sessions}
          targetSessionId={leftSessionId}
          onSelectSessionId={setLeftSessionId}
          cwd={localCwd}
          onCwdChange={setLocalCwd}
          otherPaneCwd={remoteCwd}
          otherSessionId={rightSessionId}
          draggedItem={draggedItem}
          onStartDrag={setDraggedItem}
          onEndDrag={() => setDraggedItem(null)}
          isPointerTarget={pointerHoverSide === 'local'}
          onBeginPointerDrag={(payload) =>
            setPointerDrag({
              ...payload,
              x: payload.startX,
              y: payload.startY,
              active: false,
            })
          }
          onTransferSuccess={(targetSide) => {
            if (targetSide === 'remote') setRemoteRefreshTick((t) => t + 1);
            else setLocalRefreshTick((t) => t + 1);
          }}
          onRunTransfer={runTransfer}
          onOpenEditor={(sessId, entry) => void handleOpenEditor(sessId, entry)}
          refreshSignal={localRefreshTick}
        />

        <CommanderPane
          side="remote"
          sessions={sessions}
          targetSessionId={rightSessionId}
          onSelectSessionId={setRightSessionId}
          cwd={remoteCwd}
          onCwdChange={setRemoteCwd}
          otherPaneCwd={localCwd}
          otherSessionId={leftSessionId}
          draggedItem={draggedItem}
          onStartDrag={setDraggedItem}
          onEndDrag={() => setDraggedItem(null)}
          isPointerTarget={pointerHoverSide === 'remote'}
          onBeginPointerDrag={(payload) =>
            setPointerDrag({
              ...payload,
              x: payload.startX,
              y: payload.startY,
              active: false,
            })
          }
          onTransferSuccess={(targetSide) => {
            if (targetSide === 'local') setLocalRefreshTick((t) => t + 1);
            else setRemoteRefreshTick((t) => t + 1);
          }}
          onRunTransfer={runTransfer}
          onOpenEditor={(sessId, entry) => void handleOpenEditor(sessId, entry)}
          refreshSignal={remoteRefreshTick}
        />
      </div>

      {editorTarget && (
        <SftpFileEditorModal
          sessionId={editorTarget.sessionId}
          filePath={editorTarget.path}
          initialContent={editorTarget.content}
          mode={editorTarget.mode}
          onSaved={() => {
            setLocalRefreshTick((t) => t + 1);
            setRemoteRefreshTick((t) => t + 1);
          }}
          onClose={() => setEditorTarget(null)}
        />
      )}
      </div>
    </div>
  );
}
