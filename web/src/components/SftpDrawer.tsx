import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowUp, Download, File, Folder, RefreshCw, Upload, X } from 'lucide-react';
import { api } from '../api';
import type { FileEntry } from '../types';

interface SftpDrawerProps {
  sessionId: string;
  onClose: () => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function SftpDrawer({ sessionId, onClose }: SftpDrawerProps) {
  const [cwd, setCwd] = useState('');
  const [entries, setEntries] = useState<FileEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadDir = useCallback(
    async (target = '') => {
      setLoading(true);
      setError('');
      try {
        const res = await api.sftpList(sessionId, target);
        setCwd(res.cwd);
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
    const parent = cwd.replace(/\/+$/, '').split('/').slice(0, -1).join('/') || '/';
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
    } finally {
      setLoading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  return (
    <aside className="flex w-80 shrink-0 flex-col border-l border-slate-800 bg-slate-900/95">
      <div className="flex items-center justify-between border-b border-slate-800 px-3 py-2.5">
        <span className="text-xs font-semibold uppercase tracking-wider text-slate-300">
          SFTP Browser
        </span>
        <div className="flex items-center gap-1">
          <button
            onClick={() => fileInputRef.current?.click()}
            className="rounded p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
            title="Upload file to current directory"
          >
            <Upload className="h-3.5 w-3.5" />
          </button>
          <button
            onClick={() => loadDir(cwd)}
            className="rounded p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
            title="Refresh"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
          <button
            onClick={onClose}
            className="rounded p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
          <input ref={fileInputRef} type="file" className="hidden" onChange={handleUpload} />
        </div>
      </div>

      <div className="flex items-center gap-1.5 border-b border-slate-800 bg-slate-950 px-2.5 py-1.5">
        <button
          onClick={goParent}
          className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
          title="Up one level"
        >
          <ArrowUp className="h-3.5 w-3.5" />
        </button>
        <input
          value={cwd}
          onChange={(e) => setCwd(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && loadDir(cwd)}
          className="w-full bg-transparent font-mono text-xs text-slate-300 focus:outline-none"
        />
      </div>

      {error && <div className="bg-rose-950/60 px-3 py-2 text-xs text-rose-300">{error}</div>}

      <div className="flex-1 overflow-y-auto divide-y divide-slate-800/50">
        {entries.map((entry) => (
          <div
            key={entry.path}
            className="group flex items-center justify-between px-3 py-2 text-xs hover:bg-slate-800/60"
          >
            <button
              type="button"
              onClick={() => (entry.is_dir ? loadDir(entry.path) : undefined)}
              className="flex items-center gap-2 min-w-0 flex-1 text-left"
            >
              {entry.is_dir ? (
                <Folder className="h-4 w-4 shrink-0 text-amber-400" />
              ) : (
                <File className="h-4 w-4 shrink-0 text-slate-400" />
              )}
              <span className="truncate text-slate-200">{entry.name}</span>
            </button>

            {!entry.is_dir && (
              <div className="flex items-center gap-2 shrink-0 ml-2">
                <span className="text-[10px] text-slate-500">{formatBytes(entry.size)}</span>
                <a
                  href={api.sftpDownloadUrl(sessionId, entry.path)}
                  className="text-slate-400 hover:text-indigo-400"
                  title="Download"
                >
                  <Download className="h-3.5 w-3.5" />
                </a>
              </div>
            )}
          </div>
        ))}
      </div>
    </aside>
  );
}
