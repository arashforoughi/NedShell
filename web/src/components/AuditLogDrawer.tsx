import { useRef, useCallback, useEffect, useState } from 'react';
import { useEscapeKey, useOutsideClick } from '../hooks/usePanelDismiss';
import {
  Download,
  RefreshCw,
  ScrollText,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../api';
import type { AuditEvent } from '../types';

interface AuditLogDrawerProps {
  onClose: () => void;
}

const CATEGORIES = [
  { id: 'all', label: 'All' },
  { id: 'ssh', label: 'SSH' },
  { id: 'sftp', label: 'SFTP' },
  { id: 'tunnel', label: 'Tunnels' },
  { id: 'config', label: 'Config' },
] as const;

function categoryBadgeClass(category: string): string {
  switch (category.toLowerCase()) {
    case 'ssh':
      return 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300';
    case 'sftp':
      return 'border-sky-500/40 bg-sky-500/15 text-sky-300';
    case 'tunnel':
      return 'border-cyan-500/40 bg-cyan-500/15 text-cyan-300';
    case 'vault':
      return 'border-amber-500/40 bg-amber-500/15 text-amber-300';
    default:
      return 'border-indigo-500/40 bg-indigo-500/15 text-indigo-300';
  }
}

function formatRelativeTime(iso: string): string {
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return iso;
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return new Date(ts).toLocaleString();
}

export function AuditLogDrawer({ onClose }: AuditLogDrawerProps) {
  const drawerRef = useRef<HTMLElement | null>(null);
  useEscapeKey(onClose, true);
  useOutsideClick(drawerRef, onClose, true);
  const [category, setCategory] = useState<string>('all');
  const [query, setQuery] = useState('');
  const [events, setEvents] = useState<AuditEvent[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const loadEvents = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await api.getAuditLogs(category, query);
      setEvents(res.events || []);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [category, query]);

  useEffect(() => {
    void loadEvents();
  }, [loadEvents]);

  const handleExportJson = () => {
    const blob = new Blob([JSON.stringify(events, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `nedshell-audit-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleClear = async () => {
    if (!window.confirm('Clear all recorded audit log events?')) return;
    try {
      await api.clearAuditLogs();
      await loadEvents();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <aside ref={drawerRef} className="flex w-96 shrink-0 flex-col border-l border-slate-800 bg-slate-900/95">
      <div className="flex items-center justify-between border-b border-slate-800 px-3.5 py-2.5">
        <div className="flex items-center gap-2">
          <ScrollText className="h-4 w-4 text-emerald-400" />
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-200">
            Activity Audit Log
          </h3>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => void loadEvents()}
            className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
            title="Refresh Audit Log"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin text-cyan-400' : ''}`} />
          </button>
          <button
            type="button"
            onClick={handleExportJson}
            className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-cyan-300"
            title="Export Filtered Events as JSON"
          >
            <Download className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => void handleClear()}
            className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-rose-400"
            title="Clear Audit Log"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Category Pills & Search */}
      <div className="border-b border-slate-800/90 bg-slate-950/60 p-2.5 space-y-2">
        <div className="flex flex-wrap gap-1">
          {CATEGORIES.map((cat) => (
            <button
              key={cat.id}
              type="button"
              onClick={() => setCategory(cat.id)}
              className={`rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
                category === cat.id
                  ? 'bg-indigo-600 text-white'
                  : 'border border-slate-800 bg-slate-900 text-slate-400 hover:text-slate-200'
              }`}
            >
              {cat.label}
            </button>
          ))}
        </div>

        <div className="relative">
          <Search className="absolute left-2.5 top-2 h-3 w-3 text-slate-500" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search host, file path, or action..."
            className="w-full rounded-md border border-slate-800 bg-slate-950 pl-7 pr-2.5 py-1 text-xs text-slate-200 focus:border-indigo-500 focus:outline-none"
          />
        </div>
      </div>

      {error && (
        <div className="border-b border-rose-500/40 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-300">
          {error}
        </div>
      )}

      <div className="flex-1 overflow-y-auto divide-y divide-slate-800/60">
        {events.map((ev) => (
          <div key={ev.id} className="px-3 py-2.5 space-y-1 hover:bg-slate-800/40">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 min-w-0">
                <span
                  className={`shrink-0 rounded border px-1.5 py-0 font-mono text-[9px] font-semibold uppercase ${categoryBadgeClass(
                    ev.category
                  )}`}
                >
                  {ev.category}
                </span>
                <span className="font-mono text-[11px] font-semibold text-slate-200 truncate">
                  {ev.action}
                </span>
              </div>
              <span
                title={new Date(ev.timestamp).toLocaleString()}
                className="shrink-0 font-mono text-[10px] text-slate-500"
              >
                {formatRelativeTime(ev.timestamp)}
              </span>
            </div>

            <div className="font-mono text-[11px] text-cyan-300/90 break-all">{ev.target}</div>

            {ev.detail && (
              <div className="font-mono text-[10px] text-slate-400 break-all">{ev.detail}</div>
            )}
          </div>
        ))}

        {!loading && events.length === 0 && (
          <div className="p-6 text-center text-xs text-slate-500">
            No audit events recorded for this filter.
          </div>
        )}
      </div>
    </aside>
  );
}
