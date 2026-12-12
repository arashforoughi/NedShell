import { useEffect, useMemo, useRef, useState } from 'react';
import { useEscapeKey } from '../hooks/usePanelDismiss';
import {
  ArrowLeftRight,
  Code2,
  CornerDownLeft,
  Search,
  Server,
  Sliders,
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
  onOpenSession: (session: Session) => void;
  onRunSnippet: (snippet: Snippet) => void;
  onToggleTunnel: (tunnel: TunnelItem) => void;
  onOpenQuickConnect: (prefillTarget: string) => void;
  onClose: () => void;
}

interface PaletteItem {
  id: string;
  kind: 'quick' | 'server' | 'snippet' | 'tunnel' | 'action';
  title: string;
  subtitle: string;
  badge: string;
  badgeTone: string;
  onExecute: () => void;
}

export function CommandPaletteModal({
  sessions,
  snippets,
  tunnels,
  hasActiveTab,
  actions,
  onOpenSession,
  onRunSnippet,
  onToggleTunnel,
  onOpenQuickConnect,
  onClose,
}: CommandPaletteModalProps) {
  useEscapeKey(onClose);
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const items = useMemo<PaletteItem[]>(() => {
    const q = query.trim().toLowerCase();
    const out: PaletteItem[] = [];

    // Always offer Quick Connect at top when query looks like a host/IP or matches "quick"
    const looksLikeHost =
      q.length > 0 &&
      (q.includes('@') || q.includes('.') || q.includes(':')) &&
      !q.includes(' ');
    if (looksLikeHost || !q || 'quick connect'.includes(q)) {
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
      const hay = `${s.name} ${s.username} ${s.host} ${s.folder_id || ''}`.toLowerCase();
      if (!q || hay.includes(q)) {
        out.push({
          id: `srv-${s.id}`,
          kind: 'server',
          title: s.name,
          subtitle: `${s.username}@${s.host}:${s.port}`,
          badge: s.folder_id || 'General',
          badgeTone: 'border-indigo-500/40 bg-indigo-500/15 text-indigo-300',
          onExecute: () => {
            onClose();
            onOpenSession(s);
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

    // Workspace Actions
    for (const act of actions) {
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
    onRunSnippet,
    onToggleTunnel,
    onOpenQuickConnect,
    onClose,
  ]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  useEffect(() => {
    const el = listRef.current?.children[selectedIndex] as HTMLElement | undefined;
    el?.scrollIntoView({ block: 'nearest' });
  }, [selectedIndex]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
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
      items[selectedIndex].onExecute();
    }
  };

  const renderIcon = (kind: PaletteItem['kind']) => {
    switch (kind) {
      case 'quick':
        return <Zap className="h-4 w-4 text-amber-400 shrink-0" />;
      case 'server':
        return <Server className="h-4 w-4 text-indigo-400 shrink-0" />;
      case 'snippet':
        return <Code2 className="h-4 w-4 text-emerald-400 shrink-0" />;
      case 'tunnel':
        return <ArrowLeftRight className="h-4 w-4 text-cyan-400 shrink-0" />;
      default:
        return <Sliders className="h-4 w-4 text-slate-400 shrink-0" />;
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-slate-950/80 backdrop-blur-sm pt-[12vh] p-4"
     data-modal-backdrop="true" onMouseDown={onClose}>
      <div
        onMouseDown={(e) => e.stopPropagation()}
        className="w-full max-w-xl rounded-xl border border-slate-700/90 bg-slate-900 shadow-2xl overflow-hidden"
      >
        <div className="flex items-center gap-3 border-b border-slate-800 px-4 py-3">
          <Search className="h-4 w-4 text-cyan-400 shrink-0" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Search servers, snippets, tunnels, actions, or type user@host..."
            className="flex-1 bg-transparent text-sm text-white placeholder-slate-500 focus:outline-none"
          />
          <kbd className="rounded border border-slate-700 bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
            ESC
          </kbd>
        </div>

        <div ref={listRef} className="max-h-80 overflow-y-auto divide-y divide-slate-800/40">
          {items.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">
              No matching servers, snippets, or actions.
            </div>
          ) : (
            items.map((item, idx) => {
              const selected = idx === selectedIndex;
              return (
                <button
                  key={item.id}
                  type="button"
                  onMouseEnter={() => setSelectedIndex(idx)}
                  onClick={() => item.onExecute()}
                  className={`flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left transition-colors ${
                    selected ? 'bg-indigo-600/20' : 'hover:bg-slate-800/50'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    {renderIcon(item.kind)}
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-white truncate">{item.title}</div>
                      <div className="font-mono text-[11px] text-slate-400 truncate">
                        {item.subtitle}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <span
                      className={`rounded border px-2 py-0.5 text-[10px] font-medium ${item.badgeTone}`}
                    >
                      {item.badge}
                    </span>
                    {selected && <CornerDownLeft className="h-3.5 w-3.5 text-indigo-400" />}
                  </div>
                </button>
              );
            })
          )}
        </div>

        <div className="flex items-center justify-between border-t border-slate-800 bg-slate-950/70 px-4 py-1.5 text-[11px] text-slate-500">
          <span>↑↓ Navigate · Enter Execute</span>
          <span>Ctrl+K / Cmd+K</span>
        </div>
      </div>
    </div>
  );
}