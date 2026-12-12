import { Check, Palette, RotateCcw, X } from 'lucide-react';
import { useEscapeKey } from '../hooks/usePanelDismiss';
import {
  DEFAULT_TERMINAL_SETTINGS,
  FONT_OPTIONS,
  TERMINAL_THEMES,
  type CursorStyleOption,
  type TerminalSettings,
  type TerminalThemeId,
} from '../terminalConfig';

interface TerminalAppearancePopoverProps {
  settings: TerminalSettings;
  onChange: (next: TerminalSettings) => void;
  onClose: () => void;
}

export function TerminalAppearancePopover({
  settings,
  onChange,
  onClose,
}: TerminalAppearancePopoverProps) {
  useEscapeKey(onClose);
  const update = (patch: Partial<TerminalSettings>) => {
    onChange({ ...settings, ...patch });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 backdrop-blur-sm p-4" data-modal-backdrop="true" onMouseDown={onClose}>
      <div className="w-full max-w-md rounded-xl border border-slate-800 bg-slate-900 shadow-2xl overflow-hidden" onMouseDown={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Palette className="h-4 w-4 text-cyan-400" />
            <h2 className="text-sm font-semibold text-white">Terminal Appearance</h2>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => onChange({ ...DEFAULT_TERMINAL_SETTINGS })}
              className="flex items-center gap-1 rounded px-2 py-1 text-xs text-slate-400 hover:bg-slate-800 hover:text-white"
              title="Reset to defaults"
            >
              <RotateCcw className="h-3.5 w-3.5" /> Reset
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

        <div className="p-5 space-y-5">
          {/* Color Theme */}
          <div>
            <label className="block text-xs font-medium text-slate-400 mb-2">Color Theme</label>
            <div className="grid grid-cols-1 gap-2">
              {(Object.keys(TERMINAL_THEMES) as TerminalThemeId[]).map((id) => {
                const preset = TERMINAL_THEMES[id];
                const selected = settings.theme === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => update({ theme: id })}
                    className={`flex items-center justify-between rounded-lg border px-3 py-2 text-left text-xs transition-colors ${
                      selected
                        ? 'border-indigo-500 bg-indigo-500/15 text-white'
                        : 'border-slate-800 bg-slate-950/70 text-slate-300 hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-center gap-2.5">
                      <span
                        className="flex items-center gap-1 rounded border border-slate-700/80 px-1.5 py-1"
                        style={{ backgroundColor: preset.swatches[0] }}
                      >
                        <span
                          className="h-2.5 w-2.5 rounded-full"
                          style={{ backgroundColor: preset.swatches[1] }}
                        />
                        <span
                          className="h-2.5 w-2.5 rounded-full"
                          style={{ backgroundColor: preset.swatches[2] }}
                        />
                      </span>
                      <span className="font-medium">{preset.name}</span>
                    </div>
                    {selected && <Check className="h-4 w-4 text-indigo-400" />}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Font Family & Font Size */}
          <div className="grid grid-cols-12 gap-3">
            <div className="col-span-8">
              <label className="block text-xs font-medium text-slate-400 mb-1.5">Font Family</label>
              <select
                value={settings.fontFamily}
                onChange={(e) => update({ fontFamily: e.target.value })}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-indigo-500 focus:outline-none"
              >
                {FONT_OPTIONS.map((f) => (
                  <option key={f.label} value={f.value}>
                    {f.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="col-span-4">
              <label className="block text-xs font-medium text-slate-400 mb-1.5">Font Size</label>
              <div className="flex items-center justify-between rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5">
                <button
                  type="button"
                  disabled={settings.fontSize <= 12}
                  onClick={() => update({ fontSize: Math.max(12, settings.fontSize - 1) })}
                  className="px-1.5 text-sm font-bold text-slate-300 hover:text-white disabled:opacity-30"
                >
                  −
                </button>
                <span className="font-mono text-xs text-white">{settings.fontSize}px</span>
                <button
                  type="button"
                  disabled={settings.fontSize >= 18}
                  onClick={() => update({ fontSize: Math.min(18, settings.fontSize + 1) })}
                  className="px-1.5 text-sm font-bold text-slate-300 hover:text-white disabled:opacity-30"
                >
                  +
                </button>
              </div>
            </div>
          </div>

          {/* Cursor Style & Blink */}
          <div className="space-y-2.5">
            <label className="block text-xs font-medium text-slate-400">Cursor Style</label>
            <div className="grid grid-cols-3 gap-2">
              {(['block', 'underline', 'bar'] as CursorStyleOption[]).map((style) => (
                <button
                  key={style}
                  type="button"
                  onClick={() => update({ cursorStyle: style })}
                  className={`rounded-lg border py-1.5 text-xs font-medium capitalize ${
                    settings.cursorStyle === style
                      ? 'border-cyan-500 bg-cyan-500/20 text-cyan-300'
                      : 'border-slate-800 bg-slate-950 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {style}
                </button>
              ))}
            </div>

            <label className="flex items-center gap-2 pt-1 text-xs text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={settings.cursorBlink}
                onChange={(e) => update({ cursorBlink: e.target.checked })}
              />
              <span>Blinking cursor</span>
            </label>
          </div>
        </div>
      </div>
    </div>
  );
}
