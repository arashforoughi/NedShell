import { useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  FileCode2,
  FileJson,
  FileSpreadsheet,
  FileText,
  Server,
  X,
} from 'lucide-react';
import type { CredentialMeta, Folder, Session } from '../types';
import {
  EXPORT_FORMATS,
  downloadExportArtifact,
  exportSessions,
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

type ExportScope = 'all' | 'filtered' | 'selected';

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

  const filteredSessions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return sessions;
    const folderNameById = new Map<string, string>();
    folders.forEach((f) => folderNameById.set(f.id, f.name.toLowerCase()));
    return sessions.filter((s) => {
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
    });
  }, [sessions, folders, searchQuery]);

  const selectedSessions = useMemo(() => {
    if (selectedSessionIds.length === 0) return [];
    const idSet = new Set(selectedSessionIds);
    return sessions.filter((s) => idSet.has(s.id));
  }, [sessions, selectedSessionIds]);

  const hasFilter = searchQuery.trim().length > 0 && filteredSessions.length !== sessions.length;
  const hasSelection = selectedSessions.length > 0;

  const [scope, setScope] = useState<ExportScope>(() => {
    if (selectedSessions.length > 0) return 'selected';
    if (hasFilter) return 'filtered';
    return 'all';
  });

  const targetSessions = useMemo(() => {
    if (scope === 'selected' && hasSelection) return selectedSessions;
    if (scope === 'filtered' && hasFilter) return filteredSessions;
    return sessions;
  }, [scope, hasSelection, hasFilter, selectedSessions, filteredSessions, sessions]);

  const artifact = useMemo(
    () =>
      exportSessions(format, {
        sessions: targetSessions,
        allSessions: sessions,
        folders,
        credentials,
      }),
    [format, targetSessions, sessions, folders, credentials]
  );

  const currentMeta = useMemo(
    () => EXPORT_FORMATS.find((f) => f.id === format)!,
    [format]
  );

  const renderFormatIcon = (id: ExportFormat) => {
    switch (id) {
      case 'xlsx':
      case 'csv':
        return <FileSpreadsheet className="h-4 w-4 text-emerald-400" />;
      case 'ssh_config':
      case 'ansible':
        return <FileCode2 className="h-4 w-4 text-sky-400" />;
      case 'json':
        return <FileJson className="h-4 w-4 text-amber-400" />;
      case 'markdown':
        return <FileText className="h-4 w-4 text-indigo-400" />;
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

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-800 bg-slate-900 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-indigo-500/30 bg-indigo-500/15 text-indigo-300">
              <Download className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-white">Export Sessions Inventory</h2>
              <p className="text-[11px] text-slate-400">
                Download hosts as Excel, OpenSSH config, Ansible inventory, CSV, JSON, or Markdown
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
        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {/* Scope Selector */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950/70 px-3.5 py-2.5">
            <div className="flex items-center gap-2 text-xs text-slate-300">
              <Server className="h-3.5 w-3.5 text-indigo-400" />
              <span>Export Scope:</span>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setScope('all')}
                className={`rounded-lg px-2.5 py-1 text-[11px] font-medium transition-colors ${
                  scope === 'all'
                    ? 'bg-indigo-600 text-white'
                    : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                }`}
              >
                All Servers ({sessions.length})
              </button>
              {hasFilter && (
                <button
                  type="button"
                  onClick={() => setScope('filtered')}
                  className={`rounded-lg px-2.5 py-1 text-[11px] font-medium transition-colors ${
                    scope === 'filtered'
                      ? 'bg-indigo-600 text-white'
                      : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                  }`}
                >
                  Filtered ({filteredSessions.length})
                </button>
              )}
              {hasSelection && (
                <button
                  type="button"
                  onClick={() => setScope('selected')}
                  className={`rounded-lg px-2.5 py-1 text-[11px] font-medium transition-colors ${
                    scope === 'selected'
                      ? 'bg-indigo-600 text-white'
                      : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                  }`}
                >
                  Selected ({selectedSessions.length})
                </button>
              )}
            </div>
          </div>

          {/* Format Grid */}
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
                  <div className="flex w-full items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      {renderFormatIcon(item.id)}
                      <span className="text-xs font-semibold text-white">{item.label}</span>
                    </div>
                    <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
                      {item.filename}
                    </span>
                  </div>
                  <p className="text-[11px] leading-snug text-slate-400">{item.description}</p>
                </button>
              );
            })}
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
            <pre className="max-h-48 overflow-auto rounded-xl border border-slate-800 bg-slate-950 p-3 font-mono text-[11px] leading-relaxed text-slate-300">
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
