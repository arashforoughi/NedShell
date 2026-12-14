import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ClipboardList, Copy, CornerDownLeft, Search, Trash2, X } from 'lucide-react';
import { api } from '../api';
import { useEscapeKey } from '../hooks/usePanelDismiss';

export interface ClipboardHistoryEntry {
  id: string;
  text: string;
  created_at: string;
}

const LOCAL_HISTORY_KEY = 'nedshell_clipboard_history_v1';

export function recordLocalClipboardHistory(text: string): void {
  if (!text || !text.trim() || text.length > 65536) return;
  try {
    const raw = localStorage.getItem(LOCAL_HISTORY_KEY);
    const existing: ClipboardHistoryEntry[] = raw ? JSON.parse(raw) : [];
    const filtered = existing.filter((i) => i.text !== text);
    const next: ClipboardHistoryEntry[] = [
      { id: `loc_${Date.now().toString(36)}`, text, created_at: new Date().toISOString() },
      ...filtered,
    ].slice(0, 50);
    localStorage.setItem(LOCAL_HISTORY_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage errors
  }
}

function loadLocalClipboardHistory(): ClipboardHistoryEntry[] {
  try {
    const raw = localStorage.getItem(LOCAL_HISTORY_KEY);
    return raw ? (JSON.parse(raw) as ClipboardHistoryEntry[]) : [];
  } catch {
    return [];
  }
}

function formatRelativeTime(iso: string): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 10) return 'just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return `${Math.floor(diffHr / 24)}d ago`;
}

interface ClipboardHistoryModalProps {
  shortcutLabel: string;
  hasActiveTerminal: boolean;
  onPasteItem: (text: string) => void;
  onClose: () => void;
}

export function ClipboardHistoryModal({
  shortcutLabel,
  hasActiveTerminal,
  onPasteItem,
  onClose,
}: ClipboardHistoryModalProps) {
  const [items, setItems] = useState<ClipboardHistoryEntry[]>(() => loadLocalClipboardHistory());
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);

  useEscapeKey(onClose);

  useEffect(() => {
    searchRef.current?.focus();
    let cancelled = false;
    void (async () => {
      try {
        const res = await api.getClipboardHistory();
        if (cancelled) return;
        const remote = res.items || [];
        const local = loadLocalClipboardHistory();
        const seen = new Set<string>();
        const merged: ClipboardHistoryEntry[] = [];
        for (const item of [...remote, ...local]) {
          if (!item?.text || seen.has(item.text)) continue;
          seen.add(item.text);
          merged.push(item);
        }
        setItems(merged.slice(0, 50));
      } catch {
        // Keep local fallback items
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter((item) => item.text.toLowerCase().includes(q));
  }, [items, query]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  const handleSelectAndPaste = (text: string) => {
    recordLocalClipboardHistory(text);
    void api.writeClipboard(text).catch(() => {});
    onPasteItem(text);
    onClose();
  };

  const handleDelete = async (id: string, text: string) => {
    setItems((prev) => prev.filter((i) => i.id !== id && i.text !== text));
    try {
      const local = loadLocalClipboardHistory().filter((i) => i.id !== id && i.text !== text);
      localStorage.setItem(LOCAL_HISTORY_KEY, JSON.stringify(local));
    } catch {
      // Ignore
    }
    if (!id.startsWith('loc_')) {
      await api.deleteClipboardHistory(id).catch(() => {});
    }
  };

  const handleClearAll = async () => {
    setItems([]);
    try {
      localStorage.removeItem(LOCAL_HISTORY_KEY);
    } catch {
      // Ignore
    }
    await api.deleteClipboardHistory().catch(() => {});
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 backdrop-blur-sm p-4"
      data-modal-backdrop="true"
      onMouseDown={onClose}
    >
      <div
        className="w-full max-w-2xl rounded-xl border border-slate-800 bg-slate-900 shadow-2xl overflow-hidden flex flex-col max-h-[82vh]"
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setSelectedIndex((idx) => (filtered.length ? (idx + 1) % filtered.length : 0));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setSelectedIndex((idx) =>
              filtered.length ? (idx - 1 + filtered.length) % filtered.length : 0
            );
          } else if (e.key === 'Enter' && !e.shiftKey) {
            const target = filtered[selectedIndex];
            if (target) {
              e.preventDefault();
              handleSelectAndPaste(target.text);
            }
          } else if (e.altKey && e.code.startsWith('Digit')) {
            const num = Number(e.code.slice(5));
            if (num >= 1 && num <= 9 && filtered[num - 1]) {
              e.preventDefault();
              handleSelectAndPaste(filtered[num - 1].text);
            }
          }
        }}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3.5 shrink-0">
          <div className="flex items-center gap-2">
            <ClipboardList className="h-4 w-4 text-cyan-400" />
            <h2 className="text-sm font-semibold text-white">Clipboard History</h2>
            <span className="rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
              {shortcutLabel}
            </span>
          </div>
          <div className="flex items-center gap-2">
            {items.length > 0 && (
              <button
                type="button"
                onClick={handleClearAll}
                className="flex items-center gap-1 rounded px-2 py-1 text-xs text-slate-400 hover:bg-rose-500/15 hover:text-rose-300"
                title="Clear all saved clipboard entries"
              >
                <Trash2 className="h-3.5 w-3.5" /> Clear All
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Search */}
        <div className="border-b border-slate-800 bg-slate-950/60 px-4 py-2.5 shrink-0">
          <div className="relative flex items-center">
            <Search className="pointer-events-none absolute left-3 h-3.5 w-3.5 text-slate-400" />
            <input
              ref={searchRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter copied commands, snippets, or URLs..."
              className="w-full rounded-lg border border-slate-700 bg-slate-950 py-1.5 pl-9 pr-3 text-xs text-white placeholder-slate-400 focus:border-cyan-500 focus:outline-none"
            />
          </div>
        </div>

        {/* Entries List */}
        <div className="flex-1 overflow-y-auto p-3 space-y-2">
          {filtered.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-800 px-4 py-10 text-center text-xs text-slate-400">
              {items.length === 0
                ? 'No clipboard entries captured yet. Copy anything in NedShell or another app and press ' +
                  shortcutLabel +
                  '.'
                : 'No clipboard entries match your filter.'}
            </div>
          ) : (
            filtered.map((item, idx) => {
              const active = idx === selectedIndex;
              const lines = item.text.split(/\r?\n/);
              const previewLines = lines.slice(0, 4).join('\n');
              const extraLines = Math.max(0, lines.length - 4);
              return (
                <div
                  key={item.id}
                  onMouseEnter={() => setSelectedIndex(idx)}
                  onClick={() => handleSelectAndPaste(item.text)}
                  className={`group cursor-pointer rounded-xl border p-3 transition-colors ${
                    active
                      ? 'border-cyan-500/70 bg-cyan-500/10'
                      : 'border-slate-800 bg-slate-950/75 hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <div className="flex items-center gap-2 text-[11px] text-slate-400">
                      <span
                        className={`inline-flex h-4 min-w-[18px] items-center justify-center rounded px-1 font-mono text-[10px] font-semibold ${
                          active
                            ? 'bg-cyan-500 text-slate-950'
                            : 'bg-slate-800 text-slate-300'
                        }`}
                      >
                        {idx < 9 ? idx + 1 : '•'}
                      </span>
                      <span>{formatRelativeTime(item.created_at)}</span>
                      <span className="text-slate-600">•</span>
                      <span>
                        {lines.length} {lines.length === 1 ? 'line' : 'lines'}, {item.text.length} chars
                      </span>
                    </div>

                    <div
                      className="flex items-center gap-1"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          void api.writeClipboard(item.text).catch(() => {});
                          navigator.clipboard?.writeText(item.text).catch(() => {});
                          setCopiedId(item.id);
                          window.setTimeout(() => setCopiedId((c) => (c === item.id ? null : c)), 1400);
                        }}
                        className="flex items-center gap-1 rounded border border-slate-700 bg-slate-900 px-2 py-0.5 text-[11px] text-slate-300 hover:border-slate-600 hover:text-white"
                        title="Copy back to clipboard"
                      >
                        {copiedId === item.id ? (
                          <>
                            <Check className="h-3 w-3 text-emerald-400" /> Copied
                          </>
                        ) : (
                          <>
                            <Copy className="h-3 w-3" /> Copy
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSelectAndPaste(item.text)}
                        className="flex items-center gap-1 rounded bg-cyan-600 px-2 py-0.5 text-[11px] font-medium text-white hover:bg-cyan-500"
                        title={hasActiveTerminal ? 'Paste into active terminal' : 'Copy to clipboard'}
                      >
                        <CornerDownLeft className="h-3 w-3" />
                        {hasActiveTerminal ? 'Paste' : 'Use'}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDelete(item.id, item.text)}
                        className="rounded p-1 text-slate-500 hover:bg-rose-500/15 hover:text-rose-300"
                        title="Remove entry"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  <pre className="overflow-x-auto whitespace-pre-wrap break-all font-mono text-xs leading-relaxed text-slate-100">
                    {previewLines}
                    {extraLines > 0 && (
                      <span className="text-slate-400">{`\n… (+${extraLines} more lines)`}</span>
                    )}
                  </pre>
                </div>
              );
            })
          )}
        </div>

        {/* Footer hint */}
        <div className="flex items-center justify-between border-t border-slate-800 bg-slate-950/80 px-4 py-2 text-[11px] text-slate-400 shrink-0">
          <span>
            <kbd className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-200">↑↓</kbd> Navigate
            {' • '}
            <kbd className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-200">Enter</kbd> Paste selected
            {' • '}
            <kbd className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-200">Alt+1..9</kbd> Quick paste
          </span>
          <span>Up to 50 recent items</span>
        </div>
      </div>
    </div>
  );
}
