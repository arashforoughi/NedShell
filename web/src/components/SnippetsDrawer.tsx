import { extractSnippetVars } from "../snippetVars";
import { useEscapeKey, useOutsideClick } from '../hooks/usePanelDismiss';
import { useRef, useMemo, useState } from 'react';
import { Code2, CornerDownLeft, Play, Plus, Search, Trash2, X } from 'lucide-react';
import { api } from '../api';
import type { Snippet } from '../types';

interface SnippetsDrawerProps {
  snippets: Snippet[];
  broadcastMode: boolean;
  openTabCount: number;
  onRunCommand: (command: string, autoEnter: boolean, label: string) => void;
  onChanged: () => void;
  onClose: () => void;
}

export function SnippetsDrawer({
  snippets,
  broadcastMode,
  openTabCount,
  onRunCommand,
  onChanged,
  onClose,
}: SnippetsDrawerProps) {
  const drawerRef = useRef<HTMLElement | null>(null);
  useEscapeKey(onClose, true);
  useOutsideClick(drawerRef, onClose, true);
  const [search, setSearch] = useState('');
  const [showForm, setShowForm] = useState(false);

  const [name, setName] = useState('');
  const [category, setCategory] = useState('System');
  const [command, setCommand] = useState('');
  const [autoEnter, setAutoEnter] = useState(true);
  const [error, setError] = useState('');

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      await api.saveSnippet({
        id: '',
        name: name.trim(),
        category: category.trim() || 'General',
        command: command.trim(),
        auto_enter: autoEnter,
      });
      setName('');
      setCommand('');
      setShowForm(false);
      onChanged();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await api.deleteSnippet(id);
      onChanged();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const filtered = useMemo(() => {
    const q = search.toLowerCase();
    return snippets.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        s.command.toLowerCase().includes(q) ||
        (s.category || '').toLowerCase().includes(q)
    );
  }, [snippets, search]);

  return (
    <aside ref={drawerRef} className="flex w-80 shrink-0 flex-col border-l border-slate-800 bg-slate-900/95">
      <div className="flex items-center justify-between border-b border-slate-800 px-3 py-2.5">
        <div className="flex items-center gap-1.5">
          <Code2 className="h-4 w-4 text-indigo-400" />
          <span className="text-xs font-semibold uppercase tracking-wider text-slate-300">
            Command Snippets
          </span>
        </div>
        <div className="flex items-center gap-1">
          <button
            onClick={() => setShowForm((v) => !v)}
            className="flex items-center gap-1 rounded bg-indigo-600 px-2 py-1 text-[11px] font-medium text-white hover:bg-indigo-500"
            title="New Command Snippet"
          >
            <Plus className="h-3 w-3" /> Add
          </button>
          <button
            onClick={onClose}
            className="rounded p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Target indicator */}
      <div
        className={`border-b px-3 py-1.5 text-[11px] ${
          broadcastMode
            ? 'border-amber-500/30 bg-amber-950/40 text-amber-300'
            : 'border-slate-800 bg-slate-950/60 text-slate-400'
        }`}
      >
        {broadcastMode
          ? `Broadcast ON: sends to all ${openTabCount} open tab(s)`
          : 'Target: active terminal tab'}
      </div>

      {/* Add Snippet Form */}
      {showForm && (
        <form onSubmit={handleSave} className="border-b border-slate-800 bg-slate-950/80 p-3 space-y-2.5">
          <div className="grid grid-cols-2 gap-2">
            <input
              required
              placeholder="Label (e.g., Disk Usage)"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
            />
            <input
              placeholder="Category (e.g., K8s)"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
            />
          </div>
          <textarea
            required
            rows={3}
            placeholder="df -hT | grep -v tmpfs"
            value={command}
            onChange={(e) => setCommand(e.target.value)}
            className="w-full rounded border border-slate-700 bg-slate-900 p-2 font-mono text-xs text-slate-200"
          />
          <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={autoEnter}
              onChange={(e) => setAutoEnter(e.target.checked)}
            />
            <span>Execute immediately (send Enter)</span>
          </label>
          {error && <p className="text-[11px] text-rose-400">{error}</p>}
          <div className="flex justify-end gap-1.5">
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="rounded px-2.5 py-1 text-xs text-slate-400 hover:text-white"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded bg-indigo-600 px-3 py-1 text-xs font-medium text-white hover:bg-indigo-500"
            >
              Save
            </button>
          </div>
        </form>
      )}

      {/* Search Bar */}
      <div className="border-b border-slate-800 p-2.5">
        <div className="relative">
          <Search className="absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-500" />
          <input
            placeholder="Filter snippets..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full rounded-md border border-slate-800 bg-slate-950 pl-8 pr-2.5 py-1 text-xs text-white focus:border-indigo-500 focus:outline-none"
          />
        </div>
      </div>

      {/* Snippets List */}
      <div className="flex-1 overflow-y-auto divide-y divide-slate-800/60">
        {filtered.length === 0 ? (
          <div className="p-4 text-center text-xs text-slate-500">
            No snippets saved yet. Click <strong>+ Add</strong> to store reusable commands.
          </div>
        ) : (
          filtered.map((snip) => (
            <div key={snip.id} className="p-3 hover:bg-slate-800/40 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="text-xs font-medium text-slate-200 truncate">{snip.name}{extractSnippetVars(snip.command).length > 0 && (
                    <span className="ml-1.5 rounded border border-cyan-500/30 bg-cyan-500/15 px-1 py-0 font-mono text-[9px] text-cyan-300">
                      {"{{vars}}"}
                    </span>
                  )}</span>
                  {snip.category && (
                    <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-400 shrink-0">
                      {snip.category}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    onClick={() => onRunCommand(snip.command, snip.auto_enter, snip.name)}
                    className="flex items-center gap-1 rounded bg-emerald-600/20 border border-emerald-500/40 px-2 py-0.5 text-[11px] font-medium text-emerald-300 hover:bg-emerald-600/30"
                    title={snip.auto_enter ? 'Run command' : 'Paste without Enter'}
                  >
                    {snip.auto_enter ? (
                      <>
                        <Play className="h-3 w-3" /> Run
                      </>
                    ) : (
                      <>
                        <CornerDownLeft className="h-3 w-3" /> Paste
                      </>
                    )}
                  </button>
                  <button
                    onClick={() => handleDelete(snip.id)}
                    className="p-1 text-slate-500 hover:text-rose-400"
                    title="Delete snippet"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
              <pre className="rounded bg-slate-950 px-2 py-1.5 font-mono text-[11px] text-cyan-300 overflow-x-auto">
                {snip.command}
              </pre>
            </div>
          ))
        )}
      </div>
    </aside>
  );
}
