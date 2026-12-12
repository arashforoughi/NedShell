import { useCallback, useEffect, useRef, useState } from 'react';
import {
  CheckSquare,
  ChevronDown,
  Columns,
  Layers,
  List,
  Play,
  Plus,
  RefreshCw,
  Rows,
  Square,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../api';
import type { TmuxSession } from '../types';

interface TmuxControlBarProps {
  sessionId: string;
  onSendRaw: (data: string) => void;
  onFocusTerminal: () => void;
  onClose: () => void;
}

const CTRL_B = '\x02';

function quotePosix(name: string): string {
  return `'${name.replace(/'/g, `'\\''`)}'`;
}

function formatAge(createdUnix: number): string {
  if (!createdUnix) return '';
  const diffSec = Math.max(0, Math.floor(Date.now() / 1000) - createdUnix);
  if (diffSec < 60) return `${diffSec}s`;
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h`;
  return `${Math.floor(diffSec / 86400)}d`;
}

export function TmuxControlBar({
  sessionId,
  onSendRaw,
  onFocusTerminal,
  onClose,
}: TmuxControlBarProps) {
  const [sessions, setSessions] = useState<TmuxSession[]>([]);
  const [tmuxInstalled, setTmuxInstalled] = useState(true);
  const [loading, setLoading] = useState(false);
  const [fetchError, setFetchError] = useState('');

  const [activePanel, setActivePanel] = useState<'none' | 'checklist' | 'new'>('none');
  const [selectedNames, setSelectedNames] = useState<Record<string, boolean>>({});
  const [newSessionName, setNewSessionName] = useState('');
  const [killing, setKilling] = useState(false);

  const barRef = useRef<HTMLDivElement | null>(null);

  const trigger = (seq: string) => {
    onSendRaw(seq);
    onFocusTerminal();
  };

  const refreshSessions = useCallback(async () => {
    setLoading(true);
    setFetchError('');
    try {
      const res = await api.getTmuxSessions(sessionId);
      setTmuxInstalled(res.installed);
      const list = res.sessions || [];
      setSessions(list);
      setSelectedNames((prev) => {
        const next: Record<string, boolean> = {};
        for (const s of list) {
          if (prev[s.name]) next[s.name] = true;
        }
        return next;
      });
      if (res.error && res.installed) {
        setFetchError(res.error);
      }
    } catch (err) {
      setFetchError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [sessionId]);

  useEffect(() => {
    void refreshSessions();
  }, [refreshSessions]);

  useEffect(() => {
    if (activePanel === 'none') return;
    const onPointerDown = (e: MouseEvent) => {
      if (barRef.current && !barRef.current.contains(e.target as Node)) {
        setActivePanel('none');
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setActivePanel('none');
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [activePanel]);

  const attachOrSwitchSession = (targetName?: string) => {
    const clean = (targetName || '').trim();
    if (clean) {
      const q = quotePosix(clean);
      trigger(`[ -n "$TMUX" ] && tmux switch-client -t ${q} || tmux attach-session -t ${q}\r`);
    } else {
      trigger(`[ -n "$TMUX" ] && tmux choose-tree -s || tmux attach-session\r`);
    }
    setActivePanel('none');
  };

  const createNewSession = (detached: boolean) => {
    const clean = newSessionName.trim().replace(/[:.\s]+/g, '-');
    if (detached) {
      const flag = clean ? `-s ${quotePosix(clean)} ` : '';
      trigger(`tmux new-session -d ${flag}&& tmux ls\r`);
    } else if (clean) {
      const q = quotePosix(clean);
      trigger(
        `[ -n "$TMUX" ] && (tmux new-session -d -s ${q} && tmux switch-client -t ${q}) || tmux new-session -s ${q}\r`
      );
    } else {
      trigger(
        `[ -n "$TMUX" ] && (S=$(tmux new-session -d -P -F '#{session_name}') && tmux switch-client -t "$S") || tmux new-session\r`
      );
    }
    setNewSessionName('');
    setActivePanel('none');
    setTimeout(() => void refreshSessions(), 900);
  };

  const toggleChecked = (name: string) => {
    setSelectedNames((prev) => ({ ...prev, [name]: !prev[name] }));
  };

  const checkedList = sessions.filter((s) => selectedNames[s.name]).map((s) => s.name);

  const handleKillSelected = async (namesToKill: string[], killServer = false) => {
    if (!killServer && namesToKill.length === 0) return;
    if (
      killServer &&
      !window.confirm('Kill all running tmux sessions on this host?')
    ) {
      return;
    }
    setKilling(true);
    setFetchError('');
    try {
      await api.killTmuxSessions(sessionId, namesToKill, killServer);
      setSelectedNames({});
      await refreshSessions();
    } catch (err) {
      setFetchError((err as Error).message);
    } finally {
      setKilling(false);
    }
  };

  const handleQuickAttachClick = () => {
    if (sessions.length <= 1) {
      attachOrSwitchSession(sessions[0]?.name);
      return;
    }
    const detached = sessions.find((s) => !s.attached);
    if (detached) {
      attachOrSwitchSession(detached.name);
      return;
    }
    setActivePanel('checklist');
    void refreshSessions();
  };

  return (
    <div
      ref={barRef}
      onClick={(e) => e.stopPropagation()}
      className="relative flex flex-wrap items-center justify-between gap-1.5 border-b border-slate-800 bg-slate-950/95 px-2.5 py-1.5 text-[11px] select-none shrink-0"
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="inline-flex items-center gap-1 rounded border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-300">
          <Terminal className="h-3 w-3" /> tmux
        </span>

        <button
          type="button"
          onClick={() => setActivePanel((p) => (p === 'new' ? 'none' : 'new'))}
          title="Create a new tmux session"
          className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 font-medium transition-colors ${
            activePanel === 'new'
              ? 'border-emerald-500 bg-emerald-500/20 text-emerald-200'
              : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20'
          }`}
        >
          <Plus className="h-3 w-3" /> New
        </button>

        <button
          type="button"
          onClick={handleQuickAttachClick}
          title="Attach or switch to an existing tmux session"
          className="inline-flex items-center gap-1 rounded border border-cyan-500/40 bg-cyan-500/10 px-2 py-0.5 font-medium text-cyan-300 hover:bg-cyan-500/20"
        >
          <Play className="h-3 w-3" /> Attach
        </button>

        <button
          type="button"
          onClick={() => {
            trigger('tmux ls\r');
            void refreshSessions();
          }}
          title="Run 'tmux ls' inside bash"
          className="inline-flex items-center gap-1 rounded border border-slate-700/90 bg-slate-900 px-2 py-0.5 text-slate-200 hover:border-indigo-500/50 hover:text-white"
        >
          <List className="h-3 w-3 text-indigo-400" /> List (ls)
        </button>

        <button
          type="button"
          onClick={() => {
            const opening = activePanel !== 'checklist';
            setActivePanel(opening ? 'checklist' : 'none');
            if (opening) void refreshSessions();
          }}
          title="Open checklist of tmux sessions to attach or kill"
          className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 font-medium transition-colors ${
            activePanel === 'checklist'
              ? 'border-indigo-500 bg-indigo-600/25 text-white'
              : 'border-slate-700/90 bg-slate-900 text-slate-200 hover:border-indigo-500/50 hover:text-white'
          }`}
        >
          <CheckSquare className="h-3 w-3 text-cyan-400" />
          <span>Sessions</span>
          <span className="rounded bg-slate-800 px-1 py-0 font-mono text-[10px] text-cyan-300">
            {sessions.length}
          </span>
          <ChevronDown className="h-3 w-3 text-slate-400" />
        </button>

        <button
          type="button"
          onClick={() => trigger(`${CTRL_B}d`)}
          title="Detach from current tmux session (Ctrl+B d)"
          className="rounded border border-slate-800 bg-slate-900/80 px-2 py-0.5 text-slate-300 hover:bg-slate-800 hover:text-amber-300"
        >
          Detach
        </button>

        <button
          type="button"
          onClick={() => {
            trigger('tmux kill-session\r');
            setTimeout(() => void refreshSessions(), 900);
          }}
          title="Kill current tmux session"
          className="inline-flex items-center gap-1 rounded border border-rose-500/35 bg-rose-500/10 px-2 py-0.5 text-rose-300 hover:bg-rose-500/20"
        >
          <Trash2 className="h-3 w-3" /> Kill
        </button>

        <span className="mx-0.5 h-3.5 w-px bg-slate-800" />

        <button
          type="button"
          onClick={() => trigger(`${CTRL_B}%`)}
          title="Split pane vertically (Ctrl+B %)"
          className="inline-flex items-center gap-1 rounded border border-slate-800 bg-slate-900/80 px-2 py-0.5 text-slate-300 hover:bg-slate-800 hover:text-white"
        >
          <Columns className="h-3 w-3 text-indigo-400" /> Split |
        </button>

        <button
          type="button"
          onClick={() => trigger(`${CTRL_B}"`)}
          title="Split pane horizontally (Ctrl+B &quot;)"
          className="inline-flex items-center gap-1 rounded border border-slate-800 bg-slate-900/80 px-2 py-0.5 text-slate-300 hover:bg-slate-800 hover:text-white"
        >
          <Rows className="h-3 w-3 text-indigo-400" /> Split —
        </button>
      </div>

      <button
        type="button"
        onClick={onClose}
        className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
        title="Hide tmux Bar"
      >
        <X className="h-3.5 w-3.5" />
      </button>

      {/* New Session Popover */}
      {activePanel === 'new' && (
        <div className="absolute left-2 top-full z-40 mt-1 w-72 rounded-xl border border-slate-700/90 bg-slate-900/98 p-3 shadow-2xl shadow-black/80 backdrop-blur-md">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-semibold text-white">New tmux Session</span>
            <button
              type="button"
              onClick={() => setActivePanel('none')}
              className="text-slate-400 hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              createNewSession(false);
            }}
            className="space-y-2.5"
          >
            <input
              autoFocus
              value={newSessionName}
              onChange={(e) => setNewSessionName(e.target.value)}
              placeholder="Session name (optional)..."
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-white focus:border-emerald-500 focus:outline-none"
            />
            <div className="flex items-center justify-end gap-1.5">
              <button
                type="button"
                onClick={() => createNewSession(true)}
                className="rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs text-slate-200 hover:bg-slate-700"
              >
                Detached (-d)
              </button>
              <button
                type="submit"
                className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1 text-xs font-medium text-white hover:bg-emerald-500"
              >
                <Plus className="h-3.5 w-3.5" /> Create
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Sessions Checklist Popover */}
      {activePanel === 'checklist' && (
        <div className="absolute left-2 top-full z-40 mt-1 w-88 max-w-[calc(100vw-2rem)] rounded-xl border border-slate-700/90 bg-slate-900/98 shadow-2xl shadow-black/80 backdrop-blur-md overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-800 bg-slate-950/80 px-3 py-2">
            <div className="flex items-center gap-1.5">
              <Layers className="h-3.5 w-3.5 text-cyan-400" />
              <span className="text-xs font-semibold text-white">tmux Sessions</span>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => void refreshSessions()}
                title="Refresh list"
                className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin text-cyan-400' : ''}`} />
              </button>
              <button
                type="button"
                onClick={() => setActivePanel('none')}
                className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {fetchError && (
            <div className="border-b border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-[11px] text-rose-300">
              {fetchError}
            </div>
          )}

          <div className="max-h-56 overflow-y-auto divide-y divide-slate-800/70">
            {!tmuxInstalled ? (
              <div className="p-4 text-center text-xs text-amber-300">
                <code>tmux</code> is not installed on this host.
              </div>
            ) : sessions.length === 0 ? (
              <div className="p-4 text-center text-xs text-slate-400">
                {loading ? 'Loading sessions...' : 'No active tmux sessions.'}
              </div>
            ) : (
              sessions.map((s) => {
                const checked = !!selectedNames[s.name];
                return (
                  <div
                    key={s.name}
                    className={`flex items-center justify-between gap-2 px-3 py-2 transition-colors ${
                      checked ? 'bg-rose-500/10' : 'hover:bg-slate-800/60'
                    }`}
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-2">
                      <button
                        type="button"
                        onClick={() => toggleChecked(s.name)}
                        className="shrink-0 text-slate-300 hover:text-white"
                      >
                        {checked ? (
                          <CheckSquare className="h-4 w-4 text-rose-400" />
                        ) : (
                          <Square className="h-4 w-4 text-slate-500" />
                        )}
                      </button>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono text-xs font-semibold text-white truncate">
                            {s.name}
                          </span>
                          <span
                            className={`shrink-0 rounded px-1.5 py-0 font-mono text-[9px] font-semibold ${
                              s.attached
                                ? 'border border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                                : 'border border-slate-700 bg-slate-800 text-slate-400'
                            }`}
                          >
                            {s.attached ? 'attached' : 'detached'}
                          </span>
                        </div>
                        <div className="font-mono text-[10px] text-slate-400">
                          {s.windows}w{s.created_unix ? ` • ${formatAge(s.created_unix)}` : ''}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => attachOrSwitchSession(s.name)}
                        className="rounded-md border border-cyan-500/40 bg-cyan-500/15 px-2 py-0.5 text-[11px] font-medium text-cyan-200 hover:bg-cyan-500/25"
                      >
                        Attach
                      </button>
                      <button
                        type="button"
                        disabled={killing}
                        onClick={() => void handleKillSelected([s.name])}
                        className="rounded-md p-1 text-slate-400 hover:bg-rose-500/20 hover:text-rose-300 disabled:opacity-40"
                        title={`Kill '${s.name}'`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {sessions.length > 0 && (
            <div className="flex items-center justify-between gap-2 border-t border-slate-800 bg-slate-950/80 px-3 py-2">
              <button
                type="button"
                disabled={killing}
                onClick={() => void handleKillSelected([], true)}
                className="rounded border border-rose-500/30 bg-rose-500/10 px-2 py-1 text-[10px] text-rose-300 hover:bg-rose-500/20 disabled:opacity-40"
              >
                Kill All
              </button>

              <button
                type="button"
                disabled={checkedList.length === 0 || killing}
                onClick={() => void handleKillSelected(checkedList)}
                className="inline-flex items-center gap-1 rounded-md bg-rose-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-rose-500 disabled:opacity-40"
              >
                <Trash2 className="h-3 w-3" />
                Kill Checked ({checkedList.length})
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
