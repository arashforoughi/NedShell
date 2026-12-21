import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type MouseEvent as ReactMouseEvent } from 'react';
import { useEscapeKey } from '../hooks/usePanelDismiss';
import {
  AlertCircle,
  ArrowLeftRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  ListOrdered,
  Loader2,
  Trash2,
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
  entries?: RemoteEntry[];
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

type TransferQueueRequest =
  | {
      kind: 'transfer';
      srcSessionId: string;
      srcPath: string;
      srcName: string;
      dstSessionId: string;
      dstDir: string;
      targetSide: 'local' | 'remote';
    }
  | {
      kind: 'upload';
      dstSessionId: string;
      dstDir: string;
      targetSide: 'local' | 'remote';
      file: File;
    }
  | {
      kind: 'download';
      srcSessionId: string;
      srcPath: string;
      srcName: string;
    };

interface QueueTransferItem {
  id: number;
  request: TransferQueueRequest;
  kind: 'transfer' | 'upload' | 'download';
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
  startedAt: number | null;
  speedBps: number;
  etaSec: number | null;
  status: 'queued' | 'running' | 'done' | 'error' | 'cancelled';
  error?: string;
  savedPath?: string;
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
  onEnqueueTransfers: (reqs: TransferQueueRequest[]) => void;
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
  onEnqueueTransfers,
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
  const [confirmDeleteEntries, setConfirmDeleteEntries] = useState<RemoteEntry[]>([]);
  const [selectedPaths, setSelectedPaths] = useState<string[]>([]);
  const lastClickedIdxRef = useRef<number | null>(null);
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
    setSelectedPaths([]);
    lastClickedIdxRef.current = null;
    setNameInput('');
    setPermsInput('');
    void loadDir('.');
  }, [loadDir]);

  useEffect(() => {
    setSelectedPaths([]);
    lastClickedIdxRef.current = null;
  }, [cwd, targetSessionId]);

  useEffect(() => {
    if (refreshSignal > 0) {
      void loadDir(cwd);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshSignal]);

  const visibleEntries = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return entries.filter((item) => {
      if (!showHidden && item.name.startsWith('.')) return false;
      if (q && !item.name.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [entries, filter, showHidden]);

  const selectedPathSet = useMemo(() => new Set(selectedPaths), [selectedPaths]);

  const selectedEntries = useMemo(() => {
    if (selectedPaths.length > 0) {
      return visibleEntries.filter((e) => selectedPathSet.has(e.path));
    }
    const single = visibleEntries.find((e) => e.path === selectedPath);
    return single ? [single] : [];
  }, [visibleEntries, selectedPaths.length, selectedPathSet, selectedPath]);

  const selectedEntry = useMemo(
    () => entries.find((e) => e.path === selectedPath) || selectedEntries[0] || null,
    [entries, selectedPath, selectedEntries]
  );

  const allVisibleSelected =
    visibleEntries.length > 0 && visibleEntries.every((e) => selectedPathSet.has(e.path));

  const syncPrimarySelection = (entry: RemoteEntry | null) => {
    setSelectedPath(entry ? entry.path : null);
    setNameInput(entry ? entry.name : '');
    setPermsInput(entry && entry.octal_mode ? entry.octal_mode.replace(/^0/, '') : '');
  };

  const handleSelectRow = (entry: RemoteEntry, idx: number, e: ReactMouseEvent<HTMLDivElement>) => {
    if (e.shiftKey && lastClickedIdxRef.current !== null) {
      const start = Math.min(lastClickedIdxRef.current, idx);
      const end = Math.max(lastClickedIdxRef.current, idx);
      const rangePaths = visibleEntries.slice(start, end + 1).map((item) => item.path);
      setSelectedPaths(rangePaths);
      syncPrimarySelection(entry);
      return;
    }
    if (e.metaKey || e.ctrlKey) {
      setSelectedPaths((prev) => {
        const exists = prev.includes(entry.path);
        const next = exists ? prev.filter((p) => p !== entry.path) : [...prev, entry.path];
        if (!exists) {
          syncPrimarySelection(entry);
        } else if (selectedPath === entry.path) {
          const fallback = visibleEntries.find((item) => next.includes(item.path)) || null;
          syncPrimarySelection(fallback);
        }
        return next;
      });
      lastClickedIdxRef.current = idx;
      return;
    }
    setSelectedPaths([entry.path]);
    syncPrimarySelection(entry);
    lastClickedIdxRef.current = idx;
  };

  const toggleRowCheckbox = (entry: RemoteEntry, idx: number) => {
    setSelectedPaths((prev) => {
      const exists = prev.includes(entry.path);
      const next = exists ? prev.filter((p) => p !== entry.path) : [...prev, entry.path];
      if (!exists) {
        syncPrimarySelection(entry);
      } else if (selectedPath === entry.path) {
        const fallback = visibleEntries.find((item) => next.includes(item.path)) || null;
        syncPrimarySelection(fallback);
      }
      return next;
    });
    lastClickedIdxRef.current = idx;
  };

  const toggleSelectAllVisible = () => {
    if (allVisibleSelected) {
      setSelectedPaths([]);
      syncPrimarySelection(null);
    } else {
      setSelectedPaths(visibleEntries.map((e) => e.path));
      syncPrimarySelection(visibleEntries[0] || null);
    }
  };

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
    if (selectedEntries.length === 0) {
      setError('Select one or more files or folders first to delete');
      return;
    }
    setError('');
    setMkdirPromptOpen(false);
    setConfirmDeleteEntries(selectedEntries);
  };

  const executeConfirmedDelete = async () => {
    const targets = confirmDeleteEntries;
    if (targets.length === 0) return;
    setConfirmDeleteEntries([]);
    setError('');
    setBusyMsg(
      targets.length === 1
        ? `Deleting "${targets[0].name}"...`
        : `Deleting ${targets.length} selected items...`
    );
    try {
      for (const target of targets) {
        await api.sftpDelete(targetSessionId, target.path);
      }
      setSelectedPaths([]);
      syncPrimarySelection(null);
      await loadDir(cwd);
      flashStatus(
        targets.length === 1
          ? `Deleted "${targets[0].name}"`
          : `Deleted ${targets.length} items`
      );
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
    setConfirmDeleteEntries([]);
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

  const handleDownloadSelected = () => {
    if (selectedEntries.length === 0) {
      setError('Select one or more files or folders first to download');
      return;
    }
    setError('');
    onEnqueueTransfers(
      selectedEntries.map((entry) => ({
        kind: 'download' as const,
        srcSessionId: targetSessionId,
        srcPath: entry.path,
        srcName: entry.name,
      }))
    );
    flashStatus(
      selectedEntries.length === 1
        ? `Queued download "${selectedEntries[0].name}" → ~/Downloads`
        : `Queued ${selectedEntries.length} downloads → ~/Downloads`
    );
  };

  const handleTransferToOtherPane = () => {
    if (selectedEntries.length === 0) {
      setError('Select one or more files or folders to transfer');
      return;
    }
    setError('');
    const targetSide = side === 'local' ? 'remote' : 'local';
    onEnqueueTransfers(
      selectedEntries.map((entry) => ({
        kind: 'transfer' as const,
        srcSessionId: targetSessionId,
        srcPath: entry.path,
        srcName: entry.name,
        dstSessionId: otherSessionId,
        dstDir: otherPaneCwd,
        targetSide,
      }))
    );
    flashStatus(
      selectedEntries.length === 1
        ? `Queued "${selectedEntries[0].name}" → ${otherPaneCwd}`
        : `Queued ${selectedEntries.length} items → ${otherPaneCwd}`
    );
  };

  const handleBrowserFilesUpload = (files: FileList | File[]) => {
    const list = Array.from(files);
    if (list.length === 0) return;
    setError('');
    onEnqueueTransfers(
      list.map((file) => ({
        kind: 'upload' as const,
        dstSessionId: targetSessionId,
        dstDir: cwd,
        targetSide: side,
        file,
      }))
    );
    flashStatus(
      list.length === 1
        ? `Queued upload "${list[0].name}" → ${cwd}`
        : `Queued ${list.length} uploads → ${cwd}`
    );
  };

  const handlePaneDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setDropHighlight(false);

    if (draggedItem && draggedItem.side !== side) {
      const srcSess = otherSessionId;
      const items = draggedItem.entries && draggedItem.entries.length > 0
        ? draggedItem.entries
        : [draggedItem.entry];
      setError('');
      onEnqueueTransfers(
        items.map((entry) => ({
          kind: 'transfer' as const,
          srcSessionId: srcSess,
          srcPath: entry.path,
          srcName: entry.name,
          dstSessionId: targetSessionId,
          dstDir: cwd,
          targetSide: side,
        }))
      );
      onEndDrag();
      return;
    }

    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      handleBrowserFilesUpload(e.dataTransfer.files);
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
      <div className="grid grid-cols-[26px_1fr_92px_124px] items-center border-b border-slate-800 bg-slate-900/95 px-3 py-1.5 text-[11px] font-semibold text-slate-300 select-none">
        <input
          type="checkbox"
          checked={allVisibleSelected}
          onChange={toggleSelectAllVisible}
          title={allVisibleSelected ? 'Clear selection' : 'Select all visible items'}
          className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-900 text-indigo-500 cursor-pointer"
        />
        <div className="flex items-center gap-2 min-w-0">
          <span>Name</span>
          {selectedEntries.length > 1 && (
            <span className="inline-flex items-center gap-1 rounded bg-indigo-500/20 px-1.5 py-0 text-[10px] font-medium text-indigo-200">
              <span>{selectedEntries.length} selected</span>
              <button
                type="button"
                onClick={() => {
                  setSelectedPaths([]);
                  syncPrimarySelection(null);
                }}
                className="text-indigo-300 hover:text-white"
                title="Clear selection"
              >
                ×
              </button>
            </span>
          )}
        </div>
        <span className="text-right pr-3">Size</span>
        <span className="text-right">Modified</span>
      </div>

      {/* Directory Listing */}
      <div className="flex-1 overflow-y-auto divide-y divide-slate-800/40 bg-slate-950/35 text-xs">
        <div
          onClick={() => void loadDir(parentRemotePath(cwd))}
          className="grid grid-cols-[26px_1fr_92px_124px] items-center px-3 py-1.5 text-slate-300 hover:bg-slate-800/60 cursor-pointer select-none"
        >
          <span />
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
          visibleEntries.map((entry, idx) => {
            const isSelected = selectedPathSet.has(entry.path) || selectedPath === entry.path;
            const displaySize =
              calculatedSizes[entry.path] !== undefined
                ? formatBytes(calculatedSizes[entry.path])
                : formatBytes(entry.size);

            return (
              <div
                key={entry.path}
                onMouseDown={(e) => {
                  if (e.button !== 0) return;
                  if ((e.target as HTMLElement).closest('input[type="checkbox"]')) return;
                  const dragList =
                    selectedPathSet.has(entry.path) && selectedEntries.length > 1
                      ? selectedEntries
                      : [entry];
                  onBeginPointerDrag({
                    side,
                    entry,
                    entries: dragList,
                    startX: e.clientX,
                    startY: e.clientY,
                  });
                }}
                onClick={(e) => handleSelectRow(entry, idx, e)}
                onDoubleClick={() => {
                  if (entry.is_dir) {
                    void loadDir(entry.path);
                  } else {
                    onOpenEditor(targetSessionId, entry);
                  }
                }}
                className={`grid grid-cols-[26px_1fr_92px_124px] items-center px-3 py-1.5 cursor-pointer select-none transition-colors ${
                  isSelected
                    ? 'bg-indigo-600/25 text-white'
                    : 'text-slate-200 hover:bg-slate-800/60'
                }`}
              >
                <input
                  type="checkbox"
                  checked={selectedPathSet.has(entry.path)}
                  onChange={() => toggleRowCheckbox(entry, idx)}
                  onClick={(e) => e.stopPropagation()}
                  className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-900 text-indigo-500 cursor-pointer"
                />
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
        {confirmDeleteEntries.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-500/40 bg-rose-500/15 px-2.5 py-1.5 text-xs">
            <span className="text-rose-200 truncate">
              {confirmDeleteEntries.length === 1 ? (
                <>
                  Delete{' '}
                  <span className="font-mono font-semibold text-white">
                    {confirmDeleteEntries[0].name}
                  </span>
                  ?
                </>
              ) : (
                <>
                  Delete{' '}
                  <span className="font-mono font-semibold text-white">
                    {confirmDeleteEntries.length} selected items
                  </span>
                  ?
                </>
              )}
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
                onClick={() => setConfirmDeleteEntries([])}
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

          {selectedEntries.length > 0 && (
            <button
              type="button"
              onClick={() => handleDownloadSelected()}
              className="inline-flex items-center gap-1 rounded-md border border-slate-700/80 bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:bg-slate-700"
              title="Download selected item(s) to ~/Downloads with live progress"
            >
              <Download className="h-3 w-3" />
              <span>
                {selectedEntries.length > 1 ? `Download (${selectedEntries.length})` : 'Download'}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={() => handleTransferToOtherPane()}
            title={
              side === 'local'
                ? 'Queue selected item(s) to Right pane'
                : 'Queue selected item(s) to Left pane'
            }
            className="ml-auto inline-flex items-center gap-1 rounded-md border border-indigo-500/40 bg-indigo-500/20 px-2.5 py-1 text-[11px] font-medium text-indigo-200 hover:bg-indigo-500/30"
          >
            <ArrowLeftRight className="h-3 w-3" />
            <span>
              {selectedEntries.length > 1
                ? side === 'local'
                  ? `Send ${selectedEntries.length} →`
                  : `← Send ${selectedEntries.length}`
                : side === 'local'
                ? 'Send →'
                : '← Send'}
            </span>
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
    entries?: RemoteEntry[];
    startX: number;
    startY: number;
    x: number;
    y: number;
    active: boolean;
  } | null>(null);
  const [pointerHoverSide, setPointerHoverSide] = useState<'local' | 'remote' | null>(null);
  const [transferQueue, setTransferQueue] = useState<QueueTransferItem[]>([]);
  const [queueExpanded, setQueueExpanded] = useState(false);
  const transferQueueRef = useRef<QueueTransferItem[]>([]);
  const transferAbortRef = useRef<AbortController | null>(null);
  const transferSeqRef = useRef(0);
  const queueWorkerRunningRef = useRef(false);
  const cancelledAllRef = useRef(false);
  const transferClearTimerRef = useRef<number | null>(null);

  const updateQueue = useCallback((updater: (prev: QueueTransferItem[]) => QueueTransferItem[]) => {
    setTransferQueue((prev) => {
      const next = updater(prev);
      transferQueueRef.current = next;
      return next;
    });
  }, []);

  const drainTransferQueue = useCallback(async () => {
    if (queueWorkerRunningRef.current) return;
    queueWorkerRunningRef.current = true;
    cancelledAllRef.current = false;

    if (transferClearTimerRef.current) {
      window.clearTimeout(transferClearTimerRef.current);
      transferClearTimerRef.current = null;
    }

    try {
      while (true) {
        const nextItem = transferQueueRef.current.find((it) => it.status === 'queued');
        if (!nextItem) break;

        const itemId = nextItem.id;
        const req = nextItem.request;
        const startedAt = Date.now();
        const controller = new AbortController();
        transferAbortRef.current = controller;

        updateQueue((prev) =>
          prev.map((it) =>
            it.id === itemId
              ? { ...it, status: 'running', startedAt, percent: 0, sent: 0, speedBps: 0, etaSec: null }
              : it
          )
        );

        const applyProgress = (
          sent: number,
          total: number,
          percent: number,
          fileName?: string,
          filesDone?: number,
          filesTotal?: number
        ) => {
          const elapsedSec = Math.max(0.15, (Date.now() - startedAt) / 1000);
          const speedBps = sent > 0 ? sent / elapsedSec : 0;
          const remaining = Math.max(0, total - sent);
          const etaSec = speedBps > 0 && total > 0 && percent < 100 ? remaining / speedBps : null;
          updateQueue((prev) =>
            prev.map((it) =>
              it.id === itemId
                ? {
                    ...it,
                    currentFile: fileName || it.currentFile,
                    sent,
                    total: total > 0 ? total : it.total,
                    percent,
                    filesDone: filesDone ?? it.filesDone,
                    filesTotal: filesTotal || it.filesTotal,
                    speedBps,
                    etaSec,
                  }
                : it
            )
          );
        };

        try {
          if (req.kind === 'transfer') {
            await api.sftpTransferWithProgress(
              req.srcSessionId,
              req.srcPath,
              req.dstSessionId,
              req.dstDir,
              (p) => applyProgress(p.sent, p.total, p.percent, p.file_name, p.files_done, p.files_total),
              controller.signal
            );
            if (req.targetSide === 'local') setLocalRefreshTick((t) => t + 1);
            else setRemoteRefreshTick((t) => t + 1);

            updateQueue((prev) =>
              prev.map((it) =>
                it.id === itemId
                  ? {
                      ...it,
                      percent: 100,
                      sent: it.total > it.sent ? it.total : it.sent,
                      etaSec: 0,
                      status: 'done',
                    }
                  : it
              )
            );
          } else if (req.kind === 'upload') {
            await api.sftpUploadWithProgress(
              req.dstSessionId,
              req.dstDir,
              req.file,
              (pct) => {
                applyProgress(
                  Math.round((pct / 100) * req.file.size),
                  req.file.size,
                  pct,
                  req.file.name,
                  pct >= 100 ? 1 : 0,
                  1
                );
              },
              {
                onBytes: (loaded, total) => {
                  const pct = total > 0 ? Math.min(99.9, (loaded / total) * 100) : 0;
                  applyProgress(loaded, total, pct, req.file.name, 0, 1);
                },
                signal: controller.signal,
              }
            );
            if (req.targetSide === 'local') setLocalRefreshTick((t) => t + 1);
            else setRemoteRefreshTick((t) => t + 1);

            updateQueue((prev) =>
              prev.map((it) =>
                it.id === itemId
                  ? {
                      ...it,
                      sent: req.file.size,
                      total: req.file.size,
                      percent: 100,
                      filesDone: 1,
                      filesTotal: 1,
                      etaSec: 0,
                      status: 'done',
                    }
                  : it
              )
            );
          } else {
            const res = await api.sftpSaveToDownloadsWithProgress(
              req.srcSessionId,
              req.srcPath,
              (p) => applyProgress(p.sent, p.total, p.percent, p.file_name, p.files_done, p.files_total),
              controller.signal
            );
            updateQueue((prev) =>
              prev.map((it) =>
                it.id === itemId
                  ? {
                      ...it,
                      percent: 100,
                      sent: it.total > it.sent ? it.total : it.sent,
                      etaSec: 0,
                      savedPath: res.saved_path,
                      status: 'done',
                    }
                  : it
              )
            );
          }
        } catch (err) {
          const isAbort = (err as Error).name === 'AbortError' || controller.signal.aborted;
          updateQueue((prev) =>
            prev.map((it) =>
              it.id === itemId
                ? {
                    ...it,
                    status: isAbort ? 'cancelled' : 'error',
                    error: isAbort ? 'Transfer cancelled' : (err as Error).message,
                  }
                : it
            )
          );
          if (cancelledAllRef.current) {
            break;
          }
        } finally {
          if (transferAbortRef.current === controller) {
            transferAbortRef.current = null;
          }
        }
      }
    } finally {
      queueWorkerRunningRef.current = false;
      const snapshot = transferQueueRef.current;
      const hasActive = snapshot.some((it) => it.status === 'running' || it.status === 'queued');
      const hasErrors = snapshot.some((it) => it.status === 'error');
      if (!hasActive && !hasErrors && snapshot.length > 0) {
        transferClearTimerRef.current = window.setTimeout(() => {
          setTransferQueue((prev) => {
            const stillBusy = prev.some((it) => it.status === 'running' || it.status === 'queued' || it.status === 'error');
            if (stillBusy) return prev;
            transferQueueRef.current = [];
            return [];
          });
          setQueueExpanded(false);
        }, 5500);
      }
    }
  }, [updateQueue]);

  const enqueueTransfers = useCallback(
    (reqs: TransferQueueRequest[]) => {
      if (reqs.length === 0) return;
      const created: QueueTransferItem[] = reqs.map((req) => {
        const id = ++transferSeqRef.current;
        if (req.kind === 'transfer') {
          return {
            id,
            request: req,
            kind: 'transfer',
            name: req.srcName,
            srcLabel: getEndpointLabel(req.srcSessionId, sessions),
            dstLabel: getEndpointLabel(req.dstSessionId, sessions),
            dstDir: req.dstDir,
            currentFile: req.srcName,
            sent: 0,
            total: 0,
            percent: 0,
            filesDone: 0,
            filesTotal: 1,
            startedAt: null,
            speedBps: 0,
            etaSec: null,
            status: 'queued',
          };
        }
        if (req.kind === 'upload') {
          return {
            id,
            request: req,
            kind: 'upload',
            name: req.file.name,
            srcLabel: 'Browser Upload',
            dstLabel: getEndpointLabel(req.dstSessionId, sessions),
            dstDir: req.dstDir,
            currentFile: req.file.name,
            sent: 0,
            total: req.file.size,
            percent: 0,
            filesDone: 0,
            filesTotal: 1,
            startedAt: null,
            speedBps: 0,
            etaSec: null,
            status: 'queued',
          };
        }
        return {
          id,
          request: req,
          kind: 'download',
          name: req.srcName,
          srcLabel: getEndpointLabel(req.srcSessionId, sessions),
          dstLabel: 'Localhost',
          dstDir: '~/Downloads',
          currentFile: req.srcName,
          sent: 0,
          total: 0,
          percent: 0,
          filesDone: 0,
          filesTotal: 1,
          startedAt: null,
          speedBps: 0,
          etaSec: null,
          status: 'queued',
        };
      });

      updateQueue((prev) => [...prev, ...created]);
      void drainTransferQueue();
    },
    [sessions, updateQueue, drainTransferQueue]
  );

  const enqueueTransfersRef = useRef(enqueueTransfers);
  enqueueTransfersRef.current = enqueueTransfers;

  const cancelAllTransfers = useCallback(() => {
    cancelledAllRef.current = true;
    updateQueue((prev) =>
      prev.map((it) =>
        it.status === 'queued'
          ? { ...it, status: 'cancelled', error: 'Cancelled' }
          : it
      )
    );
    transferAbortRef.current?.abort();
  }, [updateQueue]);

  const removeQueuedItem = useCallback(
    (id: number) => {
      updateQueue((prev) => prev.filter((it) => it.id !== id));
    },
    [updateQueue]
  );

  const clearFinishedTransfers = useCallback(() => {
    updateQueue((prev) =>
      prev.filter((it) => it.status === 'running' || it.status === 'queued')
    );
  }, [updateQueue]);

  useEffect(() => {
    return () => {
      cancelledAllRef.current = true;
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

      const draggedList =
        current.entries && current.entries.length > 0 ? current.entries : [current.entry];
      enqueueTransfersRef.current(
        draggedList.map((entry) => ({
          kind: 'transfer' as const,
          srcSessionId: srcSess,
          srcPath: entry.path,
          srcName: entry.name,
          dstSessionId: dstSess,
          dstDir,
          targetSide,
        }))
      );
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

      {transferQueue.length > 0 && (() => {
        const runningItem = transferQueue.find((it) => it.status === 'running') || null;
        const primaryItem = runningItem || transferQueue[transferQueue.length - 1];
        const queuedCount = transferQueue.filter((it) => it.status === 'queued').length;
        const doneCount = transferQueue.filter((it) => it.status === 'done').length;
        const errorCount = transferQueue.filter((it) => it.status === 'error').length;
        const hasPendingOrRunning = Boolean(runningItem) || queuedCount > 0;

        const verbFor = (it: QueueTransferItem) => {
          if (it.status === 'done') {
            return it.kind === 'upload' ? 'Uploaded' : it.kind === 'download' ? 'Downloaded' : 'Copied';
          }
          if (it.status === 'cancelled') return 'Cancelled';
          if (it.status === 'error') return 'Failed';
          if (it.status === 'queued') return 'Queued';
          return it.kind === 'upload' ? 'Uploading' : it.kind === 'download' ? 'Downloading' : 'Copying';
        };

        return (
          <div
            data-sftp-transfer-progress="true"
            className={`border-b transition-colors ${
              primaryItem.status === 'error'
                ? 'border-rose-500/35 bg-rose-950/35'
                : primaryItem.status === 'done' && !hasPendingOrRunning
                ? 'border-emerald-500/35 bg-emerald-950/30'
                : primaryItem.status === 'cancelled' && !hasPendingOrRunning
                ? 'border-amber-500/35 bg-amber-950/30'
                : 'border-cyan-500/35 bg-slate-900/95'
            }`}
          >
            <div className="px-4 py-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 min-w-0">
                  {primaryItem.status === 'running' ? (
                    <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-cyan-400" />
                  ) : primaryItem.status === 'done' ? (
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                  ) : (
                    <AlertCircle
                      className={`h-3.5 w-3.5 shrink-0 ${
                        primaryItem.status === 'cancelled' ? 'text-amber-400' : 'text-rose-400'
                      }`}
                    />
                  )}
                  <span className="truncate font-semibold text-white" title={primaryItem.name}>
                    {verbFor(primaryItem)} &quot;{primaryItem.name}&quot;
                  </span>
                  <span className="hidden sm:inline truncate text-[11px] text-slate-400">
                    {primaryItem.srcLabel} → {primaryItem.dstLabel}:{primaryItem.dstDir}
                  </span>
                  {primaryItem.filesTotal > 1 && (
                    <span className="shrink-0 rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
                      {primaryItem.filesDone}/{primaryItem.filesTotal} files
                      {primaryItem.status === 'running' && primaryItem.currentFile
                        ? ` · ${primaryItem.currentFile}`
                        : ''}
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2.5 shrink-0 font-mono text-[11px]">
                  {primaryItem.status === 'error' ? (
                    <span className="max-w-[280px] truncate text-rose-300" title={primaryItem.error}>
                      {primaryItem.error}
                    </span>
                  ) : (
                    <>
                      <span className="text-slate-200">
                        {formatBytes(primaryItem.sent)}
                        {' / '}
                        {primaryItem.total > 0
                          ? formatBytes(primaryItem.total)
                          : primaryItem.status === 'done'
                          ? formatBytes(primaryItem.sent)
                          : 'Calculating...'}
                      </span>
                      <span
                        className={`font-bold ${
                          primaryItem.status === 'done'
                            ? 'text-emerald-300'
                            : primaryItem.status === 'cancelled'
                            ? 'text-amber-300'
                            : 'text-cyan-300'
                        }`}
                      >
                        {primaryItem.percent.toFixed(1)}%
                      </span>
                      {primaryItem.status === 'running' && primaryItem.speedBps > 0 && (
                        <span className="hidden md:inline text-slate-400">
                          {formatBytes(primaryItem.speedBps)}/s
                          {primaryItem.etaSec !== null ? ` · ${formatEta(primaryItem.etaSec)}` : ''}
                        </span>
                      )}
                    </>
                  )}

                  {transferQueue.length > 1 && (
                    <button
                      type="button"
                      onClick={() => setQueueExpanded((v) => !v)}
                      className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800/90 px-2 py-0.5 font-sans text-[11px] font-medium text-slate-200 hover:border-slate-600 hover:text-white"
                      title="Expand or collapse transfer queue"
                    >
                      <ListOrdered className="h-3 w-3 text-cyan-400" />
                      <span>
                        Queue ({doneCount}/{transferQueue.length}
                        {queuedCount > 0 ? ` · ${queuedCount} left` : ''}
                        {errorCount > 0 ? ` · ${errorCount} err` : ''})
                      </span>
                      {queueExpanded ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                    </button>
                  )}

                  {primaryItem.status === 'running' ? (
                    <>
                      <button
                        type="button"
                        onClick={() => transferAbortRef.current?.abort()}
                        className="rounded border border-rose-500/45 bg-rose-500/15 px-2 py-0.5 font-sans text-[11px] font-medium text-rose-200 transition-colors hover:bg-rose-500/25 hover:text-white"
                      >
                        Cancel
                      </button>
                      {queuedCount > 0 && (
                        <button
                          type="button"
                          onClick={cancelAllTransfers}
                          className="rounded border border-rose-500/45 bg-rose-600/25 px-2 py-0.5 font-sans text-[11px] font-medium text-rose-100 transition-colors hover:bg-rose-600/40"
                        >
                          Cancel All
                        </button>
                      )}
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        clearFinishedTransfers();
                        setQueueExpanded(false);
                      }}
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
                    primaryItem.status === 'error'
                      ? 'bg-rose-500'
                      : primaryItem.status === 'done'
                      ? 'bg-emerald-400'
                      : primaryItem.status === 'cancelled'
                      ? 'bg-amber-400'
                      : 'bg-gradient-to-r from-cyan-400 via-sky-400 to-indigo-400'
                  }`}
                  style={{
                    width: `${Math.max(
                      primaryItem.status === 'running' && primaryItem.percent < 2 ? 2 : primaryItem.percent,
                      0
                    )}%`,
                  }}
                />
              </div>
            </div>

            {queueExpanded && transferQueue.length > 1 && (
              <div className="max-h-44 overflow-y-auto border-t border-slate-800/90 bg-slate-950/75 px-4 py-2 space-y-1.5 text-[11px]">
                <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-slate-400 pb-0.5">
                  <span>Transfer Queue ({transferQueue.length} items)</span>
                  <button
                    type="button"
                    onClick={clearFinishedTransfers}
                    className="rounded px-1.5 py-0.5 font-sans normal-case text-slate-300 hover:bg-slate-800 hover:text-white"
                  >
                    Clear Finished
                  </button>
                </div>
                {transferQueue.map((item) => (
                  <div
                    key={item.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-slate-800/80 bg-slate-900/70 px-2.5 py-1.5"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      {item.status === 'running' ? (
                        <Loader2 className="h-3 w-3 shrink-0 animate-spin text-cyan-400" />
                      ) : item.status === 'done' ? (
                        <CheckCircle2 className="h-3 w-3 shrink-0 text-emerald-400" />
                      ) : item.status === 'queued' ? (
                        <ListOrdered className="h-3 w-3 shrink-0 text-slate-400" />
                      ) : (
                        <AlertCircle
                          className={`h-3 w-3 shrink-0 ${
                            item.status === 'cancelled' ? 'text-amber-400' : 'text-rose-400'
                          }`}
                        />
                      )}
                      <span className="truncate font-medium text-slate-200">{item.name}</span>
                      <span className="hidden md:inline truncate text-[10px] text-slate-500">
                        {item.srcLabel} → {item.dstLabel}:{item.dstDir}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0 font-mono text-[10px]">
                      {item.status === 'error' ? (
                        <span className="max-w-[180px] truncate text-rose-300" title={item.error}>
                          {item.error}
                        </span>
                      ) : item.status === 'queued' ? (
                        <span className="text-slate-400">Queued</span>
                      ) : item.status === 'cancelled' ? (
                        <span className="text-amber-300">Cancelled</span>
                      ) : (
                        <span className={item.status === 'done' ? 'text-emerald-300' : 'text-cyan-300'}>
                          {item.percent.toFixed(0)}%
                        </span>
                      )}
                      {item.status === 'queued' && (
                        <button
                          type="button"
                          onClick={() => removeQueuedItem(item.id)}
                          className="rounded p-0.5 text-slate-500 hover:bg-slate-800 hover:text-rose-300"
                          title="Remove from queue"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      })()}

      {pointerDrag?.active && (
        <div
          style={{ left: pointerDrag.x + 14, top: pointerDrag.y + 14 }}
          className="pointer-events-none fixed z-[60] flex items-center gap-2 rounded-lg border border-cyan-400/70 bg-slate-900/95 px-3 py-1.5 text-xs font-semibold text-cyan-200 shadow-2xl"
        >
          <UploadCloud className="h-3.5 w-3.5 text-cyan-400" />
          <span className="max-w-[240px] truncate">
            {pointerDrag.entries && pointerDrag.entries.length > 1
              ? `${pointerDrag.entry.name} (+ ${pointerDrag.entries.length - 1} more)`
              : pointerDrag.entry.name}
          </span>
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
          onEnqueueTransfers={enqueueTransfers}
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
          onEnqueueTransfers={enqueueTransfers}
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
