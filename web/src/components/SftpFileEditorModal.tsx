import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Check, FileCode2, Save, X } from 'lucide-react';
import { api } from '../api';

interface SftpFileEditorModalProps {
  sessionId: string;
  filePath: string;
  initialContent: string;
  mode: string;
  onSaved: () => void;
  onClose: () => void;
}

function detectLanguageBadge(filePath: string): string {
  const base = filePath.split('/').pop()?.toLowerCase() || '';
  if (base === 'dockerfile' || base.startsWith('dockerfile.')) return 'DOCKERFILE';
  if (base.startsWith('.env')) return 'DOTENV';
  const ext = base.includes('.') ? base.split('.').pop() || '' : '';
  const map: Record<string, string> = {
    yml: 'YAML',
    yaml: 'YAML',
    json: 'JSON',
    toml: 'TOML',
    ini: 'INI',
    conf: 'CONF',
    cfg: 'CONFIG',
    service: 'SYSTEMD',
    timer: 'SYSTEMD',
    socket: 'SYSTEMD',
    sh: 'SHELL',
    bash: 'BASH',
    zsh: 'ZSH',
    py: 'PYTHON',
    go: 'GO',
    ts: 'TYPESCRIPT',
    tsx: 'TSX',
    js: 'JAVASCRIPT',
    md: 'MARKDOWN',
    sql: 'SQL',
    xml: 'XML',
    html: 'HTML',
    css: 'CSS',
  };
  return map[ext] || 'TEXT';
}

export function SftpFileEditorModal({
  sessionId,
  filePath,
  initialContent,
  mode,
  onSaved,
  onClose,
}: SftpFileEditorModalProps) {
  const [content, setContent] = useState(initialContent);
  const [savedContent, setSavedContent] = useState(initialContent);
  const [saving, setSaving] = useState(false);
  const [savedFlash, setSavedFlash] = useState(false);
  const [error, setError] = useState('');
  const [cursorPos, setCursorPos] = useState({ line: 1, col: 1 });

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const gutterRef = useRef<HTMLDivElement | null>(null);

  const isDirty = content !== savedContent;
  const lineCount = useMemo(() => Math.max(1, content.split('\n').length), [content]);
  const langBadge = useMemo(() => detectLanguageBadge(filePath), [filePath]);

  const handleSave = useCallback(async () => {
    if (saving) return;
    setSaving(true);
    setError('');
    try {
      await api.sftpWrite(sessionId, filePath, content);
      setSavedContent(content);
      setSavedFlash(true);
      setTimeout(() => setSavedFlash(false), 2000);
      onSaved();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }, [saving, sessionId, filePath, content, onSaved]);

  const attemptClose = useCallback(() => {
    if (isDirty && !window.confirm('Discard unsaved changes to this remote file?')) {
      return;
    }
    onClose();
  }, [isDirty, onClose]);

  useEffect(() => {
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        attemptClose();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        e.stopPropagation();
        void handleSave();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        attemptClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [handleSave, attemptClose]);

  const updateCursor = () => {
    const el = textareaRef.current;
    if (!el) return;
    const pos = el.selectionStart || 0;
    const before = content.slice(0, pos);
    const lines = before.split('\n');
    setCursorPos({
      line: lines.length,
      col: (lines[lines.length - 1]?.length || 0) + 1,
    });
  };

  const handleEditorKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Tab') {
      e.preventDefault();
      const el = e.currentTarget;
      const start = el.selectionStart;
      const end = el.selectionEnd;
      const next = content.slice(0, start) + '  ' + content.slice(end);
      setContent(next);
      requestAnimationFrame(() => {
        el.selectionStart = el.selectionEnd = start + 2;
        updateCursor();
      });
    }
  };

  return (
    <div
      data-modal-backdrop="true"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 backdrop-blur-sm p-4"
      onMouseDown={attemptClose}
    >
      <div
        className="flex h-[84vh] w-full max-w-4xl flex-col rounded-xl border border-slate-700/90 bg-slate-900 shadow-2xl overflow-hidden"
        onMouseDown={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-slate-950/80 px-4 py-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-indigo-500/30 bg-indigo-500/10 text-indigo-400">
              <FileCode2 className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="font-mono text-xs font-semibold text-white truncate">
                  {filePath}
                </span>
                {isDirty && (
                  <span
                    className="h-2 w-2 shrink-0 rounded-full bg-amber-400"
                    title="Unsaved changes"
                  />
                )}
                <span className="shrink-0 rounded border border-cyan-500/30 bg-cyan-500/10 px-1.5 py-0.2 font-mono text-[10px] text-cyan-300">
                  {langBadge}
                </span>
                <span className="shrink-0 rounded bg-slate-800 px-1.5 py-0.2 font-mono text-[10px] text-slate-400">
                  {mode}
                </span>
              </div>
              <p className="text-[11px] text-slate-400">
                Ln {cursorPos.line}, Col {cursorPos.col} • {lineCount} lines •{' '}
                {new TextEncoder().encode(content).length} bytes
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={saving || !isDirty}
              onClick={() => void handleSave()}
              className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                savedFlash
                  ? 'bg-emerald-600 text-white'
                  : isDirty
                  ? 'bg-indigo-600 text-white hover:bg-indigo-500'
                  : 'border border-slate-700 bg-slate-800/60 text-slate-400 cursor-not-allowed'
              }`}
              title="Save File to Remote Server (Ctrl+S)"
            >
              {savedFlash ? (
                <>
                  <Check className="h-3.5 w-3.5" /> Saved
                </>
              ) : (
                <>
                  <Save className="h-3.5 w-3.5" /> {saving ? 'Saving...' : 'Save'}
                </>
              )}
            </button>

            <button
              type="button"
              onClick={attemptClose}
              className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
              title="Close Editor (Esc)"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {error && (
          <div className="border-b border-rose-500/40 bg-rose-500/10 px-4 py-2 text-xs text-rose-300">
            {error}
          </div>
        )}

        {/* Line-Numbered Editor Canvas */}
        <div className="relative flex flex-1 min-h-0 bg-[#090d16] font-mono text-xs">
          <div
            ref={gutterRef}
            aria-hidden="true"
            className="w-12 shrink-0 select-none overflow-hidden border-r border-slate-800/80 bg-slate-950/60 py-3 pr-2.5 text-right text-slate-600 leading-5"
          >
            {Array.from({ length: lineCount }, (_, i) => (
              <div key={i + 1}>{i + 1}</div>
            ))}
          </div>

          <textarea
            ref={textareaRef}
            autoFocus
            spellCheck={false}
            value={content}
            onChange={(e) => {
              setContent(e.target.value);
              requestAnimationFrame(updateCursor);
            }}
            onClick={updateCursor}
            onKeyUp={updateCursor}
            onKeyDown={handleEditorKeyDown}
            onScroll={(e) => {
              if (gutterRef.current) {
                gutterRef.current.scrollTop = e.currentTarget.scrollTop;
              }
            }}
            className="flex-1 resize-none bg-transparent p-3 text-slate-100 leading-5 focus:outline-none whitespace-pre overflow-auto"
          />
        </div>
      </div>
    </div>
  );
}
