import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import {
  ArrowUp,
  Check,
  Copy,
  Download,
  Edit3,
  FileCode2,
  FilePlus,
  FileText,
  Folder,
  FolderPlus,
  HardDrive,
  RefreshCw,
  Search,
  Shield,
  Trash2,
  Upload,
  UploadCloud,
  X,
} from 'lucide-react';
import { api } from '../api';
import { SftpFileEditorModal } from './SftpFileEditorModal';

interface SftpDrawerProps {
  sessionId: string;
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

interface UploadTask {
  id: string;
  name: string;
  progress: number;
  status: 'uploading' | 'done' | 'error';
  error?: string;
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

function parseOctalDigits(modeStr: string): [number, number, number] {
  const digits = modeStr.replace(/[^0-7]/g, '').slice(-3).padStart(3, '0');
  return [
    parseInt(digits[0] || '6', 10),
    parseInt(digits[1] || '4', 10),
    parseInt(digits[2] || '4', 10),
  ];
}

export function SftpDrawer({ sessionId, onClose }: SftpDrawerProps) {
  const [cwd, setCwd] = useState('.');
  const [entries, setEntries] = useState<RemoteEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [filter, setFilter] = useState('');
  const [error, setError] = useState('');
  const [copiedPath, setCopiedPath] = useState<string | null>(null);

  // Drag-and-drop & upload progress state
  const [dragActive, setDragActive] = useState(false);
  const dragDepthRef = useRef(0);
  const [uploads, setUploads] = useState<UploadTask[]>([]);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Inline creation / rename / chmod dialogs
  const [createKind, setCreateKind] = useState<'none' | 'folder' | 'file'>('none');
  const [createName, setCreateName] = useState('');
  const [renamingEntry, setRenamingEntry] = useState<RemoteEntry | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [chmodEntry, setChmodEntry] = useState<RemoteEntry | null>(null);
  const [chmodOctal, setChmodOctal] = useState('0644');

  // In-browser editor modal state
  const [editorTarget, setEditorTarget] = useState<{
    path: string;
    content: string;
    mode: string;
  } | null>(null);

  const loadDir = useCallback(
    async (targetPath: string) => {
      setLoading(true);
      setError('');
      try {
        const res = await api.sftpBrowse(sessionId, targetPath);
        const resolvedCwd = res.cwd || targetPath;
        setCwd(resolvedCwd);
        const normalized: RemoteEntry[] = (res.entries || []).map((item) => ({
          name: item.name,
          path: item.path || joinRemotePath(resolvedCwd, item.name),
          size: item.size ?? 0,
          mode: item.mode || '',
          octal_mode: item.octal_mode,
          is_dir: !!item.is_dir,
          mod_time: item.mod_time,
        }));
        normalized.sort((a, b) => {
          if (a.is_dir !== b.is_dir) return a.is_dir ? -1 : 1;
          return a.name.localeCompare(b.name);
        });
        setEntries(normalized);
      } catch (err) {
        setError((err as Error).message);
      } finally {
        setLoading(false);
      }
    },
    [sessionId]
  );

  useEffect(() => {
    void loadDir('.');
  }, [loadDir]);

  const uploadFiles = async (files: FileList | File[]) => {
    const list = Array.from(files);
    if (list.length === 0) return;

    for (const file of list) {
      const taskId = `${file.name}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      setUploads((prev) => [
        { id: taskId, name: file.name, progress: 0, status: 'uploading' },
        ...prev.slice(0, 4),
      ]);

      try {
        await api.sftpUploadWithProgress(sessionId, cwd, file, (pct) => {
          setUploads((prev) =>
            prev.map((u) => (u.id === taskId ? { ...u, progress: pct } : u))
          );
        });
        setUploads((prev) =>
          prev.map((u) => (u.id === taskId ? { ...u, progress: 100, status: 'done' } : u))
        );
      } catch (err) {
        setUploads((prev) =>
          prev.map((u) =>
            u.id === taskId
              ? { ...u, status: 'error', error: (err as Error).message }
              : u
          )
        );
      }
    }

    await loadDir(cwd);
  };

  const openFileInEditor = async (entry: RemoteEntry) => {
    setError('');
    try {
      const res = await api.sftpRead(sessionId, entry.path);
      setEditorTarget({
        path: res.path,
        content: res.content,
        mode: res.mode,
      });
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = createName.trim();
    if (!trimmed) return;
    const fullPath = joinRemotePath(cwd, trimmed);
    setError('');
    try {
      if (createKind === 'folder') {
        await api.sftpMkdir(sessionId, fullPath);
        setCreateKind('none');
        setCreateName('');
        await loadDir(cwd);
      } else if (createKind === 'file') {
        await api.sftpWrite(sessionId, fullPath, '');
        setCreateKind('none');
        setCreateName('');
        await loadDir(cwd);
        setEditorTarget({ path: fullPath, content: '', mode: '0644' });
      }
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleRenameSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renamingEntry) return;
    const trimmed = renameValue.trim();
    if (!trimmed || trimmed === renamingEntry.name) {
      setRenamingEntry(null);
      return;
    }
    const nextPath = trimmed.startsWith('/')
      ? trimmed
      : joinRemotePath(parentRemotePath(renamingEntry.path), trimmed);
    setError('');
    try {
      await api.sftpRename(sessionId, renamingEntry.path, nextPath);
      setRenamingEntry(null);
      await loadDir(cwd);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleChmodSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!chmodEntry) return;
    setError('');
    try {
      await api.sftpChmod(sessionId, chmodEntry.path, chmodOctal);
      setChmodEntry(null);
      await loadDir(cwd);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const toggleChmodBit = (whoIdx: 0 | 1 | 2, bitVal: 4 | 2 | 1) => {
    const digits = parseOctalDigits(chmodOctal);
    digits[whoIdx] = (digits[whoIdx] ^ bitVal) & 7;
    setChmodOctal(`0${digits[0]}${digits[1]}${digits[2]}`);
  };

  const handleCopyPath = async (p: string) => {
    try {
      await navigator.clipboard.writeText(p);
      setCopiedPath(p);
      setTimeout(() => setCopiedPath(null), 1500);
    } catch {
      // Ignore clipboard permission errors
    }
  };

  const filteredEntries = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return entries;
    return entries.filter((item) => item.name.toLowerCase().includes(q));
  }, [entries, filter]);

  const handleDragEnter = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current += 1;
    if (e.dataTransfer.types.includes('Files')) {
      setDragActive(true);
    }
  };

  const handleDragLeave = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setDragActive(false);
    }
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = 0;
    setDragActive(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      void uploadFiles(e.dataTransfer.files);
    }
  };

  const [ownerBits, groupBits, otherBits] = parseOctalDigits(chmodOctal);

  return (
    <aside
      onDragEnter={handleDragEnter}
      onDragOver={(e) => e.preventDefault()}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className="relative flex w-96 shrink-0 flex-col border-l border-slate-800 bg-slate-900/95"
    >
      {/* Drag-and-Drop Overlay */}
      {dragActive && (
        <div className="pointer-events-none absolute inset-2 z-40 flex flex-col items-center justify-center rounded-xl border-2 border-dashed border-cyan-400 bg-slate-950/90 p-6 text-center backdrop-blur-sm">
          <UploadCloud className="h-10 w-10 text-cyan-400 mb-2 animate-bounce" />
          <p className="text-sm font-semibold text-white">Drop files to upload via SFTP</p>
          <p className="mt-1 font-mono text-[11px] text-cyan-300 truncate max-w-full">{cwd}</p>
        </div>
      )}

      {/* Drawer Header */}
      <div className="flex items-center justify-between border-b border-slate-800 px-3.5 py-2.5">
        <div className="flex items-center gap-2">
          <HardDrive className="h-4 w-4 text-sky-400" />
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-200">
            SFTP File Manager
          </h3>
        </div>
        <button
          onClick={onClose}
          className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Path Bar & Action Buttons */}
      <div className="border-b border-slate-800/90 bg-slate-950/60 p-2.5 space-y-2">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => void loadDir(parentRemotePath(cwd))}
            className="rounded-md border border-slate-700 bg-slate-800/80 p-1.5 text-slate-300 hover:text-white"
            title="Parent Directory"
          >
            <ArrowUp className="h-3.5 w-3.5" />
          </button>
          <input
            value={cwd}
            onChange={(e) => setCwd(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void loadDir(cwd);
            }}
            className="flex-1 rounded-md border border-slate-800 bg-slate-950 px-2.5 py-1 font-mono text-[11px] text-slate-200 focus:border-indigo-500 focus:outline-none"
          />
          <button
            type="button"
            onClick={() => void loadDir(cwd)}
            className="rounded-md border border-slate-700 bg-slate-800/80 p-1.5 text-slate-300 hover:text-white"
            title="Refresh Directory"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin text-cyan-400' : ''}`} />
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => {
              if (e.target.files) void uploadFiles(e.target.files);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="flex items-center gap-1 rounded-md bg-indigo-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-indigo-500"
          >
            <Upload className="h-3 w-3" /> Upload
          </button>
          <button
            type="button"
            onClick={() => {
              setCreateKind('file');
              setCreateName('');
            }}
            className="flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] text-slate-200 hover:bg-slate-700"
            title="Create and edit a new remote text/config file"
          >
            <FilePlus className="h-3 w-3 text-cyan-400" /> File
          </button>
          <button
            type="button"
            onClick={() => {
              setCreateKind('folder');
              setCreateName('');
            }}
            className="flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] text-slate-200 hover:bg-slate-700"
            title="Create new remote directory"
          >
            <FolderPlus className="h-3 w-3 text-amber-400" /> Folder
          </button>
          <div className="relative flex-1 min-w-0">
            <Search className="absolute left-2 top-1.5 h-3 w-3 text-slate-500" />
            <input
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Filter..."
              className="w-full rounded-md border border-slate-800 bg-slate-950 pl-6 pr-2 py-1 text-[11px] text-slate-200 focus:border-indigo-500 focus:outline-none"
            />
          </div>
        </div>
      </div>

      {/* Inline New File / New Folder Form */}
      {createKind !== 'none' && (
        <form
          onSubmit={handleCreateSubmit}
          className="border-b border-indigo-500/30 bg-indigo-950/30 p-2.5 space-y-2"
        >
          <div className="text-[11px] font-medium text-indigo-200">
            {createKind === 'folder' ? 'New Folder Name' : 'New File Name (opens in editor)'}
          </div>
          <div className="flex gap-1.5">
            <input
              autoFocus
              value={createName}
              onChange={(e) => setCreateName(e.target.value)}
              placeholder={createKind === 'folder' ? 'e.g. backups' : 'e.g. docker-compose.yml'}
              className="flex-1 rounded-md border border-slate-700 bg-slate-950 px-2.5 py-1 font-mono text-xs text-white focus:border-indigo-500 focus:outline-none"
            />
            <button
              type="submit"
              className="rounded-md bg-indigo-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-indigo-500"
            >
              Create
            </button>
            <button
              type="button"
              onClick={() => setCreateKind('none')}
              className="rounded-md border border-slate-700 bg-slate-800 px-2 py-1 text-xs text-slate-300"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {/* Active Upload Progress List */}
      {uploads.length > 0 && (
        <div className="border-b border-slate-800 bg-slate-950/80 px-3 py-2 space-y-1.5">
          <div className="flex items-center justify-between text-[10px] uppercase tracking-wider text-slate-400">
            <span>Transfers</span>
            <button
              type="button"
              onClick={() => setUploads([])}
              className="text-slate-500 hover:text-slate-300"
            >
              Clear
            </button>
          </div>
          {uploads.map((u) => (
            <div key={u.id} className="space-y-1">
              <div className="flex items-center justify-between text-[11px]">
                <span className="truncate font-mono text-slate-200 max-w-[230px]">{u.name}</span>
                <span
                  className={
                    u.status === 'error'
                      ? 'text-rose-400'
                      : u.status === 'done'
                      ? 'text-emerald-400'
                      : 'text-cyan-300 font-mono'
                  }
                >
                  {u.status === 'error' ? 'Failed' : `${u.progress}%`}
                </span>
              </div>
              <div className="h-1 w-full overflow-hidden rounded-full bg-slate-800">
                <div
                  style={{ width: `${u.progress}%` }}
                  className={`h-full transition-all ${
                    u.status === 'error'
                      ? 'bg-rose-500'
                      : u.status === 'done'
                      ? 'bg-emerald-500'
                      : 'bg-cyan-400'
                  }`}
                />
              </div>
            </div>
          ))}
        </div>
      )}

      {error && (
        <div className="border-b border-rose-500/40 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-300">
          {error}
        </div>
      )}

      {/* Remote Directory Entries */}
      <div className="flex-1 overflow-y-auto divide-y divide-slate-800/50">
        {filteredEntries.map((entry) => (
          <div
            key={entry.path}
            className="group flex items-center justify-between gap-2 px-3 py-2 hover:bg-slate-800/60"
          >
            <button
              type="button"
              onClick={() => {
                if (entry.is_dir) {
                  void loadDir(entry.path);
                } else {
                  void openFileInEditor(entry);
                }
              }}
              className="flex flex-1 items-center gap-2.5 text-left min-w-0"
              title={entry.is_dir ? `Open ${entry.name}` : `Edit ${entry.name} in browser`}
            >
              {entry.is_dir ? (
                <Folder className="h-4 w-4 shrink-0 text-amber-400" />
              ) : (
                <FileText className="h-4 w-4 shrink-0 text-sky-400" />
              )}
              <div className="min-w-0 flex-1">
                <div className="truncate text-xs font-medium text-slate-200">{entry.name}</div>
                <div className="flex items-center gap-2 font-mono text-[10px] text-slate-500">
                  {!entry.is_dir && <span>{formatBytes(entry.size)}</span>}
                  {entry.mode && <span>{entry.mode}</span>}
                </div>
              </div>
            </button>

            <div className="hidden group-hover:flex items-center gap-0.5 shrink-0">
              {!entry.is_dir && (
                <>
                  <button
                    type="button"
                    onClick={() => void openFileInEditor(entry)}
                    className="rounded p-1 text-slate-400 hover:bg-slate-700 hover:text-cyan-300"
                    title="Edit File in Browser"
                  >
                    <FileCode2 className="h-3.5 w-3.5" />
                  </button>
                  <a
                    href={api.sftpFileDownloadUrl(sessionId, entry.path)}
                    download={entry.name}
                    className="rounded p-1 text-slate-400 hover:bg-slate-700 hover:text-emerald-300"
                    title="Download File"
                  >
                    <Download className="h-3.5 w-3.5" />
                  </a>
                </>
              )}
              <button
                type="button"
                onClick={() => void handleCopyPath(entry.path)}
                className="rounded p-1 text-slate-400 hover:bg-slate-700 hover:text-white"
                title="Copy Full Path"
              >
                {copiedPath === entry.path ? (
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
              </button>
              <button
                type="button"
                onClick={() => {
                  setRenamingEntry(entry);
                  setRenameValue(entry.name);
                }}
                className="rounded p-1 text-slate-400 hover:bg-slate-700 hover:text-white"
                title="Rename / Move"
              >
                <Edit3 className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setChmodEntry(entry);
                  setChmodOctal(entry.octal_mode || (entry.is_dir ? '0755' : '0644'));
                }}
                className="rounded p-1 text-slate-400 hover:bg-slate-700 hover:text-amber-300"
                title="Change Permissions (chmod)"
              >
                <Shield className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={async () => {
                  if (!window.confirm(`Delete ${entry.name}?`)) return;
                  try {
                    await api.sftpDelete(sessionId, entry.path);
                    await loadDir(cwd);
                  } catch (err) {
                    setError((err as Error).message);
                  }
                }}
                className="rounded p-1 text-slate-400 hover:bg-slate-700 hover:text-rose-400"
                title="Delete"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        ))}

        {!loading && filteredEntries.length === 0 && (
          <div className="p-6 text-center text-xs text-slate-500">
            Directory is empty. Drag &amp; drop files here to upload.
          </div>
        )}
      </div>

      {/* Rename Modal */}
      {renamingEntry && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4"
          onClick={() => setRenamingEntry(null)}
        >
          <form
            onSubmit={handleRenameSubmit}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-xl border border-slate-700 bg-slate-900 p-4 shadow-2xl space-y-3"
          >
            <h4 className="text-sm font-semibold text-white">Rename / Move</h4>
            <input
              autoFocus
              value={renameValue}
              onChange={(e) => setRenameValue(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 font-mono text-xs text-white focus:border-indigo-500 focus:outline-none"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRenamingEntry(null)}
                className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs text-slate-300"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500"
              >
                Apply
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Chmod Modal */}
      {chmodEntry && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4"
          onClick={() => setChmodEntry(null)}
        >
          <form
            onSubmit={handleChmodSubmit}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-xl border border-slate-700 bg-slate-900 p-4 shadow-2xl space-y-3"
          >
            <div>
              <h4 className="text-sm font-semibold text-white">Permissions (chmod)</h4>
              <p className="font-mono text-[11px] text-slate-400 truncate">{chmodEntry.path}</p>
            </div>

            <div className="grid grid-cols-3 gap-2 rounded-lg border border-slate-800 bg-slate-950/70 p-2.5 text-xs">
              {(
                [
                  { label: 'Owner', idx: 0 as const, val: ownerBits },
                  { label: 'Group', idx: 1 as const, val: groupBits },
                  { label: 'Other', idx: 2 as const, val: otherBits },
                ]
              ).map((col) => (
                <div key={col.label} className="space-y-1">
                  <div className="text-[10px] font-semibold uppercase text-slate-400">
                    {col.label}
                  </div>
                  {(
                    [
                      { name: 'Read (4)', bit: 4 as const },
                      { name: 'Write (2)', bit: 2 as const },
                      { name: 'Exec (1)', bit: 1 as const },
                    ]
                  ).map((b) => (
                    <label
                      key={b.name}
                      className="flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={(col.val & b.bit) !== 0}
                        onChange={() => toggleChmodBit(col.idx, b.bit)}
                        className="rounded border-slate-700 bg-slate-900 text-indigo-600"
                      />
                      {b.name}
                    </label>
                  ))}
                </div>
              ))}
            </div>

            <div className="flex items-center justify-between gap-2">
              <label className="text-xs text-slate-300">Octal Mode:</label>
              <input
                value={chmodOctal}
                onChange={(e) => setChmodOctal(e.target.value)}
                maxLength={4}
                className="w-24 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1 text-center font-mono text-xs text-white focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setChmodEntry(null)}
                className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs text-slate-300"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500"
              >
                Apply chmod
              </button>
            </div>
          </form>
        </div>
      )}

      {/* In-Browser File & Config Editor Modal */}
      {editorTarget && (
        <SftpFileEditorModal
          sessionId={sessionId}
          filePath={editorTarget.path}
          initialContent={editorTarget.content}
          mode={editorTarget.mode}
          onSaved={() => void loadDir(cwd)}
          onClose={() => setEditorTarget(null)}
        />
      )}
    </aside>
  );
}
