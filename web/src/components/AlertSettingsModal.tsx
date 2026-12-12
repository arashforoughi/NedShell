import { useEffect, useState } from 'react';
import { Bell, Plus, RotateCcw, Terminal, X } from 'lucide-react';
import { DEFAULT_ALERT_SETTINGS, type AlertSettings } from '../alertConfig';

interface AlertSettingsModalProps {
  settings: AlertSettings;
  onChange: (next: AlertSettings) => void;
  onClose: () => void;
}

export function AlertSettingsModal({
  settings,
  onChange,
  onClose,
}: AlertSettingsModalProps) {
  const [newPattern, setNewPattern] = useState('');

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

  const addPattern = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newPattern.trim();
    if (!trimmed) return;
    if (!settings.patterns.some((p) => p.toLowerCase() === trimmed.toLowerCase())) {
      onChange({
        ...settings,
        patterns: [...settings.patterns, trimmed],
      });
    }
    setNewPattern('');
  };

  const removePattern = (target: string) => {
    onChange({
      ...settings,
      patterns: settings.patterns.filter((p) => p !== target),
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4"
     data-modal-backdrop="true" onMouseDown={onClose}>
      <div
        onMouseDown={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-xl border border-slate-700/90 bg-slate-900 shadow-2xl overflow-hidden"
      >
        <div className="flex items-center justify-between border-b border-slate-800 bg-slate-950/70 px-4 py-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-amber-500/30 bg-amber-500/15 text-amber-400">
              <Bell className="h-4 w-4" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-white">Background Output Alerts</h3>
              <p className="text-[11px] text-slate-400">
                Notify when unfocused tabs emit a bell or error pattern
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

        <div className="p-4 space-y-4 text-xs">
          <label className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-950/70 px-3 py-2.5 cursor-pointer">
            <div>
              <div className="font-medium text-white">Enable Background Tab Alerts</div>
              <div className="text-[11px] text-slate-400">
                Highlight background tabs and show jump-to-tab notifications
              </div>
            </div>
            <input
              type="checkbox"
              checked={settings.enabled}
              onChange={(e) => onChange({ ...settings, enabled: e.target.checked })}
              className="h-4 w-4 rounded border-slate-700 bg-slate-900 text-indigo-600"
            />
          </label>

          <div className={`space-y-3 ${!settings.enabled ? 'opacity-50 pointer-events-none' : ''}`}>
            <label className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-950/50 px-3 py-2 cursor-pointer">
              <div className="flex items-center gap-2">
                <Terminal className="h-4 w-4 text-cyan-400" />
                <div>
                  <div className="font-medium text-slate-200">Terminal Bell (\a)</div>
                  <div className="text-[10px] text-slate-400">
                    Trigger when a background command emits ASCII BEL (0x07)
                  </div>
                </div>
              </div>
              <input
                type="checkbox"
                checked={settings.bellEnabled}
                onChange={(e) => onChange({ ...settings, bellEnabled: e.target.checked })}
                className="h-4 w-4 rounded border-slate-700 bg-slate-900 text-indigo-600"
              />
            </label>

            <div className="rounded-lg border border-slate-800 bg-slate-950/50 p-3 space-y-2.5">
              <label className="flex items-center justify-between cursor-pointer">
                <div>
                  <div className="font-medium text-slate-200">Keyword Pattern Watcher</div>
                  <div className="text-[10px] text-slate-400">
                    Match case-sensitive substrings in background terminal output
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={settings.patternEnabled}
                  onChange={(e) =>
                    onChange({ ...settings, patternEnabled: e.target.checked })
                  }
                  className="h-4 w-4 rounded border-slate-700 bg-slate-900 text-indigo-600"
                />
              </label>

              <form onSubmit={addPattern} className="flex gap-1.5">
                <input
                  value={newPattern}
                  onChange={(e) => setNewPattern(e.target.value)}
                  placeholder="Add keyword (e.g. OOMKilled, Exception)..."
                  className="flex-1 rounded-md border border-slate-700 bg-slate-950 px-2.5 py-1 font-mono text-xs text-white focus:border-indigo-500 focus:outline-none"
                />
                <button
                  type="submit"
                  className="flex items-center gap-1 rounded-md bg-indigo-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-indigo-500"
                >
                  <Plus className="h-3.5 w-3.5" /> Add
                </button>
              </form>

              <div className="flex flex-wrap gap-1.5 pt-1">
                {settings.patterns.map((pat) => (
                  <span
                    key={pat}
                    className="inline-flex items-center gap-1 rounded-md border border-rose-500/30 bg-rose-500/15 px-2 py-0.5 font-mono text-[11px] text-rose-200"
                  >
                    {pat}
                    <button
                      type="button"
                      onClick={() => removePattern(pat)}
                      className="text-rose-300/70 hover:text-white"
                      title="Remove pattern"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                ))}
              </div>
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between border-t border-slate-800 bg-slate-950/60 px-4 py-3">
          <button
            type="button"
            onClick={() => onChange(DEFAULT_ALERT_SETTINGS)}
            className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs text-slate-300 hover:text-white"
          >
            <RotateCcw className="h-3.5 w-3.5" /> Reset Defaults
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg bg-indigo-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-indigo-500"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
