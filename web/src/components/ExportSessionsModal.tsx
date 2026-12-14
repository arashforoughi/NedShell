import { useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  FileCode2,
  FileJson,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  Search,
  Server,
  X,
} from 'lucide-react';
import type { CredentialMeta, Folder, Session } from '../types';
import {
  EXPORT_FORMATS,
  downloadExportArtifact,
  exportSessions,
  groupSessionsByFolder,
  type ExportFormat,
} from '../utils/sessionExport';

interface ExportSessionsModalProps {
  sessions: Session[];
  folders: Folder[];
  credentials: CredentialMeta[];
  searchQuery: string;
  selectedSessionIds: string[];
  onClose: () => void;
  onExported?: (message: string) => void;
}

export function ExportSessionsModal({
  sessions,
  folders,
  credentials,
  searchQuery,
  selectedSessionIds,
  onClose,
  onExported,
}: ExportSessionsModalProps) {
  const [format, setFormat] = useState<ExportFormat>('xlsx');
  const [copied, setCopied] = useState(false);
  const [serverFilter, setServerFilter] = useState('');

  const sidebarFilteredIds = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return sessions.map((s) => s.id);
    const folderNameById = new Map<string, string>();
    folders.forEach((f) => folderNameById.set(f.id, f.name.toLowerCase()));
    return sessions
      .filter((s) => {
        const fName = s.folder_id ? folderNameById.get(s.folder_id) || '' : '';
        const tagStr = (s.tags || []).join(' ').toLowerCase();
        return (
          s.name.toLowerCase().includes(q) ||
          s.host.toLowerCase().includes(q) ||
          s.username.toLowerCase().includes(q) ||
          (s.environment || '').toLowerCase().includes(q) ||
          fName.includes(q) ||
          tagStr.includes(q)
        );
      })
      .map((s) => s.id);
  }, [sessions, folders, searchQuery]);

  const [checkedIds, setCheckedIds] = useState<Set<string>>(() => {
    if (selectedSessionIds.length > 0) {
      return new Set(selectedSessionIds);
    }
    if (searchQuery.trim().length > 0 && sidebarFilteredIds.length > 0) {
      return new Set(sidebarFilteredIds);
    }
    return new Set(sessions.map((s) => s.id));
  });

  const visibleSessions = useMemo(() => {
    const q = serverFilter.trim().toLowerCase();
    if (!q) return sessions;
    const folderNameById = new Map<string, string>();
    folders.forEach((f) => folderNameById.set(f.id, f.name.toLowerCase()));
    return sessions.filter((s) => {
      const fName = s.folder_id ? folderNameById.get(s.folder_id) || '' : '';
      return (
        s.name.toLowerCase().includes(q) ||
        s.host.toLowerCase().includes(q) ||
        s.username.toLowerCase().includes(q) ||
        (s.environment || '').toLowerCase().includes(q) ||
        fName.includes(q)
      );
    });
  }, [sessions, folders, serverFilter]);

  const groupedVisible = useMemo(
    () => groupSessionsByFolder(visibleSessions, folders),
    [visibleSessions, folders]
  );

  const selectedSessions = useMemo(
    () => sessions.filter((s) => checkedIds.has(s.id)),
    [sessions, checkedIds]
  );

  const artifact = useMemo(
    () =>
      exportSessions(format, {
        sessions: selectedSessions,
        allSessions: sessions,
        folders,
        credentials,
      }),
    [format, selectedSessions, sessions, folders, credentials]
  );

  const currentMeta = useMemo(
    () => EXPORT_FORMATS.find((f) => f.id === format)!,
    [format]
  );

  const toggleServer = (id: string) => {
    setCheckedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const toggleFolderGroup = (groupSessions: Session[]) => {
    const ids = groupSessions.map((s) => s.id);
    const allChecked = ids.every((id) => checkedIds.has(id));
    setCheckedIds((prev) => {
      const next = new Set(prev);
      if (allChecked) {
        ids.forEach((id) => next.delete(id));
      } else {
        ids.forEach((id) => next.add(id));
      }
      return next;
    });
  };

  const renderFormatIcon = (id: ExportFormat) => {
    switch (id) {
      case 'xlsx':
      case 'csv':
        return <FileSpreadsheet className="h-4 w-4 shrink-0 text-emerald-400" />;
      case 'ssh_config':
      case 'ansible':
        return <FileCode2 className="h-4 w-4 shrink-0 text-sky-400" />;
      case 'json':
        return <FileJson className="h-4 w-4 shrink-0 text-amber-400" />;
      case 'markdown':
        return <FileText className="h-4 w-4 shrink-0 text-indigo-400" />;
    }
  };

  const handleDownload = () => {
    downloadExportArtifact(artifact);
    onExported?.(`Exported ${artifact.hostCount} server(s) as ${artifact.filename}`);
    onClose();
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(artifact.previewText);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard permission errors
    }
  };

  const hasSidebarFilter =
    searchQuery.trim().length > 0 && sidebarFilteredIds.length !== sessions.length;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-800 bg-slate-900 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-indigo-500/30 bg-indigo-500/15 text-indigo-300">
              <Download className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-white">Export Sessions Inventory</h2>
              <p className="text-[11px] text-slate-400">
                Select servers to export as Excel, OpenSSH config, Ansible inventory, CSV, JSON, or Markdown
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
            aria-label="Close"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-3.5 overflow-y-auto p-5">
          {/* Format Grid (clean cards without gray filename pills) */}
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {EXPORT_FORMATS.map((item) => {
              const active = format === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setFormat(item.id);
                    setCopied(false);
                  }}
                  className={`flex flex-col items-start gap-1 rounded-xl border p-3 text-left transition-all ${
                    active
                      ? 'border-indigo-500 bg-indigo-500/15 shadow-sm'
                      : 'border-slate-800 bg-slate-950/60 hover:border-slate-700 hover:bg-slate-800/60'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    {renderFormatIcon(item.id)}
                    <span className="text-xs font-semibold text-white">{item.label}</span>
                  </div>
                  <p className="text-[11px] leading-snug text-slate-400">{item.description}</p>
                </button>
              );
            })}
          </div>

          {/* Clickable Server Selection Panel */}
          <div className="overflow-hidden rounded-xl border border-slate-800 bg-slate-950/70">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/90 px-3 py-2">
              <div className="flex items-center gap-2 text-xs font-medium text-slate-200">
                <Server className="h-3.5 w-3.5 text-indigo-400" />
                <span>
                  Servers ({checkedIds.size} of {sessions.length} selected)
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-slate-500" />
                  <input
                    type="text"
                    value={serverFilter}
                    onChange={(e) => setServerFilter(e.target.value)}
                    placeholder="Filter servers..."
                    className="w-36 rounded-md border border-slate-800 bg-slate-900 pl-6 pr-2 py-0.5 text-[11px] text-slate-200 placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setCheckedIds(new Set(sessions.map((s) => s.id)))}
                  className="rounded-md border border-slate-700 bg-slate-800 px-2 py-0.5 text-[11px] font-medium text-slate-200 hover:bg-slate-700"
                >
                  Select All
                </button>
                {hasSidebarFilter && (
                  <button
                    type="button"
                    onClick={() => setCheckedIds(new Set(sidebarFilteredIds))}
                    className="rounded-md border border-slate-700 bg-slate-800 px-2 py-0.5 text-[11px] font-medium text-slate-200 hover:bg-slate-700"
                  >
                    Filtered ({sidebarFilteredIds.length})
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setCheckedIds(new Set())}
                  className="rounded-md border border-slate-700 bg-slate-800 px-2 py-0.5 text-[11px] font-medium text-slate-300 hover:bg-slate-700"
                >
                  Clear
                </button>
              </div>
            </div>

            <div className="max-h-44 divide-y divide-slate-800/70 overflow-y-auto">
              {groupedVisible.length === 0 ? (
                <div className="px-3 py-4 text-center text-xs text-slate-500">
                  No matching servers found.
                </div>
              ) : (
                groupedVisible.map((group) => {
                  const groupAllChecked = group.sessions.every((s) => checkedIds.has(s.id));
                  const groupSomeChecked =
                    !groupAllChecked && group.sessions.some((s) => checkedIds.has(s.id));
                  return (
                    <div key={group.folderKey} className="py-1">
                      <button
                        type="button"
                        onClick={() => toggleFolderGroup(group.sessions)}
                        className="flex w-full items-center justify-between px-3 py-1 text-left text-[11px] font-semibold uppercase tracking-wider text-slate-400 hover:bg-slate-900/90 hover:text-slate-200"
                      >
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`flex h-3.5 w-3.5 items-center justify-center rounded border transition-colors ${
                              groupAllChecked
                                ? 'border-indigo-500 bg-indigo-600 text-white'
                                : groupSomeChecked
                                  ? 'border-indigo-400 bg-indigo-500/30 text-indigo-200'
                                  : 'border-slate-700 bg-slate-900'
                            }`}
                          >
                            {(groupAllChecked || groupSomeChecked) && (
                              <Check className="h-2.5 w-2.5 stroke-[2.5]" />
                            )}
                          </span>
                          <FolderOpen className="h-3 w-3 text-cyan-400/80" />
                          <span>{group.folderLabel}</span>
                        </div>
                        <span className="font-mono text-[10px] text-slate-500">
                          {group.sessions.filter((s) => checkedIds.has(s.id)).length}/
                          {group.sessions.length}
                        </span>
                      </button>

                      <div className="mt-0.5 space-y-0.5 px-1.5">
                        {group.sessions.map((s) => {
                          const isChecked = checkedIds.has(s.id);
                          const proto = (s.protocol || 'ssh').toUpperCase();
                          const defPort = proto === 'RDP' ? 3389 : proto === 'VNC' ? 5900 : 22;
                          const port = s.port || defPort;
                          return (
                            <button
                              key={s.id}
                              type="button"
                              onClick={() => toggleServer(s.id)}
                              className={`flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left transition-colors ${
                                isChecked
                                  ? 'bg-indigo-500/10 text-white hover:bg-indigo-500/15'
                                  : 'text-slate-400 hover:bg-slate-900/90 hover:text-slate-200'
                              }`}
                            >
                              <div className="flex min-w-0 items-center gap-2">
                                <span
                                  className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors ${
                                    isChecked
                                      ? 'border-indigo-500 bg-indigo-600 text-white'
                                      : 'border-slate-700 bg-slate-900'
                                  }`}
                                >
                                  {isChecked && <Check className="h-3 w-3 stroke-[2.5]" />}
                                </span>
                                <span className="truncate text-xs font-medium">
                                  {s.name || s.host}
                                </span>
                                {s.environment && (
                                  <span className="shrink-0 rounded border border-slate-700 bg-slate-800/90 px-1.5 py-0.2 text-[10px] font-medium text-slate-300">
                                    {s.environment}
                                  </span>
                                )}
                              </div>
                              <span className="shrink-0 font-mono text-[11px] text-slate-400">
                                {s.username ? `${s.username}@` : ''}
                                {s.host}
                                {port !== 22 ? `:${port}` : ''}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Live Preview */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-medium text-slate-300">
                Preview ({artifact.hostCount} host{artifact.hostCount === 1 ? '' : 's'})
              </span>
              {!currentMeta.isBinary && (
                <button
                  type="button"
                  onClick={() => void handleCopy()}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800 px-2 py-0.5 text-[11px] text-slate-200 hover:bg-slate-700"
                >
                  {copied ? (
                    <>
                      <Check className="h-3 w-3 text-emerald-400" />
                      <span className="text-emerald-300">Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3 w-3" />
                      <span>Copy</span>
                    </>
                  )}
                </button>
              )}
            </div>
            <pre className="max-h-44 overflow-auto rounded-xl border border-slate-800 bg-slate-950 p-3 font-mono text-[11px] leading-relaxed text-slate-300">
              {artifact.previewText}
            </pre>
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-slate-800 bg-slate-950/60 px-5 py-3">
          <span className="text-[11px] text-slate-400">
            Passwords & private keys are never included in exports.
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={artifact.hostCount === 0}
              onClick={handleDownload}
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Download {currentMeta.filename}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
