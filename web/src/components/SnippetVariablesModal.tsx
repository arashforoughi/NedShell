import { useEffect, useMemo, useState } from 'react';
import { Play, Radio, Terminal, Variable, X } from 'lucide-react';
import {
  extractSnippetVars,
  interpolateSnippet,
  saveSnippetVars,
} from '../snippetVars';

interface SnippetVariablesModalProps {
  title: string;
  commandTemplate: string;
  autoEnter: boolean;
  broadcastMode: boolean;
  openTabCount: number;
  onExecute: (resolvedCommand: string, sendEnter: boolean) => void;
  onClose: () => void;
}

export function SnippetVariablesModal({
  title,
  commandTemplate,
  autoEnter,
  broadcastMode,
  openTabCount,
  onExecute,
  onClose,
}: SnippetVariablesModalProps) {
  const specs = useMemo(() => extractSnippetVars(commandTemplate), [commandTemplate]);
  const [values, setValues] = useState<Record<string, string>>(() => {
    const initial: Record<string, string> = {};
    for (const s of specs) {
      initial[s.name] = s.defaultValue;
    }
    return initial;
  });

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [onClose]);

  const resolvedPreview = useMemo(
    () => interpolateSnippet(commandTemplate, values),
    [commandTemplate, values]
  );

  const submitWithMode = (sendEnter: boolean) => {
    saveSnippetVars(values);
    onExecute(resolvedPreview, sendEnter);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4"
     data-modal-backdrop="true" onMouseDown={onClose}>
      <form
        onMouseDown={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          submitWithMode(autoEnter);
        }}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg rounded-xl border border-slate-700/90 bg-slate-900 shadow-2xl overflow-hidden"
      >
        <div className="flex items-center justify-between border-b border-slate-800 bg-slate-950/70 px-4 py-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-indigo-500/30 bg-indigo-500/15 text-indigo-400">
              <Variable className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-white truncate">{title}</h3>
              <p className="text-[11px] text-slate-400">
                Fill snippet parameters before sending to terminal
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-4 space-y-3.5 max-h-[70vh] overflow-y-auto">
          {broadcastMode && openTabCount >= 2 && (
            <div className="flex items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
              <Radio className="h-3.5 w-3.5 shrink-0 text-amber-400" />
              <span>
                <strong>Broadcast Mode:</strong> Will execute across all {openTabCount} open tabs.
              </span>
            </div>
          )}

          <div className="space-y-2.5">
            {specs.map((spec, idx) => (
              <div key={spec.name}>
                <label className="flex items-center justify-between text-xs font-medium text-slate-300 mb-1">
                  <span className="font-mono text-cyan-300">{`{{${spec.name}}}`}</span>
                  {spec.defaultValue && (
                    <span className="text-[10px] text-slate-500">
                      default: {spec.defaultValue}
                    </span>
                  )}
                </label>
                <input
                  autoFocus={idx === 0}
                  value={values[spec.name] ?? ''}
                  onChange={(e) =>
                    setValues((prev) => ({ ...prev, [spec.name]: e.target.value }))
                  }
                  placeholder={`Enter value for ${spec.name}...`}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 font-mono text-xs text-white focus:border-indigo-500 focus:outline-none"
                />
              </div>
            ))}
          </div>

          <div>
            <div className="text-[11px] font-medium text-slate-400 mb-1">Command Preview</div>
            <pre className="rounded-lg border border-slate-800 bg-[#090d16] p-2.5 font-mono text-xs text-emerald-300 whitespace-pre-wrap break-all max-h-32 overflow-y-auto">
              {resolvedPreview}
            </pre>
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-slate-800 bg-slate-950/60 px-4 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs text-slate-300 hover:text-white"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => submitWithMode(false)}
            className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
            title="Paste command without pressing Enter"
          >
            <Terminal className="h-3.5 w-3.5 text-cyan-400" /> Insert
          </button>
          <button
            type="submit"
            className="flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-indigo-500"
          >
            <Play className="h-3.5 w-3.5" />
            {autoEnter ? 'Run Command' : 'Send'}
          </button>
        </div>
      </form>
    </div>
  );
}
