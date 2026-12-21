import { useEffect, useMemo, useRef, useState } from 'react';
import { useEscapeKey } from '../hooks/usePanelDismiss';
import {
  ArrowLeftRight,
  Code2,
  Columns,
  CornerDownLeft,
  Folder,
  Layers,
  Search,
  Server,
  Sliders,
  X,
  Zap,
} from 'lucide-react';
import type { Session, Snippet, TunnelItem } from '../types';

export interface PaletteAction {
  id: string;
  label: string;
  subtitle?: string;
  keywords?: string;
  onSelect: () => void;
}

interface CommandPaletteModalProps {
  sessions: Session[];
  snippets: Snippet[];
  tunnels: TunnelItem[];
  hasActiveTab: boolean;
  actions: PaletteAction[];
  shortcutLabel?: string;
  onOpenSession: (session: Session) => void;
  onOpenSessionSplit?: (session: Session) => void;
  onRunSnippet: (snippet: Snippet) => void;
  onToggleTunnel: (tunnel: TunnelItem) => void;
  onOpenQuickConnect: (prefillTarget: string) => void;
  onClose: () => void;
}

type PaletteKind = 'quick' | 'server' | 'workspace' | 'tunnel' | 'snippet' | 'action';
type FilterTab = 'all' | 'server' | 'workspace' | 'tunnel' | 'snippet' | 'action';

interface PaletteItem {
  id: string;
  kind: PaletteKind;
  title: string;
  subtitle: string;
  protocolBadge?: string;
  badge: string;
  badgeTone: string;
  onExecute: () => void;
  onSecondaryExecute?: () => void;
  secondaryLabel?: string;
}

const SECTION_LABELS: Record<PaletteKind, string> = {
  quick: 'Quick Connect',
  server: 'Saved Servers',
  workspace: 'Saved Workspaces',
  tunnel: 'SSH Tunnels',
  snippet: 'Command Snippets',
  action: 'Workspace Actions',
};

const FILTER_TABS: Array<{ id: FilterTab; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'server', label: 'Servers' },
  { id: 'workspace', label: 'Workspaces' },
  { id: 'tunnel', label: 'Tunnels' },
  { id: 'snippet', label: 'Snippets' },
  { id: 'action', label: 'Actions' },
];

export function CommandPaletteModal({
  sessions,
  snippets,
  tunnels,
  hasActiveTab,
  actions,
  shortcutLabel = 'Ctrl+Shift+T',
  onOpenSession,
  onOpenSessionSplit,
  onRunSnippet,
  onToggleTunnel,
  onOpenQuickConnect,
  onClose,
}: CommandPaletteModalProps) {
  useEscapeKey(onClose);
  const [query, setQuery] = useState('');
  const [activeFilter, setActiveFilter] = useState<FilterTab>('all');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const allItems = useMemo<PaletteItem[]>(() => {
    const q = query.trim().toLowerCase();
    const out: PaletteItem[] = [];

    // Always offer Quick Connect at top when query looks like a host/IP or matches "quick"
    const looksLikeHost =
      q.length > 0 &&
      (q.includes('@') || q.includes('.') || q.includes(':')) &&
      !q.includes(' ');
    if (looksLikeHost || !q || 'quick connect ad-hoc ssh'.includes(q)) {
      out.push({
        id: 'quick-connect-entry',
        kind: 'quick',
        title: looksLikeHost ? `Quick Connect to ${query.trim()}` : 'Quick Connect (Ad-hoc SSH)',
        subtitle: 'Open an ephemeral SSH session without saving to sessions.json',
        badge: 'Quick',
        badgeTone: 'border-amber-500/40 bg-amber-500/15 text-amber-300',
        onExecute: () => {
          onClose();
          onOpenQuickConnect(looksLikeHost ? query.trim() : '');
        },
      });
    }

    // Saved Servers
    for (const s of sessions) {
      const hay = `${s.name} ${s.username} ${s.host} ${s.folder_id || ''} ${(s.tags || []).join(' ')} ${s.protocol || 'ssh'}`.toLowerCase();
      if (!q || hay.includes(q)) {
        const proto = (s.protocol || 'ssh').toUpperCase();
        out.push({
          id: `srv-${s.id}`,
          kind: 'server',
          title: s.name,
          subtitle: `${s.username ? `${s.username}@` : ''}${s.host}:${s.port}`,
          protocolBadge: proto,
          badge: s.folder_id || 'General',
          badgeTone: 'border-indigo-500/40 bg-indigo-500/15 text-indigo-200',
          onExecute: () => {
            onClose();
            onOpenSession(s);
          },
          onSecondaryExecute: onOpenSessionSplit
            ? () => {
                onClose();
                onOpenSessionSplit(s);
              }
            : undefined,
          secondaryLabel: 'Split',
        });
      }
    }

    // Saved Workspaces (separated cleanly from generic actions)
    for (const act of actions) {
      if (!act.id.startsWith('launch-workspace-')) continue;
      const hay = `${act.label} ${act.subtitle || ''} ${act.keywords || ''}`.toLowerCase();
      if (!q || hay.includes(q)) {
        out.push({
          id: `ws-${act.id}`,
          kind: 'workspace',
          title: act.label.replace(/^Launch Workspace:\s*/i, ''),
          subtitle: act.subtitle || 'Saved split layout & tunnels',
          badge: 'Workspace',
          badgeTone: 'border-violet-500/40 bg-violet-500/15 text-violet-200',
          onExecute: () => {
            onClose();
            act.onSelect();
          },
        });
      }
    }

    // SSH Tunnels
    for (const tun of tunnels) {
      const targetDesc =
        tun.type === 'local'
          ? `Local 127.0.0.1:${tun.local_port} → ${tun.remote_host}:${tun.remote_port}`
          : tun.type === 'remote'
          ? `Remote ${tun.remote_host || '127.0.0.1'}:${tun.remote_port} → ${tun.local_host || '127.0.0.1'}:${tun.local_port}`
          : `SOCKS5 127.0.0.1:${tun.local_port}`;
      const hay = `${tun.name} ${targetDesc} tunnel`.toLowerCase();
      if (!q || hay.includes(q)) {
        out.push({
          id: `tun-${tun.id}`,
          kind: 'tunnel',
          title: `${tun.running ? 'Stop' : 'Start'} Tunnel: ${tun.name}`,
          subtitle: targetDesc,
          badge: tun.running ? 'Running' : 'Stopped',
          badgeTone: tun.running
            ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
            : 'border-slate-700 bg-slate-800 text-slate-400',
          onExecute: () => {
            onClose();
            onToggleTunnel(tun);
          },
        });
      }
    }

    // Command Snippets (only when an active tab is available)
    if (hasActiveTab) {
      for (const snip of snippets) {
        const hay = `${snip.name} ${snip.command} ${snip.category || ''}`.toLowerCase();
        if (!q || hay.includes(q)) {
          out.push({
            id: `snip-${snip.id}`,
            kind: 'snippet',
            title: snip.name,
            subtitle: snip.command,
            badge: snip.auto_enter ? 'Run Snippet' : 'Paste Snippet',
            badgeTone: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300',
            onExecute: () => {
              onClose();
              onRunSnippet(snip);
            },
          });
        }
      }
    }

    // Workspace Actions
    for (const act of actions) {
      if (act.id.startsWith('launch-workspace-')) continue;
      const hay = `${act.label} ${act.subtitle || ''} ${act.keywords || ''}`.toLowerCase();
      if (!q || hay.includes(q)) {
        out.push({
          id: `act-${act.id}`,
          kind: 'action',
          title: act.label,
          subtitle: act.subtitle || 'Workspace action',
          badge: 'Action',
          badgeTone: 'border-cyan-500/40 bg-cyan-500/15 text-cyan-300',
          onExecute: () => {
            onClose();
            act.onSelect();
          },
        });
      }
    }

    return out;
  }, [
    query,
    sessions,
    snippets,
    tunnels,
    hasActiveTab,
    actions,
    onOpenSession,
    onOpenSessionSplit,
    onRunSnippet,
    onToggleTunnel,
    onOpenQuickConnect,
    onClose,
  ]);

  const counts = useMemo<Record<FilterTab, number>>(() => {
    const c: Record<FilterTab, number> = {
      all: allItems.length,
      server: 0,
      workspace: 0,
      tunnel: 0,
      snippet: 0,
      action: 0,
    };
    for (const it of allItems) {
      if (it.kind === 'quick') continue;
      c[it.kind] += 1;
    }
    return c;
  }, [allItems]);

  const items = useMemo(() => {
    if (activeFilter === 'all') return allItems;
    return allItems.filter((it) => it.kind === activeFilter);
  }, [allItems, activeFilter]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query, activeFilter]);

  useEffect(() => {
    const el = listRef.current?.querySelector(
      `[data-palette-idx="${selectedIndex}"]`
    ) as HTMLElement | null;
    el?.scrollIntoView({ block: 'nearest' });
  }, [selectedIndex]);

  const availableTabs = useMemo(
    () => FILTER_TABS.filter((t) => t.id === 'all' || counts[t.id] > 0 || activeFilter === t.id),
    [counts, activeFilter]
  );

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    } else if (e.key === 'Tab') {
      e.preventDefault();
      if (availableTabs.length > 1) {
        const curIdx = availableTabs.findIndex((t) => t.id === activeFilter);
        const delta = e.shiftKey ? -1 : 1;
        const nextTab = availableTabs[(curIdx + delta + availableTabs.length) % availableTabs.length];
        if (nextTab) setActiveFilter(nextTab.id);
      }
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedIndex((idx) => (items.length > 0 ? (idx + 1) % items.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedIndex((idx) =>
        items.length > 0 ? (idx - 1 + items.length) % items.length : 0
      );
    } else if (e.key === 'Enter' && items[selectedIndex]) {
      e.preventDefault();
      const target = items[selectedIndex];
      if ((e.metaKey || e.ctrlKey) && target.onSecondaryExecute) {
        target.onSecondaryExecute();
      } else {
        target.onExecute();
      }
    }
  };

  const renderIconTile = (kind: PaletteKind, selected: boolean) => {
    const base =
      'flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border transition-colors';
    switch (kind) {
      case 'quick':
        return (
          <div
            className={`${base} ${
              selected
                ? 'border-amber-400/60 bg-amber-500/25 text-amber-300'
                : 'border-amber-500/30 bg-amber-500/10 text-amber-400'
            }`}
          >
            <Zap className="h-4 w-4" />
          </div>
        );
      case 'server':
        return (
          <div
            className={`${base} ${
              selected
                ? 'border-indigo-400/60 bg-indigo-500/25 text-indigo-200'
                : 'border-indigo-500/30 bg-indigo-500/10 text-indigo-400'
            }`}
          >
            <Server className="h-4 w-4" />
          </div>
        );
      case 'workspace':
        return (
          <div
            className={`${base} ${
              selected
                ? 'border-violet-400/60 bg-violet-500/25 text-violet-200'
                : 'border-violet-500/30 bg-violet-500/10 text-violet-400'
            }`}
          >
            <Layers className="h-4 w-4" />
          </div>
        );
      case 'snippet':
        return (
          <div
            className={`${base} ${
              selected
                ? 'border-emerald-400/60 bg-emerald-500/25 text-emerald-200'
                : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400'
            }`}
          >
            <Code2 className="h-4 w-4" />
          </div>
        );
      case 'tunnel':
        return (
          <div
            className={`${base} ${
              selected
                ? 'border-cyan-400/60 bg-cyan-500/25 text-cyan-200'
                : 'border-cyan-500/30 bg-cyan-500/10 text-cyan-400'
            }`}
          >
            <ArrowLeftRight className="h-4 w-4" />
          </div>
        );
      default:
        return (
          <div
            className={`${base} ${
              selected
                ? 'border-slate-500 bg-slate-700/80 text-white'
                : 'border-slate-700/80 bg-slate-800/70 text-slate-300'
            }`}
          >
            <Sliders className="h-4 w-4" />
          </div>
        );
    }
  };

  const selectedItem = items[selectedIndex] || null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-slate-950/80 backdrop-blur-md pt-[8vh] p-4"
      data-modal-backdrop="true"
      onMouseDown={onClose}
    >
      <div
        onMouseDown={(e) => e.stopPropagation()}
        className="w-full max-w-3xl overflow-hidden rounded-2xl border border-slate-700/90 bg-slate-900/95 shadow-[0_24px_80px_rgba(0,0,0,0.85)] ring-1 ring-white/5"
      >
        {/* Search Bar */}
        <div className="flex items-center gap-3.5 border-b border-slate-800/90 bg-slate-950/60 px-5 py-4">
          <Search className="h-5 w-5 text-cyan-400 shrink-0" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Search servers, workspaces, tunnels, snippets, actions, or type user@host..."
            className="flex-1 bg-transparent text-base text-white placeholder-slate-500 focus:outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => {
                setQuery('');
                inputRef.current?.focus();
              }}
              className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white transition-colors"
              aria-label="Clear search"
            >
              <X className="h-4 w-4" />
            </button>
          )}
          <span className="hidden sm:inline-flex rounded-md border border-slate-800 bg-slate-900 px-2 py-0.5 font-mono text-[11px] text-slate-400">
            {items.length} result{items.length === 1 ? '' : 's'}
          </span>
          <kbd className="rounded-md border border-slate-700 bg-slate-800/90 px-2 py-0.5 font-mono text-[11px] text-slate-300">
            ESC
          </kbd>
        </div>

        {/* Category Filter Pills */}
        <div className="flex items-center gap-1.5 overflow-x-auto border-b border-slate-800/80 bg-slate-950/40 px-4 py-2">
          {availableTabs.map((tab) => {
            const active = activeFilter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setActiveFilter(tab.id);
                  inputRef.current?.focus();
                }}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition-all ${
                  active
                    ? 'bg-indigo-600/90 text-white shadow-sm'
                    : 'text-slate-400 hover:bg-slate-800/80 hover:text-slate-200'
                }`}
              >
                <span>{tab.label}</span>
                <span
                  className={`rounded-full px-1.5 py-0 font-mono text-[10px] ${
                    active ? 'bg-black/25 text-indigo-100' : 'bg-slate-800/90 text-slate-500'
                  }`}
                >
                  {counts[tab.id]}
                </span>
              </button>
            );
          })}
          <span className="ml-auto hidden sm:inline text-[10px] text-slate-500 pr-1">
            Press <kbd className="rounded border border-slate-700 bg-slate-800 px-1 py-0 font-mono text-slate-400">Tab</kbd> to switch
          </span>
        </div>

        {/* Results List */}
        <div
          ref={listRef}
          className="h-[460px] max-h-[60vh] overflow-y-auto px-2.5 py-2 space-y-0.5"
        >
          {items.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center gap-2 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-slate-800 bg-slate-950/70 text-slate-500">
                <Search className="h-5 w-5" />
              </div>
              <p className="text-sm font-medium text-slate-300">No matching results</p>
              <p className="text-xs text-slate-500">
                Try another keyword, press Tab to switch category, or type{' '}
                <span className="font-mono text-slate-300">user@host</span> for Quick Connect.
              </p>
            </div>
          ) : (
            items.map((item, idx) => {
              const selected = idx === selectedIndex;
              const prevKind = idx > 0 ? items[idx - 1].kind : null;
              const showSectionHeader = activeFilter === 'all' && item.kind !== prevKind;

              return (
                <div key={item.id}>
                  {showSectionHeader && (
                    <div className="px-3 pt-2.5 pb-1 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                      {SECTION_LABELS[item.kind]}
                    </div>
                  )}
                  <div
                    data-palette-idx={idx}
                    role="button"
                    tabIndex={-1}
                    onMouseEnter={() => setSelectedIndex(idx)}
                    onClick={() => item.onExecute()}
                    className={`group relative flex w-full cursor-pointer items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-left transition-all ${
                      selected
                        ? 'bg-indigo-600/20 ring-1 ring-indigo-500/45 shadow-sm'
                        : 'hover:bg-slate-800/55'
                    }`}
                  >
                    {selected && (
                      <span
                        aria-hidden="true"
                        className="absolute left-0 top-2 bottom-2 w-1 rounded-r-full bg-gradient-to-b from-cyan-400 to-indigo-400"
                      />
                    )}

                    <div className="flex items-center gap-3.5 min-w-0">
                      {renderIconTile(item.kind, selected)}
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span
                            className={`text-[13px] font-semibold truncate ${
                              selected ? 'text-white' : 'text-slate-100'
                            }`}
                          >
                            {item.title}
                          </span>
                          {item.protocolBadge && item.protocolBadge !== 'SSH' && (
                            <span
                              className={`shrink-0 rounded px-1.5 py-0 font-mono text-[10px] font-semibold ${
                                item.protocolBadge === 'RDP'
                                  ? 'bg-sky-500/20 text-sky-300'
                                  : 'bg-cyan-500/20 text-cyan-300'
                              }`}
                            >
                              {item.protocolBadge}
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 font-mono text-[11px] text-slate-400 truncate">
                          {item.subtitle}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {selected && item.onSecondaryExecute && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            item.onSecondaryExecute?.();
                          }}
                          className="inline-flex items-center gap-1 rounded-lg border border-cyan-500/40 bg-cyan-500/15 px-2 py-1 text-[11px] font-medium text-cyan-200 hover:bg-cyan-500/25 hover:text-white transition-colors"
                          title="Open in Split Pane (Cmd/Ctrl + Enter)"
                        >
                          <Columns className="h-3 w-3" />
                          <span>{item.secondaryLabel || 'Split'}</span>
                        </button>
                      )}
                      <span
                        className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[11px] font-medium ${item.badgeTone}`}
                      >
                        {item.kind === 'server' && <Folder className="h-3 w-3 opacity-70" />}
                        <span className="max-w-[130px] truncate">{item.badge}</span>
                      </span>
                      {selected && (
                        <span className="flex h-6 w-6 items-center justify-center rounded-md bg-indigo-500/25 text-indigo-300">
                          <CornerDownLeft className="h-3.5 w-3.5" />
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Footer Hints */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800/90 bg-slate-950/80 px-5 py-2.5 text-[11px] text-slate-400">
          <div className="flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-1">
              <kbd className="rounded border border-slate-700 bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-200">
                ↑↓
              </kbd>
              <span>Navigate</span>
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="rounded border border-slate-700 bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-200">
                Tab
              </kbd>
              <span>Category</span>
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="rounded border border-slate-700 bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-200">
                ↵
              </kbd>
              <span>Open</span>
            </span>
            {selectedItem?.onSecondaryExecute && (
              <span className="inline-flex items-center gap-1 text-cyan-300">
                <kbd className="rounded border border-cyan-500/40 bg-cyan-500/15 px-1.5 py-0.5 font-mono text-[10px] text-cyan-200">
                  ⌘/Ctrl + ↵
                </kbd>
                <span>Open in Split</span>
              </span>
            )}
          </div>
          <kbd className="rounded border border-slate-700/80 bg-slate-900 px-2 py-0.5 font-mono text-[10px] text-slate-400">
            {shortcutLabel}
          </kbd>
        </div>
      </div>
    </div>
  );
}
