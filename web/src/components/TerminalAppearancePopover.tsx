import { useEffect, useRef, useState } from 'react';
import {
  Activity,
  Check,
  Cpu,
  HardDrive,
  LayoutTemplate,
  Link2,
  MemoryStick,
  Palette,
  RotateCcw,
  Terminal,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useEscapeKey } from '../hooks/usePanelDismiss';
import {
  APP_THEMES,
  DEFAULT_TERMINAL_SETTINGS,
  FONT_OPTIONS,
  TELEMETRY_THEMES,
  TERMINAL_THEMES,
  applyAppThemeToDocument,
  resolveTerminalFontFamily,
  type AppThemeId,
  type CursorStyleOption,
  type TelemetryThemeId,
  type TerminalSettings,
  type TerminalThemeId,
} from '../terminalConfig';

interface TerminalAppearancePopoverProps {
  settings: TerminalSettings;
  onChange: (next: TerminalSettings) => void;
  onClose: () => void;
}

const TELEMETRY_HEIGHT_PRESETS = [
  { label: 'Compact', height: 22 },
  { label: 'Default', height: 26 },
  { label: 'Large', height: 34 },
  { label: 'XL', height: 42 },
] as const;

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
  const activeTelemetryPreset =
    TELEMETRY_THEMES[draft.telemetryTheme] ?? TELEMETRY_THEMES.gauges;
  const previewBarHeight = draft.telemetryHeight || 26;
  const previewBarFontPx = Math.max(10, Math.min(16, Math.round(previewBarHeight * 0.42)));

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 backdrop-blur-sm p-3 sm:p-5"
      data-modal-backdrop="true"
      onMouseDown={handleCancel}
    >
      <div
        className="w-full max-w-6xl rounded-2xl border border-slate-800 bg-slate-900 shadow-2xl overflow-hidden flex flex-col"
        onMouseDown={(e) => e.stopPropagation()}
      >
        {/* Top Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 px-5 py-3 shrink-0">
          <div className="flex items-center gap-2.5">
            <Palette className="h-4 w-4 text-indigo-400" />
            <h2 className="text-sm font-semibold text-white">
              Workspace, Terminal &amp; Status Bar Appearance
            </h2>
          </div>

          <div className="flex items-center gap-3">
            {/* Inline UI Zoom Control */}
            <div className="flex items-center gap-1.5 rounded-lg border border-slate-700/90 bg-slate-950 px-2 py-1">
              <span className="text-[11px] font-medium text-slate-400 px-1">UI Zoom</span>
              <button
                type="button"
                disabled={draft.appZoom <= 75}
                onClick={() => update({ appZoom: Math.max(75, draft.appZoom - 5) })}
                className="rounded p-0.5 text-slate-300 hover:bg-slate-800 hover:text-white disabled:opacity-30"
                title="Zoom Out Application"
              >
                <ZoomOut className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => update({ appZoom: 100 })}
                className="min-w-[42px] text-center font-mono text-xs font-semibold text-white hover:text-cyan-300"
                title="Click to reset to 100%"
              >
                {draft.appZoom}%
              </button>
              <button
                type="button"
                disabled={draft.appZoom >= 150}
                onClick={() => update({ appZoom: Math.min(150, draft.appZoom + 5) })}
                className="rounded p-0.5 text-slate-300 hover:bg-slate-800 hover:text-white disabled:opacity-30"
                title="Zoom In Application"
              >
                <ZoomIn className="h-3.5 w-3.5" />
              </button>
            </div>

            <button
              type="button"
              onClick={() => setDraft({ ...DEFAULT_TERMINAL_SETTINGS })}
              className="flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1 text-xs text-slate-300 hover:border-slate-700 hover:text-white"
              title="Reset to defaults"
            >
              <RotateCcw className="h-3.5 w-3.5" /> Reset
            </button>

            <button
              type="button"
              onClick={handleCancel}
              className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* 3-Column Landscape Grid (No Scrolling Needed) */}
        <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-slate-800">
          {/* Column 1: Application Workspace Theme */}
          <div className="lg:col-span-4 p-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <label className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-300">
                <LayoutTemplate className="h-3.5 w-3.5 text-indigo-400" />
                <span>Application Theme</span>
              </label>
              <label className="flex items-center gap-1 text-[11px] text-slate-400 cursor-pointer select-none">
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
                <span>Sync terminal</span>
              </label>
            </div>

            <div className="grid grid-cols-1 gap-1.5">
              {(Object.keys(APP_THEMES) as AppThemeId[]).map((id) => {
                const preset = APP_THEMES[id];
                const selected = draft.appTheme === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => selectAppTheme(id)}
                    className={`flex items-center justify-between rounded-lg border px-2.5 py-1.5 text-left text-xs transition-colors ${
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
                      <div className="min-w-0">
                        <div className="font-medium truncate leading-tight">{preset.name}</div>
                        <div className="text-[10px] text-slate-400 truncate">
                          {preset.description}
                        </div>
                      </div>
                    </div>
                    {selected && <Check className="h-3.5 w-3.5 shrink-0 text-indigo-400 ml-1" />}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Column 2: Terminal Palette + Bottom Status Bar Theme & Height */}
          <div className="lg:col-span-4 p-4 space-y-4">
            <div className="space-y-2">
              <label className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-300">
                <Terminal className="h-3.5 w-3.5 text-cyan-400" />
                <span>Terminal Color Palette</span>
              </label>
              <div className="grid grid-cols-2 gap-1.5">
                {(Object.keys(TERMINAL_THEMES) as TerminalThemeId[]).map((id) => {
                  const preset = TERMINAL_THEMES[id];
                  const selected = draft.theme === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => update({ theme: id, syncTerminalWithAppTheme: false })}
                      className={`flex items-center justify-between rounded-lg border px-2.5 py-1.5 text-left text-xs transition-colors ${
                        selected
                          ? 'border-indigo-500 bg-indigo-500/15 text-slate-100'
                          : 'border-slate-800 bg-slate-950/70 text-slate-300 hover:border-slate-700'
                      }`}
                    >
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span
                          className="flex shrink-0 items-center gap-0.5 rounded border border-slate-700/80 px-1 py-0.5"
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
                        <span className="font-medium truncate text-[11px]">{preset.name}</span>
                      </div>
                      {selected && <Check className="h-3 w-3 shrink-0 text-indigo-400" />}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Bottom Telemetry Status Bar Theme & Height */}
            <div className="space-y-2 border-t border-slate-800 pt-3">
              <div className="flex items-center justify-between">
                <label className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-300">
                  <Activity className="h-3.5 w-3.5 text-emerald-400" />
                  <span>Bottom Bar Theme</span>
                </label>
                <span className="font-mono text-[10px] text-slate-400">
                  {previewBarHeight}px height
                </span>
              </div>

              <div className="grid grid-cols-2 gap-1.5">
                {(Object.keys(TELEMETRY_THEMES) as TelemetryThemeId[]).map((id) => {
                  const preset = TELEMETRY_THEMES[id];
                  const selected = draft.telemetryTheme === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => update({ telemetryTheme: id })}
                      className={`flex items-center justify-between rounded-lg border px-2.5 py-1.5 text-left text-xs transition-colors ${
                        selected
                          ? 'border-emerald-500/70 bg-emerald-500/15 text-slate-100'
                          : 'border-slate-800 bg-slate-950/70 text-slate-300 hover:border-slate-700'
                      }`}
                    >
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span
                          className="flex shrink-0 items-center gap-0.5 rounded border border-slate-700/80 px-1 py-0.5"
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
                        <span className="font-medium truncate text-[11px]">{preset.name}</span>
                      </div>
                      {selected && <Check className="h-3 w-3 shrink-0 text-emerald-400" />}
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center gap-1.5 pt-1">
                <span className="text-[11px] text-slate-400 shrink-0">Bar Size:</span>
                <div className="grid flex-1 grid-cols-4 gap-1">
                  {TELEMETRY_HEIGHT_PRESETS.map((p) => (
                    <button
                      key={p.label}
                      type="button"
                      onClick={() => update({ telemetryHeight: p.height })}
                      className={`rounded-md border py-1 text-[11px] font-medium transition-colors ${
                        Math.abs(previewBarHeight - p.height) <= 2
                          ? 'border-cyan-500/60 bg-cyan-500/20 text-cyan-200'
                          : 'border-slate-800 bg-slate-950 text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* Column 3: Font, Cursor & Live Composite Preview */}
          <div className="lg:col-span-4 p-4 flex flex-col justify-between space-y-3">
            <div className="space-y-3">
              <div className="grid grid-cols-12 gap-2">
                <div className="col-span-8">
                  <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-300 mb-1">
                    Terminal Font
                  </label>
                  <select
                    value={isPresetFont ? draft.fontFamily : '__custom__'}
                    onChange={(e) => {
                      if (e.target.value !== '__custom__') {
                        update({ fontFamily: e.target.value });
                      }
                    }}
                    style={{ colorScheme: draft.appTheme === 'daylight-light' ? 'light' : 'dark' }}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 focus:border-indigo-500 focus:outline-none"
                  >
                    {FONT_OPTIONS.map((f) => (
                      <option
                        key={f.label}
                        value={f.value}
                        className="bg-slate-900 text-slate-100"
                      >
                        {f.label}
                      </option>
                    ))}
                    {!isPresetFont && (
                      <option value="__custom__" className="bg-slate-900 text-slate-100">
                        Custom System Font
                      </option>
                    )}
                  </select>
                </div>

                <div className="col-span-4">
                  <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-300 mb-1">
                    Font Size
                  </label>
                  <div className="flex items-center justify-between rounded-lg border border-slate-700 bg-slate-950 px-2 py-1">
                    <button
                      type="button"
                      disabled={draft.fontSize <= 10}
                      onClick={() => update({ fontSize: Math.max(10, draft.fontSize - 1) })}
                      className="px-1 text-sm font-bold text-slate-300 hover:text-white disabled:opacity-30"
                    >
                      −
                    </button>
                    <span className="font-mono text-xs text-white">{draft.fontSize}px</span>
                    <button
                      type="button"
                      disabled={draft.fontSize >= 28}
                      onClick={() => update({ fontSize: Math.min(28, draft.fontSize + 1) })}
                      className="px-1 text-sm font-bold text-slate-300 hover:text-white disabled:opacity-30"
                    >
                      +
                    </button>
                  </div>
                </div>
              </div>

              <div>
                <label className="block text-[11px] text-slate-400 mb-1">
                  Custom Font Name (e.g. <span className="font-mono text-slate-300">Adwaita Mono</span>)
                </label>
                <input
                  type="text"
                  value={draft.fontFamily}
                  onChange={(e) => update({ fontFamily: e.target.value })}
                  placeholder="Adwaita Mono, DejaVu Sans Mono, monospace"
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-slate-200 focus:border-indigo-500 focus:outline-none"
                />
              </div>

              <div className="flex items-center justify-between gap-2">
                <div className="flex-1">
                  <label className="block text-[11px] font-medium text-slate-400 mb-1">
                    Cursor Style
                  </label>
                  <div className="grid grid-cols-3 gap-1">
                    {(['block', 'underline', 'bar'] as CursorStyleOption[]).map((style) => (
                      <button
                        key={style}
                        type="button"
                        onClick={() => update({ cursorStyle: style })}
                        className={`rounded-md border py-1 text-[11px] font-medium capitalize ${
                          draft.cursorStyle === style
                            ? 'border-cyan-500 bg-cyan-500/20 text-cyan-300'
                            : 'border-slate-800 bg-slate-950 text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {style}
                      </button>
                    ))}
                  </div>
                </div>

                <label className="flex items-center gap-1.5 pt-4 text-xs text-slate-300 cursor-pointer shrink-0">
                  <input
                    type="checkbox"
                    checked={draft.cursorBlink}
                    onChange={(e) => update({ cursorBlink: e.target.checked })}
                  />
                  <span>Blink</span>
                </label>
              </div>
            </div>

            {/* Live Terminal + Bottom Bar Preview */}
            <div className="rounded-xl border border-slate-800 overflow-hidden shadow-inner">
              <div
                style={{
                  fontFamily: resolvedFont,
                  fontSize: `${draft.fontSize}px`,
                  backgroundColor: activeTerminalTheme.background,
                  color: activeTerminalTheme.foreground,
                }}
                className="px-3 py-2.5 truncate"
              >
                arash@fedora:~$ kubectl get pods 0O 1lI {'{} []'}
              </div>
              <div
                style={{ height: `${previewBarHeight}px`, fontSize: `${previewBarFontPx}px` }}
                className={`flex items-center justify-between px-2.5 font-mono ${activeTelemetryPreset.barClass}`}
              >
                <div className="flex items-center gap-2.5 truncate">
                  <span className={`flex items-center gap-1.5 ${activeTelemetryPreset.dividerClass} ${activeTelemetryPreset.pillClass}`}>
                    <Cpu className={`h-3 w-3 ${activeTelemetryPreset.cpuIconClass}`} />
                    <span className={activeTelemetryPreset.labelClass}>CPU</span>
                    {activeTelemetryPreset.gaugeStyle !== 'none' && (
                      <span className={`inline-flex h-1.5 w-10 overflow-hidden rounded-full ${activeTelemetryPreset.trackClass}`}>
                        <span className="h-full w-[18%] rounded-full bg-emerald-400" />
                      </span>
                    )}
                    <span className={activeTelemetryPreset.valueClass}>18%</span>
                  </span>
                  <span className={`flex items-center gap-1.5 ${activeTelemetryPreset.dividerClass} ${activeTelemetryPreset.pillClass}`}>
                    <MemoryStick className={`h-3 w-3 ${activeTelemetryPreset.ramIconClass}`} />
                    <span className={activeTelemetryPreset.labelClass}>RAM</span>
                    {activeTelemetryPreset.gaugeStyle !== 'none' && (
                      <span className={`inline-flex h-1.5 w-10 overflow-hidden rounded-full ${activeTelemetryPreset.trackClass}`}>
                        <span className="h-full w-[30%] rounded-full bg-emerald-400" />
                      </span>
                    )}
                    <span className={activeTelemetryPreset.valueClass}>30%</span>
                  </span>
                  <span className={`flex items-center gap-1.5 ${activeTelemetryPreset.pillClass}`}>
                    <HardDrive className={`h-3 w-3 ${activeTelemetryPreset.diskIconClass}`} />
                    <span className={activeTelemetryPreset.labelClass}>DISK</span>
                    {activeTelemetryPreset.gaugeStyle !== 'none' && (
                      <span className={`inline-flex h-1.5 w-10 overflow-hidden rounded-full ${activeTelemetryPreset.trackClass}`}>
                        <span className="h-full w-[76%] rounded-full bg-sky-400" />
                      </span>
                    )}
                    <span className={activeTelemetryPreset.valueClass}>76%</span>
                  </span>
                </div>
                <span className="text-emerald-400 text-[10px]">up 14d</span>
              </div>
            </div>
          </div>
        </div>

        {/* Footer Actions: Cancel / Apply / Save */}
        <div className="flex items-center justify-end gap-2 border-t border-slate-800 bg-slate-950/75 px-5 py-2.5 shrink-0">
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
