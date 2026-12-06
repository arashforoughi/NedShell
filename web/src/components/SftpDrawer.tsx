import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowUp,
  Download,
  File as FileIcon,
  FileCode2,
  FilePlus,
  Folder,
  FolderPlus,
  Pencil,
  RefreshCw,
  Shield,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { api } from '../api';
import type { FileEntry } from '../types';
import { SftpChmodModal } from './SftpChmodModal';
import { SftpEditorModal } from './SftpEditorModal';

interface SftpDrawerProps {
  sessionId: string;
  onClose: () => void;
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function joinRemote(dir: string, name: string): string {
  if (dir === '/') return '/' + name;
  return dir.replace(/\/+$/, '') + '/' + name;
}

export function SftpDrawer({ sessionId, onClose }: SftpDrawerProps) {
  const [cwd, setCwd] = useState('');
  const [pathInput, setPathInput] = useState('');
  const [entries, setEntries] = useState<FileEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  // Inline creation prompt ("file" | "folder" | null)
  const [creatingType, setCreatingType] = useState<'file' | 'folder' | null>(null);
  const [newName, setNewName] = useState('');

  // Inline rename prompt
  const [renamingEntry, setRenamingEntry] = useState<FileEntry | null>(null);
  const [renameValue, setRenameValue] = useState('');

  // Inline delete confirmation
  const [confirmDeletePath, setConfirmDeletePath] = useState<string | null>(null);

  // Modals
  const [editingFile, setEditingFile] = useState<{ path: string; isNew: boolean } | null>(null);
  const [chmodEntry, setChmodEntry] = useState<FileEntry | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadDir = useCallback(
    async (targetDir = '') => {
      setLoading(true);
      setError('');
      setConfirmDeletePath(null);
      try {
        const res = await api.sftpList(sessionId, targetDir);
        setCwd(res.cwd);
        setPathInput(res.cwd);
        setEntries(res.entries || []);
      } catch (err) {
        setError((err as Error).message);
      } finally {
        setLoading(false);
      }
    },
    [sessionId]
  );

  useEffect(() => {
    loadDir('');
  }, [loadDir]);

  const goParent = () => {
    if (!cwd || cwd === '/') return;
    const parent = cwd.split('/').slice(0, -1).join('/') || '/';
    loadDir(parent);
  };

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setLoading(true);
    try {
      await api.sftpUpload(sessionId, cwd || '/tmp', file);
      await loadDir(cwd);
    } catch (err) {
      setError((err as Error).message);
      setLoading(false);
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed || !creatingType) return;
    const fullPath = trimmed.startsWith('/') ? trimmed : joinRemote(cwd || '/', trimmed);

    setError('');
    if (creatingType === 'file') {
      setCreatingType(null);
      setNewName('');
      setEditingFile({ path: fullPath, isNew: true });
      return;
    }

    try {
      await api.sftpMkdir(sessionId, fullPath);
      setCreatingType(null);
      setNewName('');
      await loadDir(cwd);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleRenameSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renamingEntry || !renameValue.trim()) return;
    const trimmed = renameValue.trim();
    const targetPath = trimmed.startsWith('/') ? trimmed : joinRemote(cwd || '/', trimmed);

    setError('');
    try {
      await api.sftpRename(sessionId, renamingEntry.path, targetPath);
      setRenamingEntry(null);
      setRenameValue('');
      await loadDir(cwd);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleDelete = async (entry: FileEntry) => {
    setError('');
    try {
      await api.sftpDelete(sessionId, entry.path);
      setConfirmDeletePath(null);
      await loadDir(cwd);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <aside className="flex w-80 shrink-0 flex-col border-l border-slate-800 bg-slate-900/95">
      {/* Header */}
      <div className="flex items-center justify-between border-b border-slate-800 px-3 py-2">
        <span className="text-xs font-semibold uppercase tracking-wider text-slate-300">
          SFTP Browser
        </span>
        <div className="flex items-center gap-0.5">
          <button
            onClick={goParent}
            className="rounded p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
            title="Parent directory"
          >
            <ArrowUp className="h-3.5 w-3.5" />
          </button>
          <button
            onClick={() => loadDir(cwd)}
            className="rounded p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
            title="Refresh"
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </button>
          <button
            onClick={() => {
              setCreatingType('file');
              setNewName('');
              setRenamingEntry(null);
            }}
            className="rounded p-1.5 text-slate-400 hover:bg-slate-800 hover:text-cyan-300"
            title="New File"
          >
            <FilePlus className="h-3.5 w-3.5" />
          </button>
          <button
            onClick={() => {
              setCreatingType('folder');
              setNewName('');
              setRenamingEntry(null);
            }}
            className="rounded p-1.5 text-slate-400 hover:bg-slate-800 hover:text-indigo-300"
            title="New Folder"
          >
            <FolderPlus className="h-3.5 w-3.5" />
          </button>
          <button
            onClick={() => fileInputRef.current?.click()}
            className="rounded p-1.5 text-slate-400 hover:bg-slate-800 hover:text-emerald-300"
            title="Upload file to current folder"
          >
            <Upload className="h-3.5 w-3.5" />
          </button>
          <input ref={fileInputRef} type="file" className="hidden" onChange={handleUpload} />
          <button
            onClick={onClose}
            className="rounded p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Path Navigation Bar */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          loadDir(pathInput);
        }}
        className="border-b border-slate-800 p-2"
      >
        <input
          value={pathInput}
          onChange={(e) => setPathInput(e.target.value)}
          className="w-full rounded-md border border-slate-800 bg-slate-950 px-2.5 py-1 font-mono text-xs text-slate-300 focus:border-indigo-500 focus:outline-none"
        />
      </form>

      {/* Inline New File / New Folder Form */}
      {creatingType && (
        <form
          onSubmit={handleCreateSubmit}
          className="border-b border-slate-800 bg-slate-950/90 p-2.5 space-y-2"
        >
          <div className="text-[11px] font-medium text-slate-300">
            {creatingType === 'file' ? 'New File Name' : 'New Folder Name'}
          </div>
          <div className="flex gap-1.5">
            <input
              autoFocus
              required
              placeholder={creatingType === 'file' ? 'config.yaml' : 'backups'}
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              className="min-w-0 flex-1 rounded border border-indigo-500 bg-slate-900 px-2.5 py-1 font-mono text-xs text-white focus:outline-none"
            />
            <button
              type="submit"
              className="rounded bg-indigo-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-indigo-500"
            >
              {creatingType === 'file' ? 'Open' : 'Create'}
            </button>
            <button
              type="button"
              onClick={() => setCreatingType(null)}
              className="rounded px-2 py-1 text-xs text-slate-400 hover:text-white"
            >
              Esc
            </button>
          </div>
        </form>
      )}

      {/* Inline Rename Form */}
      {renamingEntry && (
        <form
          onSubmit={handleRenameSubmit}
          className="border-b border-slate-800 bg-slate-950/90 p-2.5 space-y-2"
        >
          <div className="text-[11px] font-medium text-slate-300 truncate">
            Rename <span className="font-mono text-cyan-300">{renamingEntry.name}</span>
          </div>
          <div className="flex gap-1.5">
            <input
              autoFocus
              required
              value={renameValue}
              onChange={(e) => setRenameValue(e.target.value)}
              className="min-w-0 flex-1 rounded border border-cyan-500 bg-slate-900 px-2.5 py-1 font-mono text-xs text-white focus:outline-none"
            />
            <button
              type="submit"
              className="rounded bg-cyan-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-cyan-500"
            >
              Save
            </button>
            <button
              type="button"
              onClick={() => setRenamingEntry(null)}
              className="rounded px-2 py-1 text-xs text-slate-400 hover:text-white"
            >
              Esc
            </button>
          </div>
        </form>
      )}

      {error && <div className="bg-rose-950/60 px-3 py-2 text-xs text-rose-300">{error}</div>}

      {/* Compact Entries List */}
      <div className="flex-1 overflow-y-auto py-1 divide-y divide-slate-800/30">
        {loading ? (
          <div className="p-4 text-center text-xs text-slate-500">Loading remote files...</div>
        ) : (
          entries.map((entry) => {
            const confirmingDelete = confirmDeletePath === entry.path;
            return (
              <div
                key={entry.path}
                className="group flex items-center justify-between px-2.5 py-1 hover:bg-slate-800/70 text-xs gap-1.5"
              >
                <button
                  onClick={() =>
                    entry.is_dir
                      ? loadDir(entry.path)
                      : setEditingFile({ path: entry.path, isNew: false })
                  }
                  className="flex items-center gap-2 truncate text-left flex-1 min-w-0"
                  title={entry.is_dir ? 'Open directory' : 'Click to edit file'}
                >
                  {entry.is_dir ? (
                    <Folder className="h-3.5 w-3.5 text-amber-400 shrink-0" />
                  ) : (
                    <FileIcon className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                  )}
                  <div className="min-w-0 flex-1 leading-tight">
                    <div className="text-xs leading-tight text-slate-200 truncate">
                      {entry.name}
                    </div>
                    <div className="text-[10px] leading-tight text-slate-500 font-mono">
                      {entry.is_dir ? 'DIR' : formatSize(entry.size)} ·{' '}
                      {entry.octal_mode || entry.mode}
                    </div>
                  </div>
                </button>

                {confirmingDelete ? (
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      onClick={() => handleDelete(entry)}
                      className="rounded bg-rose-600 px-1.5 py-0.5 text-[10px] font-medium text-white hover:bg-rose-500"
                    >
                      Delete
                    </button>
                    <button
                      onClick={() => setConfirmDeletePath(null)}
                      className="rounded px-1 py-0.5 text-[10px] text-slate-400 hover:text-white"
                    >
                      No
                    </button>
                  </div>
                ) : (
                  <div className="hidden group-hover:flex items-center gap-0.5 shrink-0">
                    {!entry.is_dir && (
                      <button
                        onClick={() => setEditingFile({ path: entry.path, isNew: false })}
                        className="rounded p-0.5 text-slate-400 hover:bg-slate-700 hover:text-cyan-300"
                        title="Edit text file"
                      >
                        <FileCode2 className="h-3 w-3" />
                      </button>
                    )}
                    <button
                      onClick={() => setChmodEntry(entry)}
                      className="rounded p-0.5 text-slate-400 hover:bg-slate-700 hover:text-amber-300"
                      title="Permissions (chmod)"
                    >
                      <Shield className="h-3 w-3" />
                    </button>
                    <button
                      onClick={() => {
                        setRenamingEntry(entry);
                        setRenameValue(entry.name);
                        setCreatingType(null);
                      }}
                      className="rounded p-0.5 text-slate-400 hover:bg-slate-700 hover:text-white"
                      title="Rename / Move"
                    >
                      <Pencil className="h-3 w-3" />
                    </button>
                    {!entry.is_dir && (
                      <a
                        href={api.sftpDownloadUrl(sessionId, entry.path)}
                        className="rounded p-0.5 text-slate-400 hover:bg-slate-700 hover:text-indigo-300"
                        title="Download"
                      >
                        <Download className="h-3 w-3" />
                      </a>
                    )}
                    <button
                      onClick={() => setConfirmDeletePath(entry.path)}
                      className="rounded p-0.5 text-slate-400 hover:bg-slate-700 hover:text-rose-400"
                      title="Delete"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* Inline Code / Config Editor Modal */}
      {editingFile && (
        <SftpEditorModal
          sessionId={sessionId}
          remotePath={editingFile.path}
          isNewFile={editingFile.isNew}
          onSaved={() => loadDir(cwd)}
          onClose={() => setEditingFile(null)}
        />
      )}

      {/* Permissions (chmod) Modal */}
      {chmodEntry && (
        <SftpChmodModal
          sessionId={sessionId}
          remotePath={chmodEntry.path}
          initialOctal={chmodEntry.octal_mode}
          onUpdated={() => loadDir(cwd)}
          onClose={() => setChmodEntry(null)}
        />
      )}
    </aside>
  );
}