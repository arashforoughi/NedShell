import { useEffect, useRef, useState } from 'react';
import { useEscapeKey } from '../hooks/usePanelDismiss';
import { FileCode2, Save, X } from 'lucide-react';
import { api } from '../api';

interface SftpEditorModalProps {
  sessionId: string;
  remotePath: string;
  isNewFile?: boolean;
  onSaved: () => void;
  onClose: () => void;
}

export function SftpEditorModal({
  sessionId,
  remotePath,
  isNewFile = false,
  onSaved,
  onClose,
}: SftpEditorModalProps) {
  useEscapeKey(onClose);
  const [content, setContent] = useState('');
  const [savedContent, setSavedContent] = useState('');
  const [octalMode, setOctalMode] = useState('0644');
  const [loading, setLoading] = useState(!isNewFile);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [statusMsg, setStatusMsg] = useState('');

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const gutterRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (isNewFile) {
      setLoading(false);
      requestAnimationFrame(() => textareaRef.current?.focus());
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError('');

    api
      .sftpRead(sessionId, remotePath)
      .then((res) => {
        if (cancelled) return;
        setContent(res.content);
        setSavedContent(res.content);
        if (res.mode) setOctalMode(res.mode);
      })
      .catch((err) => {
        if (!cancelled) setError((err as Error).message);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [sessionId, remotePath, isNewFile]);

  const handleSave = async () => {
    if (saving || loading) return;
    setSaving(true);
    setError('');
    setStatusMsg('');
    try {
      await api.sftpWrite(sessionId, remotePath, content);
      setSavedContent(content);
      setStatusMsg('Saved');
      setTimeout(() => setStatusMsg(''), 2500);
      onSaved();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      handleSave();
      return;
    }

    // Insert 2 spaces on Tab instead of moving focus out of the editor
    if (e.key === 'Tab') {
      e.preventDefault();
      const el = e.currentTarget;
      const start = el.selectionStart;
      const end = el.selectionEnd;
      const next = content.substring(0, start) + '  ' + content.substring(end);
      setContent(next);
      requestAnimationFrame(() => {
        el.selectionStart = el.selectionEnd = start + 2;
      });
    }
  };

  const syncScroll = () => {
    if (textareaRef.current && gutterRef.current) {
      gutterRef.current.scrollTop = textareaRef.current.scrollTop;
    }
  };

  const dirty = content !== savedContent;
  const lineCount = Math.max(1, content.split('\n').length);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 backdrop-blur-sm p-4" data-modal-backdrop="true" onMouseDown={onClose}>
      <div className="flex h-[82vh] w-full max-w-4xl flex-col rounded-xl border border-slate-800 bg-slate-900 shadow-2xl overflow-hidden" onMouseDown={(e) => e.stopPropagation()}>
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 bg-slate-950/70 px-4 py-3 gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <FileCode2 className="h-4 w-4 text-cyan-400 shrink-0" />
            <span className="font-mono text-xs text-slate-200 truncate">{remotePath}</span>
            <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-400 shrink-0">
              {octalMode}
            </span>
            {dirty && (
              <span className="rounded bg-amber-500/20 border border-amber-500/40 px-1.5 py-0.5 text-[10px] font-medium text-amber-300 shrink-0">
                Unsaved
              </span>
            )}
            {statusMsg && (
              <span className="rounded bg-emerald-500/20 border border-emerald-500/40 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300 shrink-0">
                {statusMsg}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={saving || loading || !!error}
              onClick={handleSave}
              className="flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-40"
              title="Save remote file (Ctrl+S)"
            >
              <Save className="h-3.5 w-3.5" />
              {saving ? 'Saving...' : 'Save (Ctrl+S)'}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Editor Body */}
        {loading ? (
          <div className="flex flex-1 items-center justify-center text-sm text-slate-400">
            Loading file over SFTP...
          </div>
        ) : error && !content && !isNewFile ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
            <p className="text-sm text-rose-400">{error}</p>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-700 bg-slate-800 px-4 py-1.5 text-xs text-slate-200 hover:bg-slate-700"
            >
              Close
            </button>
          </div>
        ) : (
          <div className="flex flex-1 min-h-0 bg-[#090d16]">
            {/* Line Number Gutter */}
            <div
              ref={gutterRef}
              aria-hidden="true"
              className="w-12 shrink-0 overflow-hidden border-r border-slate-800/80 bg-slate-950/70 py-3 pr-2.5 text-right font-mono text-xs leading-5 text-slate-600 select-none"
            >
              {Array.from({ length: lineCount }, (_, idx) => (
                <div key={idx}>{idx + 1}</div>
              ))}
            </div>

            {/* Code Textarea */}
            <textarea
              ref={textareaRef}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              onKeyDown={handleKeyDown}
              onScroll={syncScroll}
              spellCheck={false}
              autoCapitalize="off"
              autoComplete="off"
              autoCorrect="off"
              className="flex-1 resize-none bg-transparent p-3 font-mono text-xs leading-5 text-slate-200 focus:outline-none"
            />
          </div>
        )}

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-slate-800 bg-slate-950/70 px-4 py-1.5 text-[11px] text-slate-500">
          <span>{error ? <span className="text-rose-400">{error}</span> : 'UTF-8 · LF'}</span>
          <span>
            {lineCount} line{lineCount === 1 ? '' : 's'} · {content.length} chars
          </span>
        </div>
      </div>
    </div>
  );
}
