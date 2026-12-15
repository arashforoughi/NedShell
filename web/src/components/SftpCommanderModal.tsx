import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { useEscapeKey } from '../hooks/usePanelDismiss';
import {
  ArrowLeftRight,
  ArrowRightLeft,
  ArrowUp,
  FileText,
  Folder,
  HardDrive,
  Minimize2,
  Star,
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

const LOCAL_FAV_KEY = 'nedshell_sftp_favs_local_v1';
const REMOTE_FAV_KEY = 'nedshell_sftp_favs_remote_v1';

function loadFavorites(key: string): string[] {
  try {
    const raw = localStorage.getItem(key);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function saveFavorites(key: string, items: string[]) {
  try {
    localStorage.setItem(key, JSON.stringify(items));
  } catch {
    // ignore storage errors
  }
}

function joinRemotePath(base: string, child: string): string {
  if (child.startsWith('/')) return child;
  const cleanBase = base === '/' ? '' : base.replace(/\/+$/, '');
  return `${cleanBase}/${child}`;
}

function parentRemotePath(p: string): string {
  const clean = p.replace(/\/+$/, '');
  if (!clean || clean === '/') return '/';
  const idx = clean.lastIndexOf('/');
  return idx <= 0 ? '/' : clean.slice(0, idx);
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
  const clean = cwd.trim();
  if (!clean || clean === '.') return [{ label: '/', path: '/' }];
  const parts = clean.split('/').filter(Boolean);
  const crumbs: Array<{ label: string; path: string }> = [{ label: '/', path: '/' }];
  let acc = '';
  for (const part of parts) {
    acc += `/${part}`;
    crumbs.push({ label: part, path: acc });
  }
  return crumbs;
}

interface CommanderPaneProps {
  side: 'local' | 'remote';
  sessions: Session[];
  targetSessionId: string;
  onSelectSessionId: (nextId: string) => void;
  quickJumpPaths: Array<{ label: string; path: string }>;
  favoritesStorageKey: string;
  cwd: string;
  onCwdChange: (nextCwd: string) => void;
  otherPaneCwd: string;
  otherSessionId: string;
  draggedItem: DragPayload | null;
  onStartDrag: (payload: DragPayload) => void;
  onEndDrag: () => void;
  onTransferSuccess: (targetSide: 'local' | 'remote') => void;
  onOpenEditor: (targetSessId: string, entry: RemoteEntry) => void;
  refreshSignal: number;
}

function CommanderPane({
  side,
  sessions,
  targetSessionId,
  onSelectSessionId,
  quickJumpPaths,
  favoritesStorageKey,
  cwd,
  onCwdChange,
  otherPaneCwd,
  otherSessionId,
  draggedItem,
  onStartDrag,
  onEndDrag,
  onTransferSuccess,
  onOpenEditor,
  refreshSignal,
}: CommanderPaneProps) {
  const [pathInput, setPathInput] = useState('.');
  const [entries, setEntries] = useState<RemoteEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyMsg, setBusyMsg] = useState('');
  const [error, setError] = useState('');

  const [filter, setFilter] = useState('');
  const [showHidden, setShowHidden] = useState(false);
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [calculatedSizes, setCalculatedSizes] = useState<Record<string, number>>({});

  const [nameInput, setNameInput] = useState('');
  const [permsInput, setPermsInput] = useState('');

  const [favorites, setFavorites] = useState<string[]>(() => loadFavorites(favoritesStorageKey));
  useEffect(() => {
    setFavorites(loadFavorites(favoritesStorageKey));
  }, [favoritesStorageKey]);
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

  const isFavorite = favorites.includes(cwd);
  const toggleFavorite = () => {
    const next = isFavorite ? favorites.filter((p) => p !== cwd) : [...favorites, cwd];
    setFavorites(next);
    saveFavorites(favoritesStorageKey, next);
  };

  const handleRename = async () => {
    if (!selectedEntry) {
      setError('Select a file or folder first to rename');
      return;
    }
    const clean = nameInput.trim();
    if (!clean || clean === selectedEntry.name) return;
    const nextPath = clean.startsWith('/')
      ? clean
      : joinRemotePath(parentRemotePath(selectedEntry.path), clean);
    setError('');
    try {
      await api.sftpRename(targetSessionId, selectedEntry.path, nextPath);
      await loadDir(cwd);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleDelete = async () => {
    if (!selectedEntry) {
      setError('Select a file or folder first to delete');
      return;
    }
    if (!window.confirm(`Delete "${selectedEntry.name}"?`)) return;
    setError('');
    try {
      await api.sftpDelete(targetSessionId, selectedEntry.path);
      setSelectedPath(null);
      setNameInput('');
      await loadDir(cwd);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleNewFolder = async () => {
    const clean = nameInput.trim();
    if (!clean) {
      setError('Enter a folder name in "Name / new name" first');
      return;
    }
    const fullPath = joinRemotePath(cwd, clean);
    setError('');
    try {
      await api.sftpMkdir(targetSessionId, fullPath);
      setNameInput('');
      await loadDir(cwd);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleEditPermissions = async () => {
    if (!selectedEntry) {
      setError('Select a file or folder first');
      return;
    }
    const mode = permsInput.trim();
    if (!mode) {
      setError('Enter an octal permission (e.g. 755 or 644) in Perms');
      return;
    }
    setError('');
    try {
      await api.sftpChmod(targetSessionId, selectedEntry.path, mode);
      await loadDir(cwd);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleShowSize = async () => {
    setError('');
    const targets = selectedEntry
      ? [selectedEntry]
      : visibleEntries.filter((e) => e.is_dir).slice(0, 15);
    if (targets.length === 0) return;

    setBusyMsg('Calculating sizes...');
    try {
      const next: Record<string, number> = { ...calculatedSizes };
      for (const item of targets) {
        const res = await api.sftpCalcDirSize(targetSessionId, item.path);
        next[item.path] = res.size;
      }
      setCalculatedSizes(next);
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
    setBusyMsg(`Transferring ${selectedEntry.name}...`);
    try {
      await api.sftpTransfer(
        targetSessionId,
        selectedEntry.path,
        otherSessionId,
        otherPaneCwd
      );
      onTransferSuccess(side === 'local' ? 'remote' : 'local');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusyMsg('');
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
      setBusyMsg(`Transferring ${draggedItem.entry.name}...`);
      try {
        await api.sftpTransfer(srcSess, draggedItem.entry.path, targetSessionId, cwd);
        await loadDir(cwd);
      } catch (err) {
        setError((err as Error).message);
      } finally {
        setBusyMsg('');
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
        dropHighlight
          ? 'border-cyan-400 bg-slate-900 ring-1 ring-cyan-400/50'
          : 'border-slate-800 bg-slate-900/90'
      }`}
    >
      {dropHighlight && (
        <div className="pointer-events-none absolute inset-0 z-30 flex flex-col items-center justify-center bg-slate-950/85 backdrop-blur-[1px]">
          <UploadCloud className="h-9 w-9 text-cyan-400 mb-1.5 animate-bounce" />
          <p className="text-xs font-semibold text-white">
            Drop to transfer into {side === 'local' ? 'Left Pane' : 'Right Pane'} ({cwd})
          </p>
        </div>
      )}

      {/* Pane Header Bar (Server Selector directly at top of pane) */}
      <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-800 bg-slate-900 px-3 py-2">
        <select
          value={targetSessionId}
          onChange={(e) => onSelectSessionId(e.target.value)}
          title={side === 'local' ? 'Select Left Endpoint' : 'Select Right Endpoint'}
          className={`max-w-[220px] shrink-0 rounded-md border border-slate-700 bg-slate-950 px-2 py-1 text-xs font-semibold focus:border-indigo-500 focus:outline-none ${
            side === 'local' ? 'text-cyan-300' : 'text-sky-300'
          }`}
        >
          <option value="__host__">Localhost (This Machine)</option>
          {sessions.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name} ({s.username}@{s.host})
            </option>
          ))}
        </select>

        <input
          value={pathInput}
          onChange={(e) => setPathInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void loadDir(pathInput);
          }}
          className="min-w-[130px] flex-1 rounded-md border border-slate-700/80 bg-slate-950 px-2.5 py-1 font-mono text-xs text-slate-100 focus:border-indigo-500 focus:outline-none"
        />

        <select
          value=""
          onChange={(e) => {
            if (e.target.value) void loadDir(e.target.value);
          }}
          className="rounded-md border border-slate-700/80 bg-slate-800 px-2 py-1 text-[11px] text-slate-200 focus:border-indigo-500 focus:outline-none"
          title="Quick jump directory"
        >
          <option value="">Go to...</option>
          {quickJumpPaths.map((q) => (
            <option key={q.path} value={q.path}>
              {q.label}
            </option>
          ))}
        </select>

        <button
          type="button"
          onClick={toggleFavorite}
          title={isFavorite ? 'Remove from Favorites' : 'Save path to Favorites'}
          className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border transition-colors ${
            isFavorite
              ? 'border-amber-500/50 bg-amber-500/20 text-amber-300'
              : 'border-slate-700 bg-slate-800 text-slate-400 hover:text-white'
          }`}
        >
          <Star className={`h-3 w-3 ${isFavorite ? 'fill-amber-400' : ''}`} />
        </button>

        <select
          value=""
          onChange={(e) => {
            if (e.target.value) void loadDir(e.target.value);
          }}
          className="rounded-md border border-slate-700/80 bg-slate-800 px-2 py-1 text-[11px] text-slate-200 focus:border-indigo-500 focus:outline-none"
          title="Bookmarked directories"
        >
          <option value="">Favorites...</option>
          {favorites.map((fav) => (
            <option key={fav} value={fav}>
              {fav}
            </option>
          ))}
        </select>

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

      {(error || busyMsg) && (
        <div
          className={`flex items-center justify-between px-3 py-1.5 text-[11px] border-b ${
            error
              ? 'border-rose-500/30 bg-rose-500/10 text-rose-300'
              : 'border-cyan-500/30 bg-cyan-500/10 text-cyan-200'
          }`}
        >
          <span className="truncate">{error || busyMsg}</span>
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
                draggable
                onDragStart={() => onStartDrag({ side, entry })}
                onDragEnd={onEndDrag}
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
        <div className="grid grid-cols-2 gap-2">
          <input
            value={nameInput}
            onChange={(e) => setNameInput(e.target.value)}
            placeholder="Name / new name"
            className="rounded-md border border-slate-700/80 bg-slate-950 px-2.5 py-1 text-xs text-slate-200 focus:border-indigo-500 focus:outline-none"
          />
          <input
            value={permsInput}
            onChange={(e) => setPermsInput(e.target.value)}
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
            onClick={() => void loadDir(cwd)}
            className="rounded-md border border-slate-700/80 bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:bg-slate-700"
          >
            Refresh
          </button>
          <button
            type="button"
            onClick={() => void handleDelete()}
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

          {side === 'remote' && selectedEntry && !selectedEntry.is_dir && (
            <a
              href={api.sftpFileDownloadUrl(targetSessionId, selectedEntry.path)}
              className="rounded-md border border-slate-700/80 bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:bg-slate-700"
            >
              Download
            </a>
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
  const isLeftLocal = leftSessionId === '__host__' || leftSessionId === '__local__';
  const isRightLocal = rightSessionId === '__host__' || rightSessionId === '__local__';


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

      {/* Dual-Pane Workspace: Left Endpoint <-> Right Endpoint */}
      <div className="flex-1 grid grid-cols-1 lg:grid-cols-2 gap-3 p-3 min-h-0 overflow-hidden bg-slate-950">
        <CommanderPane
          side="local"
          sessions={sessions}
          targetSessionId={leftSessionId}
          onSelectSessionId={setLeftSessionId}
          quickJumpPaths={
            isLeftLocal
              ? [
                  { label: 'Home (~)', path: '.' },
                  { label: 'Desktop', path: 'Desktop' },
                  { label: 'Documents', path: 'Documents' },
                  { label: 'Downloads', path: 'Downloads' },
                  { label: '/tmp', path: '/tmp' },
                  { label: '/', path: '/' },
                ]
              : [
                  { label: 'Home (~)', path: '.' },
                  { label: '/etc', path: '/etc' },
                  { label: '/var/log', path: '/var/log' },
                  { label: '/opt', path: '/opt' },
                  { label: '/tmp', path: '/tmp' },
                  { label: '/', path: '/' },
                ]
          }
          favoritesStorageKey={isLeftLocal ? LOCAL_FAV_KEY : `nedshell_sftp_favs_${leftSessionId}`}
          cwd={localCwd}
          onCwdChange={setLocalCwd}
          otherPaneCwd={remoteCwd}
          otherSessionId={rightSessionId}
          draggedItem={draggedItem}
          onStartDrag={setDraggedItem}
          onEndDrag={() => setDraggedItem(null)}
          onTransferSuccess={(targetSide) => {
            if (targetSide === 'remote') setRemoteRefreshTick((t) => t + 1);
            else setLocalRefreshTick((t) => t + 1);
          }}
          onOpenEditor={(sessId, entry) => void handleOpenEditor(sessId, entry)}
          refreshSignal={localRefreshTick}
        />

        <CommanderPane
          side="remote"
          sessions={sessions}
          targetSessionId={rightSessionId}
          onSelectSessionId={setRightSessionId}
          quickJumpPaths={
            isRightLocal
              ? [
                  { label: 'Home (~)', path: '.' },
                  { label: 'Desktop', path: 'Desktop' },
                  { label: 'Documents', path: 'Documents' },
                  { label: 'Downloads', path: 'Downloads' },
                  { label: '/tmp', path: '/tmp' },
                  { label: '/', path: '/' },
                ]
              : [
                  { label: 'Home (~)', path: '.' },
                  { label: '/etc', path: '/etc' },
                  { label: '/var/log', path: '/var/log' },
                  { label: '/opt', path: '/opt' },
                  { label: '/tmp', path: '/tmp' },
                  { label: '/', path: '/' },
                ]
          }
          favoritesStorageKey={isRightLocal ? LOCAL_FAV_KEY : REMOTE_FAV_KEY}
          cwd={remoteCwd}
          onCwdChange={setRemoteCwd}
          otherPaneCwd={localCwd}
          otherSessionId={leftSessionId}
          draggedItem={draggedItem}
          onStartDrag={setDraggedItem}
          onEndDrag={() => setDraggedItem(null)}
          onTransferSuccess={(targetSide) => {
            if (targetSide === 'local') setLocalRefreshTick((t) => t + 1);
            else setRemoteRefreshTick((t) => t + 1);
          }}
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
