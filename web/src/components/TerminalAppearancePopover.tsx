import { useEffect, useRef, useState } from 'react';
import { Check, LayoutTemplate, Link2, Palette, RotateCcw, Terminal, X, ZoomIn, ZoomOut } from 'lucide-react';
import { useEscapeKey } from '../hooks/usePanelDismiss';
import {
  APP_THEMES,
  DEFAULT_TERMINAL_SETTINGS,
  FONT_OPTIONS,
  TERMINAL_THEMES,
  applyAppThemeToDocument,
  resolveTerminalFontFamily,
  type AppThemeId,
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
  const committedRef = useRef<TerminalSettings>(settings);
  const [draft, setDraft] = useState<TerminalSettings>(settings);

  useEffect(() => {
    applyAppThemeToDocument(draft.appTheme, draft.appZoom);
  }, [draft.appTheme, draft.appZoom]);

  const handleCancel = () => {
    applyAppThemeToDocument(committedRef.current.appTheme, committedRef.current.appZoom);
    onChange(committedRef.current);
    onClose();
  };

  const handleApply = () => {
    committedRef.current = draft;
    onChange(draft);
  };

  const handleSave = () => {
    committedRef.current = draft;
    onChange(draft);
    onClose();
  };

  useEscapeKey(handleCancel);

  const update = (patch: Partial<TerminalSettings>) => {
    setDraft((prev) => ({ ...prev, ...patch }));
  };

  const selectAppTheme = (appThemeId: AppThemeId) => {
    const preset = APP_THEMES[appThemeId];
    setDraft((prev) => ({
      ...prev,
      appTheme: appThemeId,
      theme: prev.syncTerminalWithAppTheme ? preset.pairedTerminalTheme : prev.theme,
    }));
  };

  const isPresetFont = FONT_OPTIONS.some((f) => f.value === draft.fontFamily);
  const resolvedFont = resolveTerminalFontFamily(draft.fontFamily);
  const activeTerminalTheme =
    TERMINAL_THEMES[draft.theme]?.theme ?? TERMINAL_THEMES['deep-slate'].theme;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 backdrop-blur-sm p-4"
      data-modal-backdrop="true"
      onMouseDown={handleCancel}
    >
      <div
        className="w-full max-w-lg rounded-xl border border-slate-800 bg-slate-900 shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3.5 shrink-0">
          <div className="flex items-center gap-2">
            <Palette className="h-4 w-4 text-indigo-400" />
            <h2 className="text-sm font-semibold text-white">Workspace &amp; Terminal Theme</h2>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setDraft({ ...DEFAULT_TERMINAL_SETTINGS })}
              className="flex items-center gap-1 rounded px-2 py-1 text-xs text-slate-400 hover:bg-slate-800 hover:text-white"
              title="Reset to defaults"
            >
              <RotateCcw className="h-3.5 w-3.5" /> Reset
            </button>
            <button
              type="button"
              onClick={handleCancel}
              className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="p-5 space-y-5 overflow-y-auto">
          {/* Application Scale / Zoom */}
          <div className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/75 px-3.5 py-2.5">
            <div>
              <div className="text-xs font-semibold text-slate-200">Application UI Zoom</div>
              <div className="text-[11px] text-slate-400">
                Scales the entire NedShell window (Ctrl+Shift++ / Ctrl+Shift+-)
              </div>
            </div>
            <div className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1">
              <button
                type="button"
                disabled={draft.appZoom <= 75}
                onClick={() => update({ appZoom: Math.max(75, draft.appZoom - 5) })}
                className="rounded p-1 text-slate-300 hover:bg-slate-800 hover:text-white disabled:opacity-30"
                title="Zoom Out Application"
              >
                <ZoomOut className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => update({ appZoom: 100 })}
                className="min-w-[46px] text-center font-mono text-xs font-semibold text-white hover:text-cyan-300"
                title="Click to reset to 100%"
              >
                {draft.appZoom}%
              </button>
              <button
                type="button"
                disabled={draft.appZoom >= 150}
                onClick={() => update({ appZoom: Math.min(150, draft.appZoom + 5) })}
                className="rounded p-1 text-slate-300 hover:bg-slate-800 hover:text-white disabled:opacity-30"
                title="Zoom In Application"
              >
                <ZoomIn className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* App-Wide Workspace Theme */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <label className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-300">
                <LayoutTemplate className="h-3.5 w-3.5 text-indigo-400" />
                <span>Application Theme</span>
              </label>
              <label className="flex items-center gap-1.5 text-[11px] text-slate-400 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={draft.syncTerminalWithAppTheme}
                  onChange={(e) => {
                    const sync = e.target.checked;
                    setDraft((prev) => ({
                      ...prev,
                      syncTerminalWithAppTheme: sync,
                      theme: sync
                        ? APP_THEMES[prev.appTheme].pairedTerminalTheme
                        : prev.theme,
                    }));
                  }}
                  className="rounded border-slate-700 bg-slate-950 text-indigo-500"
                />
                <Link2 className="h-3 w-3 text-indigo-400" />
                <span>Sync terminal palette</span>
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {(Object.keys(APP_THEMES) as AppThemeId[]).map((id) => {
                const preset = APP_THEMES[id];
                const selected = draft.appTheme === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => selectAppTheme(id)}
                    className={`flex items-center justify-between rounded-lg border px-3 py-2 text-left text-xs transition-colors ${
                      selected
                        ? 'border-indigo-500 bg-indigo-500/15 text-slate-100'
                        : 'border-slate-800 bg-slate-950/70 text-slate-300 hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className="flex shrink-0 items-center gap-1 rounded border border-slate-700/80 px-1.5 py-1"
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
                      <div className="min-w-0">
                        <div className="font-medium truncate">{preset.name}</div>
                        <div className="text-[10px] text-slate-400 truncate">
                          {preset.description}
                        </div>
                      </div>
                    </div>
                    {selected && <Check className="h-4 w-4 shrink-0 text-indigo-400 ml-1" />}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Terminal Color Palette */}
          <div className="space-y-2 border-t border-slate-800 pt-4">
            <label className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-300">
              <Terminal className="h-3.5 w-3.5 text-cyan-400" />
              <span>Terminal Color Palette</span>
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {(Object.keys(TERMINAL_THEMES) as TerminalThemeId[]).map((id) => {
                const preset = TERMINAL_THEMES[id];
                const selected = draft.theme === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => update({ theme: id, syncTerminalWithAppTheme: false })}
                    className={`flex items-center justify-between rounded-lg border px-3 py-1.5 text-left text-xs transition-colors ${
                      selected
                        ? 'border-indigo-500 bg-indigo-500/15 text-slate-100'
                        : 'border-slate-800 bg-slate-950/70 text-slate-300 hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="flex shrink-0 items-center gap-1 rounded border border-slate-700/80 px-1.5 py-1"
                        style={{ backgroundColor: preset.swatches[0] }}
                      >
                        <span
                          className="h-2 w-2 rounded-full"
                          style={{ backgroundColor: preset.swatches[1] }}
                        />
                        <span
                          className="h-2 w-2 rounded-full"
                          style={{ backgroundColor: preset.swatches[2] }}
                        />
                      </span>
                      <span className="font-medium truncate">{preset.name}</span>
                    </div>
                    {selected && <Check className="h-3.5 w-3.5 shrink-0 text-indigo-400" />}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Font Family & Font Size */}
          <div className="space-y-2.5 border-t border-slate-800 pt-4">
            <div className="grid grid-cols-12 gap-3">
              <div className="col-span-8">
                <label className="block text-xs font-medium text-slate-400 mb-1.5">Terminal Font Family</label>
                <select
                  value={isPresetFont ? draft.fontFamily : '__custom__'}
                  onChange={(e) => {
                    if (e.target.value !== '__custom__') {
                      update({ fontFamily: e.target.value });
                    }
                  }}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-indigo-500 focus:outline-none"
                >
                  {FONT_OPTIONS.map((f) => (
                    <option key={f.label} value={f.value}>
                      {f.label}
                    </option>
                  ))}
                  {!isPresetFont && <option value="__custom__">Custom System Font</option>}
                </select>
              </div>

              <div className="col-span-4">
                <label className="block text-xs font-medium text-slate-400 mb-1.5">Terminal Font Size</label>
                <div className="flex items-center justify-between rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5">
                  <button
                    type="button"
                    disabled={draft.fontSize <= 10}
                    onClick={() => update({ fontSize: Math.max(10, draft.fontSize - 1) })}
                    className="px-1.5 text-sm font-bold text-slate-300 hover:text-white disabled:opacity-30"
                  >
                    −
                  </button>
                  <span className="font-mono text-xs text-white">{draft.fontSize}px</span>
                  <button
                    type="button"
                    disabled={draft.fontSize >= 28}
                    onClick={() => update({ fontSize: Math.min(28, draft.fontSize + 1) })}
                    className="px-1.5 text-sm font-bold text-slate-300 hover:text-white disabled:opacity-30"
                  >
                    +
                  </button>
                </div>
              </div>
            </div>

            <div>
              <label className="block text-[11px] text-slate-400 mb-1">
                Custom System Font Name (optional, e.g. <span className="font-mono text-slate-300">Adwaita Mono</span>, <span className="font-mono text-slate-300">Iosevka</span>)
              </label>
              <input
                type="text"
                value={draft.fontFamily}
                onChange={(e) => update({ fontFamily: e.target.value })}
                placeholder="Adwaita Mono, DejaVu Sans Mono, monospace"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 font-mono text-xs text-slate-200 focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div
              style={{
                fontFamily: resolvedFont,
                fontSize: `${draft.fontSize}px`,
                backgroundColor: activeTerminalTheme.background,
                color: activeTerminalTheme.foreground,
              }}
              className="rounded-lg border border-slate-800 px-3 py-2 truncate"
            >
              arash@workstation:~$ kubectl get nodes -o wide 0O 1lI {'{} [] => !='}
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
                    draft.cursorStyle === style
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
                checked={draft.cursorBlink}
                onChange={(e) => update({ cursorBlink: e.target.checked })}
              />
              <span>Blinking cursor</span>
            </label>
          </div>
        </div>

        {/* Footer Actions: Cancel / Apply / Save */}
        <div className="flex items-center justify-end gap-2 border-t border-slate-800 bg-slate-950/75 px-5 py-3 shrink-0">
          <button
            type="button"
            onClick={handleCancel}
            className="rounded-lg border border-slate-700 bg-slate-800/80 px-3.5 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-800 hover:text-white"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleApply}
            className="rounded-lg border border-indigo-500/50 bg-indigo-500/15 px-3.5 py-1.5 text-xs font-semibold text-indigo-200 hover:bg-indigo-500/25 hover:text-white"
          >
            Apply
          </button>
          <button
            type="button"
            onClick={handleSave}
            className="rounded-lg bg-indigo-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500"
          >
            Save
          </button>
        </div>
      </div>
    </div>
  );
}
