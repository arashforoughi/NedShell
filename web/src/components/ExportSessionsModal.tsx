import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  FileCode2,
  FileJson,
  FileSpreadsheet,
  FileText,
  Folder as FolderIcon,
  FolderOpen,
  ListChecks,
  Minus,
  Monitor,
  Search,
  Server,
  Star,
  Terminal,
  X,
} from 'lucide-react';
import { parseSessionTags, resolveSessionTabTheme } from '../envTheme';
import type { CredentialMeta, Folder, Session } from '../types';
import {
  EXPORT_FORMATS,
  downloadExportArtifact,
  exportSessions,
  groupSessionsByFolder,
  resolveFolderPath,
  type ExportFormat,
} from '../utils/sessionExport';

const FOLDER_PALETTES = [
  {
    iconClosed: 'text-amber-400/90',
    iconOpen: 'text-amber-400',
    iconWrap: 'bg-amber-500/12 border-amber-500/30',
    headerBg: 'bg-amber-500/[0.06] hover:bg-amber-500/[0.11] border-amber-500/25',
    badge: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  },
  {
    iconClosed: 'text-cyan-400/90',
    iconOpen: 'text-cyan-400',
    iconWrap: 'bg-cyan-500/12 border-cyan-500/30',
    headerBg: 'bg-cyan-500/[0.06] hover:bg-cyan-500/[0.11] border-cyan-500/25',
    badge: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30',
  },
  {
    iconClosed: 'text-emerald-400/90',
    iconOpen: 'text-emerald-400',
    iconWrap: 'bg-emerald-500/12 border-emerald-500/30',
    headerBg: 'bg-emerald-500/[0.06] hover:bg-emerald-500/[0.11] border-emerald-500/25',
    badge: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  },
  {
    iconClosed: 'text-violet-400/90',
    iconOpen: 'text-violet-400',
    iconWrap: 'bg-violet-500/12 border-violet-500/30',
    headerBg: 'bg-violet-500/[0.06] hover:bg-violet-500/[0.11] border-violet-500/25',
    badge: 'bg-violet-500/15 text-violet-300 border-violet-500/30',
  },
  {
    iconClosed: 'text-sky-400/90',
    iconOpen: 'text-sky-400',
    iconWrap: 'bg-sky-500/12 border-sky-500/30',
    headerBg: 'bg-sky-500/[0.06] hover:bg-sky-500/[0.11] border-sky-500/25',
    badge: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
  },
  {
    iconClosed: 'text-teal-400/90',
    iconOpen: 'text-teal-400',
    iconWrap: 'bg-teal-500/12 border-teal-500/30',
    headerBg: 'bg-teal-500/[0.06] hover:bg-teal-500/[0.11] border-teal-500/25',
    badge: 'bg-teal-500/15 text-teal-300 border-teal-500/30',
  },
];

function getFolderStyle(folder: string) {
  if (folder === 'General') {
    return {
      iconClosed: 'text-sky-400/90',
      iconOpen: 'text-sky-400',
      iconWrap: 'bg-sky-500/10 border-sky-500/25',
      headerBg: 'bg-slate-800/55 hover:bg-slate-800/85 border-slate-700/70',
      badge: 'bg-slate-800/95 text-slate-300 border-slate-700/80',
    };
  }
  let hash = 0;
  for (let i = 0; i < folder.length; i++) {
    hash = (hash * 31 + folder.charCodeAt(i)) >>> 0;
  }
  return FOLDER_PALETTES[hash % FOLDER_PALETTES.length];
}

interface ExportSessionsModalProps {
  sessions: Session[];
  folders: Folder[];
  credentials: CredentialMeta[];
  searchQuery: string;
  selectedSessionIds: string[];
  onClose: () => void;
  onExported?: (message: string) => void;
}

interface SelectExportServersModalProps {
  sessions: Session[];
  folders: Folder[];
  checkedIds: Set<string>;
  onApply: (nextIds: Set<string>) => void;
  onClose: () => void;
}

function SelectExportServersModal({
  sessions,
  folders,
  checkedIds,
  onApply,
  onClose,
}: SelectExportServersModalProps) {
  const [draftIds, setDraftIds] = useState<Set<string>>(() => new Set(checkedIds));
  const [query, setQuery] = useState('');
  const [collapsedKeys, setCollapsedKeys] = useState<Set<string>>(() => new Set());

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

  const folderMap = useMemo(() => {
    const map = new Map<string, Folder>();
    folders.forEach((f) => map.set(f.id, f));
    return map;
  }, [folders]);

  const sessionNameById = useMemo(() => {
    const map = new Map<string, string>();
    sessions.forEach((s) => map.set(s.id, s.name || s.host));
    return map;
  }, [sessions]);

  const favoriteIds = useMemo(
    () => sessions.filter((s) => s.favorite).map((s) => s.id),
    [sessions]
  );

  const filteredSessions = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return sessions;
    return sessions.filter((s) => {
      const fLabel = (resolveFolderPath(s.folder_id, folderMap) || 'General').toLowerCase();
      const tagText = parseSessionTags(s.tags)
        .map((t) => t.label.toLowerCase())
        .join(' ');
      return (
        s.name.toLowerCase().includes(q) ||
        s.host.toLowerCase().includes(q) ||
        s.username.toLowerCase().includes(q) ||
        (s.environment || '').toLowerCase().includes(q) ||
        fLabel.includes(q) ||
        tagText.includes(q)
      );
    });
  }, [sessions, folderMap, query]);

  const groups = useMemo(
    () => groupSessionsByFolder(filteredSessions, folders),
    [filteredSessions, folders]
  );

  const selectedFolderCount = useMemo(() => {
    const selectedList = sessions.filter((s) => draftIds.has(s.id));
    return groupSessionsByFolder(selectedList, folders).length;
  }, [sessions, draftIds, folders]);

  const toggleServer = (id: string) => {
    setDraftIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const toggleFolder = (groupSessions: Session[]) => {
    const ids = groupSessions.map((s) => s.id);
    const allChecked = ids.every((id) => draftIds.has(id));
    setDraftIds((prev) => {
      const next = new Set(prev);
      if (allChecked) {
        ids.forEach((id) => next.delete(id));
      } else {
        ids.forEach((id) => next.add(id));
      }
      return next;
    });
  };

  const toggleCollapse = (key: string) => {
    setCollapsedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="flex max-h-[86vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-slate-700/90 bg-slate-900 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-cyan-500/30 bg-cyan-500/15 text-cyan-300">
              <ListChecks className="h-4 w-4" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-white">Select Servers & Folders</h3>
              <p className="text-[11px] text-slate-400">
                Click a folder header to toggle the entire group or pick individual sessions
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

        {/* Search & Quick Selection Bar */}
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-800/80 bg-slate-950/60 px-5 py-2.5">
          <div className="relative flex-1 min-w-[180px]">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
            <input
              autoFocus
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter by folder, server, tag, or host..."
              className="w-full rounded-lg border border-slate-800 bg-slate-900 pl-8 pr-3 py-1.5 text-xs text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
            />
          </div>
          {favoriteIds.length > 0 && (
            <button
              type="button"
              onClick={() => setDraftIds(new Set(favoriteIds))}
              className="inline-flex items-center gap-1 rounded-lg border border-amber-500/35 bg-amber-500/10 px-2.5 py-1.5 text-xs font-medium text-amber-300 hover:bg-amber-500/20"
            >
              <Star className="h-3 w-3 fill-amber-400 text-amber-400" />
              <span>Favorites</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setDraftIds(new Set(sessions.map((s) => s.id)))}
            className="rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
          >
            Select All
          </button>
          <button
            type="button"
            onClick={() => setDraftIds(new Set())}
            className="rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-700"
          >
            Clear
          </button>
        </div>

        {/* Sidebar-Styled Folder & Session Tree */}
        <div className="flex-1 space-y-3 overflow-y-auto p-4">
          {groups.length === 0 ? (
            <div className="rounded-xl border border-slate-800 bg-slate-950/50 py-8 text-center text-xs text-slate-500">
              No folders or sessions match your filter.
            </div>
          ) : (
            groups.map((group) => {
              const isCollapsed = !query.trim() && collapsedKeys.has(group.folderKey);
              const checkedInGroup = group.sessions.filter((s) => draftIds.has(s.id)).length;
              const allChecked =
                checkedInGroup === group.sessions.length && group.sessions.length > 0;
              const someChecked = checkedInGroup > 0 && !allChecked;
              const folderStyle = getFolderStyle(group.folderLabel);
              const folderSegments = group.folderLabel.split('/');

              return (
                <div key={group.folderKey} className="space-y-1.5">
                  {/* Sidebar-style Folder Header */}
                  <div
                    className={`flex items-center justify-between rounded-xl border px-2.5 py-2 transition-colors ${folderStyle.headerBg}`}
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-2">
                      <button
                        type="button"
                        onClick={() => toggleCollapse(group.folderKey)}
                        className="rounded-md p-1 text-slate-400 hover:bg-slate-800/80 hover:text-white"
                        title={isCollapsed ? 'Expand folder' : 'Collapse folder'}
                      >
                        {isCollapsed ? (
                          <ChevronRight className="h-3.5 w-3.5" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5" />
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() => toggleFolder(group.sessions)}
                        className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                      >
                        <span
                          className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors ${
                            allChecked
                              ? 'border-indigo-500 bg-indigo-600 text-white'
                              : someChecked
                                ? 'border-indigo-400 bg-indigo-500/25 text-indigo-200'
                                : 'border-slate-600 bg-slate-950/80'
                          }`}
                        >
                          {allChecked && <Check className="h-3 w-3 stroke-[2.5]" />}
                          {someChecked && <Minus className="h-3 w-3 stroke-[2.5]" />}
                        </span>

                        <span
                          className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border ${folderStyle.iconWrap}`}
                        >
                          {isCollapsed ? (
                            <FolderIcon className={`h-3.5 w-3.5 ${folderStyle.iconClosed}`} />
                          ) : (
                            <FolderOpen className={`h-3.5 w-3.5 ${folderStyle.iconOpen}`} />
                          )}
                        </span>

                        <div className="flex min-w-0 items-center gap-1 truncate">
                          {folderSegments.map((seg, idx) => (
                            <span key={idx} className="inline-flex items-center gap-1 truncate">
                              {idx > 0 && <span className="text-slate-500">/</span>}
                              <span
                                className={
                                  idx === folderSegments.length - 1
                                    ? 'truncate text-xs font-semibold text-slate-100'
                                    : 'truncate text-xs font-medium text-slate-400'
                                }
                              >
                                {seg}
                              </span>
                            </span>
                          ))}
                        </div>
                      </button>
                    </div>

                    <span
                      className={`ml-2 shrink-0 rounded-md border px-2 py-0.5 font-mono text-[10px] font-medium ${folderStyle.badge}`}
                    >
                      {checkedInGroup}/{group.sessions.length}
                    </span>
                  </div>

                  {/* Indented Tree Session Rows (matching sidebar session cards) */}
                  {!isCollapsed && (
                    <div className="ml-4 space-y-1 border-l border-slate-800/90 pl-3">
                      {group.sessions.map((s) => {
                        const isChecked = draftIds.has(s.id);
                        const customTags = parseSessionTags(s.tags);
                        const tabTheme = resolveSessionTabTheme(s);
                        const proto = (s.protocol || 'ssh').toUpperCase();
                        const defPort = proto === 'RDP' ? 3389 : proto === 'VNC' ? 5900 : 22;
                        const port = s.port || defPort;
                        const jumpCount = s.jump_host_ids?.length || 0;
                        const firstJumpName =
                          jumpCount > 0 ? sessionNameById.get(s.jump_host_ids![0]) : undefined;

                        return (
                          <button
                            key={s.id}
                            type="button"
                            onClick={() => toggleServer(s.id)}
                            className={`group flex w-full items-center justify-between gap-2.5 rounded-xl border px-3 py-2 text-left transition-all ${
                              isChecked
                                ? 'border-indigo-500/45 bg-indigo-500/12 text-white shadow-sm hover:bg-indigo-500/18'
                                : 'border-slate-800/80 bg-slate-950/55 text-slate-300 hover:border-slate-700 hover:bg-slate-800/55'
                            }`}
                          >
                            <div className="flex min-w-0 flex-1 items-center gap-2.5">
                              {/* Selection Checkbox */}
                              <span
                                className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors ${
                                  isChecked
                                    ? 'border-indigo-500 bg-indigo-600 text-white'
                                    : 'border-slate-700 bg-slate-900 group-hover:border-slate-500'
                                }`}
                              >
                                {isChecked && <Check className="h-3 w-3 stroke-[2.5]" />}
                              </span>

                              {/* Protocol Icon Badge */}
                              <span
                                className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border ${
                                  isChecked
                                    ? 'border-indigo-500/35 bg-slate-900/90'
                                    : 'border-slate-800 bg-slate-900/70'
                                }`}
                              >
                                {proto === 'SSH' ? (
                                  <Terminal
                                    className={`h-3.5 w-3.5 ${
                                      tabTheme ? tabTheme.tabIconClass : 'text-emerald-400'
                                    }`}
                                  />
                                ) : (
                                  <Monitor
                                    className={`h-3.5 w-3.5 ${
                                      tabTheme ? tabTheme.tabIconClass : 'text-amber-400'
                                    }`}
                                  />
                                )}
                              </span>

                              {/* Two-line Session Title + user@host:port Subtitle */}
                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="truncate text-xs font-semibold text-slate-100">
                                    {s.name || s.host}
                                  </span>
                                  {s.favorite && (
                                    <Star className="h-3 w-3 shrink-0 fill-amber-400 text-amber-400" />
                                  )}
                                  {proto !== 'SSH' && (
                                    <span className="shrink-0 rounded border border-amber-500/35 bg-amber-500/15 px-1.5 py-0.2 text-[9px] font-semibold tracking-wide text-amber-300">
                                      {proto}
                                    </span>
                                  )}
                                  {s.environment && (
                                    <span className="shrink-0 rounded border border-slate-700 bg-slate-800 px-1.5 py-0.2 text-[9px] font-medium text-slate-300">
                                      {s.environment}
                                    </span>
                                  )}
                                  {customTags.map((tag) => (
                                    <span
                                      key={tag.raw}
                                      className={`shrink-0 rounded border px-1.5 py-0.2 text-[9px] font-medium ${tag.badgeClass}`}
                                    >
                                      {tag.label}
                                    </span>
                                  ))}
                                </div>

                                <div className="mt-0.5 flex items-center gap-2 truncate font-mono text-[11px] text-slate-400">
                                  <span className="truncate">
                                    {s.username ? `${s.username}@` : ''}
                                    {s.host}
                                    {port !== 22 ? `:${port}` : ''}
                                  </span>
                                  {jumpCount > 0 && (
                                    <span className="shrink-0 rounded bg-slate-800/90 px-1.5 py-0.2 font-sans text-[10px] text-cyan-300/90">
                                      via {firstJumpName || `${jumpCount} jump`}
                                      {jumpCount > 1 ? ` +${jumpCount - 1}` : ''}
                                    </span>
                                  )}
                                </div>
                              </div>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-slate-800 bg-slate-950/70 px-5 py-3">
          <span className="text-xs text-slate-300">
            <strong className="font-semibold text-white">{draftIds.size}</strong> of{' '}
            {sessions.length} server(s) across{' '}
            <strong className="font-semibold text-white">{selectedFolderCount}</strong> folder(s)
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
              onClick={() => {
                onApply(draftIds);
                onClose();
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500"
            >
              <Check className="h-3.5 w-3.5" />
              <span>Apply Selection</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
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
  const [showServerPicker, setShowServerPicker] = useState(false);

  const folderMap = useMemo(() => {
    const map = new Map<string, Folder>();
    folders.forEach((f) => map.set(f.id, f));
    return map;
  }, [folders]);

  const sidebarFilteredIds = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return sessions.map((s) => s.id);
    return sessions
      .filter((s) => {
        const fLabel = (resolveFolderPath(s.folder_id, folderMap) || 'General').toLowerCase();
        const tagStr = (s.tags || []).join(' ').toLowerCase();
        return (
          s.name.toLowerCase().includes(q) ||
          s.host.toLowerCase().includes(q) ||
          s.username.toLowerCase().includes(q) ||
          (s.environment || '').toLowerCase().includes(q) ||
          fLabel.includes(q) ||
          tagStr.includes(q)
        );
      })
      .map((s) => s.id);
  }, [sessions, folderMap, searchQuery]);

  const [checkedIds, setCheckedIds] = useState<Set<string>>(() => {
    if (selectedSessionIds.length > 0) {
      return new Set(selectedSessionIds);
    }
    if (searchQuery.trim().length > 0 && sidebarFilteredIds.length > 0) {
      return new Set(sidebarFilteredIds);
    }
    return new Set(sessions.map((s) => s.id));
  });

  const selectedSessions = useMemo(
    () => sessions.filter((s) => checkedIds.has(s.id)),
    [sessions, checkedIds]
  );

  const selectedGroups = useMemo(
    () => groupSessionsByFolder(selectedSessions, folders),
    [selectedSessions, folders]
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
    <>
      <div
        className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
        onClick={onClose}
      >
        <div
          className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-800 bg-slate-900 shadow-2xl"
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
                  Download hosts grouped by folder as Excel, OpenSSH config, Ansible, CSV, JSON, or Markdown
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
            {/* Target Servers Summary Bar + Dedicated Picker Trigger */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-950/75 px-4 py-3">
              <div className="flex items-center gap-2.5">
                <Server className="h-4 w-4 shrink-0 text-indigo-400" />
                <div>
                  <div className="text-xs font-semibold text-white">
                    {checkedIds.size === sessions.length
                      ? `All ${sessions.length} servers selected`
                      : `${checkedIds.size} of ${sessions.length} servers selected`}
                  </div>
                  <div className="text-[11px] text-slate-400">
                    {selectedGroups.length > 0
                      ? `Across ${selectedGroups.length} folder${selectedGroups.length === 1 ? '' : 's'}: ${selectedGroups
                          .slice(0, 3)
                          .map((g) => g.folderLabel)
                          .join(', ')}${selectedGroups.length > 3 ? ` +${selectedGroups.length - 3} more` : ''}`
                      : 'No servers selected'}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {checkedIds.size !== sessions.length && (
                  <button
                    type="button"
                    onClick={() => setCheckedIds(new Set(sessions.map((s) => s.id)))}
                    className="rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
                  >
                    All ({sessions.length})
                  </button>
                )}
                {hasSidebarFilter && (
                  <button
                    type="button"
                    onClick={() => setCheckedIds(new Set(sidebarFilteredIds))}
                    className="rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
                  >
                    Filtered ({sidebarFilteredIds.length})
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowServerPicker(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/40 bg-cyan-500/15 px-3 py-1.5 text-xs font-semibold text-cyan-200 transition-colors hover:bg-cyan-500/25 hover:text-white"
                >
                  <ListChecks className="h-3.5 w-3.5 text-cyan-300" />
                  <span>Select Servers...</span>
                </button>
              </div>
            </div>

            {/* Format Grid */}
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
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
              <pre className="max-h-52 overflow-auto rounded-xl border border-slate-800 bg-slate-950 p-3 font-mono text-[11px] leading-relaxed text-slate-300">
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

      {showServerPicker && (
        <SelectExportServersModal
          sessions={sessions}
          folders={folders}
          checkedIds={checkedIds}
          onApply={(nextIds) => setCheckedIds(nextIds)}
          onClose={() => setShowServerPicker(false)}
        />
      )}
    </>
  );
}
