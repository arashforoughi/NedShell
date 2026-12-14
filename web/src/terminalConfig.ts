import type { ITheme } from '@xterm/xterm';

export type TerminalThemeId =
  | 'deep-slate'
  | 'obsidian-oled'
  | 'tokyo-night'
  | 'dracula'
  | 'nord'
  | 'gruvbox-dark'
  | 'daylight-light';

export type AppThemeId =
  | 'midnight-slate'
  | 'obsidian-oled'
  | 'tokyo-night'
  | 'dracula'
  | 'nord'
  | 'gruvbox-dark'
  | 'daylight-light';

export type CursorStyleOption = 'block' | 'underline' | 'bar';

export interface TerminalThemePreset {
  id: TerminalThemeId;
  name: string;
  swatches: [string, string, string];
  theme: ITheme;
}

export interface AppThemePreset {
  id: AppThemeId;
  name: string;
  description: string;
  swatches: [string, string, string];
  pairedTerminalTheme: TerminalThemeId;
  isLight?: boolean;
}

export interface TerminalSettings {
  appTheme: AppThemeId;
  syncTerminalWithAppTheme: boolean;
  theme: TerminalThemeId;
  fontFamily: string;
  fontSize: number;
  appZoom: number;
  cursorStyle: CursorStyleOption;
  cursorBlink: boolean;
}

export const APP_THEMES: Record<AppThemeId, AppThemePreset> = {
  'midnight-slate': {
    id: 'midnight-slate',
    name: 'Midnight Slate',
    description: 'Deep navy-slate workspace with indigo accents',
    swatches: ['#090d16', '#0f172a', '#6366f1'],
    pairedTerminalTheme: 'deep-slate',
  },
  'obsidian-oled': {
    id: 'obsidian-oled',
    name: 'Obsidian OLED',
    description: 'Pure pitch-black contrast with crisp cyan highlights',
    swatches: ['#000000', '#09090b', '#06b6d4'],
    pairedTerminalTheme: 'obsidian-oled',
  },
  'tokyo-night': {
    id: 'tokyo-night',
    name: 'Tokyo Night',
    description: 'Stormy indigo surfaces with electric blue accents',
    swatches: ['#16161e', '#1a1b26', '#7aa2f7'],
    pairedTerminalTheme: 'tokyo-night',
  },
  dracula: {
    id: 'dracula',
    name: 'Dracula',
    description: 'Charcoal-violet surfaces with vivid purple accents',
    swatches: ['#1e1f29', '#282a36', '#bd93f9'],
    pairedTerminalTheme: 'dracula',
  },
  nord: {
    id: 'nord',
    name: 'Nordic Frost',
    description: 'Arctic polar-night panels with frost-blue accents',
    swatches: ['#242933', '#2e3440', '#88c0d0'],
    pairedTerminalTheme: 'nord',
  },
  'gruvbox-dark': {
    id: 'gruvbox-dark',
    name: 'Gruvbox Dark',
    description: 'Warm retro espresso surfaces with amber-gold accents',
    swatches: ['#1d2021', '#282828', '#d79921'],
    pairedTerminalTheme: 'gruvbox-dark',
  },
  'daylight-light': {
    id: 'daylight-light',
    name: 'Daylight Light',
    description: 'Clean high-legibility light workspace for bright rooms',
    swatches: ['#f1f5f9', '#ffffff', '#4f46e5'],
    pairedTerminalTheme: 'daylight-light',
    isLight: true,
  },
};

export const FONT_OPTIONS: { label: string; value: string }[] = [
  { label: 'Default Monospace (System)', value: 'ui-monospace, "SF Mono", "Adwaita Mono", "DejaVu Sans Mono", Menlo, Monaco, Consolas, monospace' },
  { label: 'Adwaita Mono (Fedora)', value: '"Adwaita Mono", "DejaVu Sans Mono", "Liberation Mono", monospace' },
  { label: 'DejaVu Sans Mono (Linux)', value: '"DejaVu Sans Mono", "Liberation Mono", "Noto Sans Mono", monospace' },
  { label: 'Liberation Mono (Linux)', value: '"Liberation Mono", "DejaVu Sans Mono", "Noto Sans Mono", monospace' },
  { label: 'Noto Sans Mono (Linux)', value: '"Noto Sans Mono", "DejaVu Sans Mono", "Liberation Mono", monospace' },
  { label: 'JetBrains Mono', value: '"JetBrains Mono", "JetBrainsMono Nerd Font", "Fira Code", monospace' },
  { label: 'Fira Code', value: '"Fira Code", "FiraCode Nerd Font", "JetBrains Mono", monospace' },
  { label: 'Cascadia Code', value: '"Cascadia Code", "CaskaydiaCove Nerd Font", "JetBrains Mono", monospace' },
  { label: 'IBM Plex Mono', value: '"IBM Plex Mono", "BlexMono Nerd Font", "JetBrains Mono", monospace' },
  { label: 'Source Code Pro', value: '"Source Code Pro", "SauceCodePro Nerd Font", "JetBrains Mono", monospace' },
  { label: 'Roboto Mono', value: '"Roboto Mono", "RobotoMono Nerd Font", "JetBrains Mono", monospace' },
  { label: 'Ubuntu Mono', value: '"Ubuntu Mono", "UbuntuMono Nerd Font", "DejaVu Sans Mono", monospace' },
  { label: 'Inconsolata', value: '"Inconsolata", "Inconsolata Nerd Font", "DejaVu Sans Mono", monospace' },
  { label: 'Hack', value: '"Hack", "Hack Nerd Font", "DejaVu Sans Mono", monospace' },
  { label: 'MesloLGS NF (Powerlevel10k)', value: '"MesloLGS NF", "MesloLGS Nerd Font", "MesloLGM Nerd Font", Menlo, monospace' },
  { label: 'SF Mono (macOS)', value: '"SF Mono", SFMono-Regular, ui-monospace, Menlo, Monaco, monospace' },
  { label: 'Menlo (macOS)', value: 'Menlo, "SF Mono", Monaco, ui-monospace, monospace' },
  { label: 'Monaco (macOS)', value: 'Monaco, Menlo, "SF Mono", ui-monospace, monospace' },
];

export function resolveTerminalFontFamily(raw: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return FONT_OPTIONS[0].value;
  if (trimmed.includes(',')) return trimmed;
  const unquoted = trimmed.replace(/^["']+|["']+$/g, '');
  if (!unquoted) return FONT_OPTIONS[0].value;
  const primary = /\s/.test(unquoted) ? `"${unquoted}"` : unquoted;
  return `${primary}, "DejaVu Sans Mono", Menlo, Monaco, monospace`;
}

export const TERMINAL_THEMES: Record<TerminalThemeId, TerminalThemePreset> = {
  'deep-slate': {
    id: 'deep-slate',
    name: 'Deep Slate (Default)',
    swatches: ['#090d16', '#38bdf8', '#34d399'],
    theme: {
      background: '#090d16',
      foreground: '#e2e8f0',
      cursor: '#38bdf8',
      cursorAccent: '#090d16',
      selectionBackground: '#312e81',
      black: '#1e293b',
      red: '#f87171',
      green: '#34d399',
      yellow: '#fbbf24',
      blue: '#60a5fa',
      magenta: '#c084fc',
      cyan: '#22d3ee',
      white: '#e2e8f0',
      brightBlack: '#475569',
      brightRed: '#fca5a5',
      brightGreen: '#6ee7b7',
      brightYellow: '#fde68a',
      brightBlue: '#93c5fd',
      brightMagenta: '#d8b4fe',
      brightCyan: '#67e8f9',
      brightWhite: '#f8fafc',
    },
  },
  'obsidian-oled': {
    id: 'obsidian-oled',
    name: 'Obsidian OLED',
    swatches: ['#000000', '#22d3ee', '#10b981'],
    theme: {
      background: '#000000',
      foreground: '#f4f4f5',
      cursor: '#22d3ee',
      cursorAccent: '#000000',
      selectionBackground: '#164e63',
      black: '#18181b',
      red: '#f87171',
      green: '#34d399',
      yellow: '#fbbf24',
      blue: '#38bdf8',
      magenta: '#c084fc',
      cyan: '#22d3ee',
      white: '#e4e4e7',
      brightBlack: '#52525b',
      brightRed: '#fca5a5',
      brightGreen: '#6ee7b7',
      brightYellow: '#fde68a',
      brightBlue: '#7dd3fc',
      brightMagenta: '#d8b4fe',
      brightCyan: '#67e8f9',
      brightWhite: '#ffffff',
    },
  },
  'tokyo-night': {
    id: 'tokyo-night',
    name: 'Tokyo Night',
    swatches: ['#1a1b26', '#7aa2f7', '#9ece6a'],
    theme: {
      background: '#1a1b26',
      foreground: '#c0caf5',
      cursor: '#c0caf5',
      cursorAccent: '#1a1b26',
      selectionBackground: '#33467c',
      black: '#15161e',
      red: '#f7768e',
      green: '#9ece6a',
      yellow: '#e0af68',
      blue: '#7aa2f7',
      magenta: '#bb9af7',
      cyan: '#7dcfff',
      white: '#a9b1d6',
      brightBlack: '#414868',
      brightRed: '#f7768e',
      brightGreen: '#9ece6a',
      brightYellow: '#e0af68',
      brightBlue: '#7aa2f7',
      brightMagenta: '#bb9af7',
      brightCyan: '#7dcfff',
      brightWhite: '#c0caf5',
    },
  },
  dracula: {
    id: 'dracula',
    name: 'Dracula',
    swatches: ['#282a36', '#bd93f9', '#50fa7b'],
    theme: {
      background: '#282a36',
      foreground: '#f8f8f2',
      cursor: '#f8f8f2',
      cursorAccent: '#282a36',
      selectionBackground: '#44475a',
      black: '#21222c',
      red: '#ff5555',
      green: '#50fa7b',
      yellow: '#f1fa8c',
      blue: '#bd93f9',
      magenta: '#ff79c6',
      cyan: '#8be9fd',
      white: '#f8f8f2',
      brightBlack: '#6272a4',
      brightRed: '#ff6e6e',
      brightGreen: '#69ff94',
      brightYellow: '#ffffa5',
      brightBlue: '#d6acff',
      brightMagenta: '#ff92df',
      brightCyan: '#a4ffff',
      brightWhite: '#ffffff',
    },
  },
  nord: {
    id: 'nord',
    name: 'Nord',
    swatches: ['#2e3440', '#88c0d0', '#a3be8c'],
    theme: {
      background: '#2e3440',
      foreground: '#d8dee9',
      cursor: '#d8dee9',
      cursorAccent: '#2e3440',
      selectionBackground: '#434c5e',
      black: '#3b4252',
      red: '#bf616a',
      green: '#a3be8c',
      yellow: '#ebcb8b',
      blue: '#81a1c1',
      magenta: '#b48ead',
      cyan: '#88c0d0',
      white: '#e5e9f0',
      brightBlack: '#4c566a',
      brightRed: '#bf616a',
      brightGreen: '#a3be8c',
      brightYellow: '#ebcb8b',
      brightBlue: '#81a1c1',
      brightMagenta: '#b48ead',
      brightCyan: '#8fbcbb',
      brightWhite: '#eceff4',
    },
  },
  'gruvbox-dark': {
    id: 'gruvbox-dark',
    name: 'Gruvbox Dark',
    swatches: ['#1d2021', '#fabd2f', '#b8bb26'],
    theme: {
      background: '#1d2021',
      foreground: '#ebdbb2',
      cursor: '#ebdbb2',
      cursorAccent: '#1d2021',
      selectionBackground: '#504945',
      black: '#282828',
      red: '#cc241d',
      green: '#98971a',
      yellow: '#d79921',
      blue: '#458588',
      magenta: '#b16286',
      cyan: '#689d6a',
      white: '#a89984',
      brightBlack: '#928374',
      brightRed: '#fb4934',
      brightGreen: '#b8bb26',
      brightYellow: '#fabd2f',
      brightBlue: '#83a598',
      brightMagenta: '#d3869b',
      brightCyan: '#8ec07c',
      brightWhite: '#ebdbb2',
    },
  },
  'daylight-light': {
    id: 'daylight-light',
    name: 'Daylight Light',
    swatches: ['#f8fafc', '#4f46e5', '#059669'],
    theme: {
      background: '#f8fafc',
      foreground: '#0f172a',
      cursor: '#4f46e5',
      cursorAccent: '#f8fafc',
      selectionBackground: '#c7d2fe',
      black: '#1e293b',
      red: '#dc2626',
      green: '#059669',
      yellow: '#d97706',
      blue: '#2563eb',
      magenta: '#7c3aed',
      cyan: '#0891b2',
      white: '#f1f5f9',
      brightBlack: '#64748b',
      brightRed: '#ef4444',
      brightGreen: '#10b981',
      brightYellow: '#f59e0b',
      brightBlue: '#3b82f6',
      brightMagenta: '#8b5cf6',
      brightCyan: '#06b6d4',
      brightWhite: '#0f172a',
    },
  },
};

export const DEFAULT_TERMINAL_SETTINGS: TerminalSettings = {
  appTheme: 'midnight-slate',
  syncTerminalWithAppTheme: true,
  theme: 'deep-slate',
  fontFamily: FONT_OPTIONS[0].value,
  fontSize: 14,
  appZoom: 100,
  cursorStyle: 'block',
  cursorBlink: true,
};

const STORAGE_KEY = 'nedshell_terminal_settings';

export function applyAppZoomToDocument(appZoom: number): void {
  if (typeof document === 'undefined') return;
  const clamped = Number.isFinite(appZoom) ? Math.min(150, Math.max(75, Math.round(appZoom))) : 100;
  document.documentElement.style.zoom = '';
  document.documentElement.style.fontSize = `${(16 * clamped) / 100}px`;
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event('resize'));
  }
}

export function applyAppThemeToDocument(appTheme: AppThemeId, appZoom = 100): void {
  if (typeof document === 'undefined') return;
  const resolved: AppThemeId = appTheme in APP_THEMES ? appTheme : 'midnight-slate';
  document.documentElement.setAttribute('data-app-theme', resolved);
  applyAppZoomToDocument(appZoom);
}

export function loadTerminalSettings(): TerminalSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      applyAppThemeToDocument(DEFAULT_TERMINAL_SETTINGS.appTheme);
      return { ...DEFAULT_TERMINAL_SETTINGS };
    }
    const parsed = JSON.parse(raw) as Partial<TerminalSettings>;
    const appTheme: AppThemeId =
      parsed.appTheme && parsed.appTheme in APP_THEMES
        ? parsed.appTheme
        : DEFAULT_TERMINAL_SETTINGS.appTheme;
    const syncTerminalWithAppTheme =
      typeof parsed.syncTerminalWithAppTheme === 'boolean'
        ? parsed.syncTerminalWithAppTheme
        : true;
    const themeId: TerminalThemeId =
      parsed.theme && parsed.theme in TERMINAL_THEMES
        ? parsed.theme
        : APP_THEMES[appTheme].pairedTerminalTheme;
    const fontSize =
      typeof parsed.fontSize === 'number' && parsed.fontSize >= 10 && parsed.fontSize <= 28
        ? parsed.fontSize
        : DEFAULT_TERMINAL_SETTINGS.fontSize;
    const cursorStyle =
      parsed.cursorStyle === 'block' || parsed.cursorStyle === 'underline' || parsed.cursorStyle === 'bar'
        ? parsed.cursorStyle
        : DEFAULT_TERMINAL_SETTINGS.cursorStyle;

    const appZoom =
      typeof parsed.appZoom === 'number' && parsed.appZoom >= 75 && parsed.appZoom <= 150
        ? Math.round(parsed.appZoom)
        : DEFAULT_TERMINAL_SETTINGS.appZoom;

    applyAppThemeToDocument(appTheme, appZoom);
    return {
      appTheme,
      syncTerminalWithAppTheme,
      theme: themeId,
      fontFamily: typeof parsed.fontFamily === 'string' && parsed.fontFamily ? parsed.fontFamily : DEFAULT_TERMINAL_SETTINGS.fontFamily,
      fontSize,
      appZoom,
      cursorStyle,
      cursorBlink: typeof parsed.cursorBlink === 'boolean' ? parsed.cursorBlink : true,
    };
  } catch {
    applyAppThemeToDocument(DEFAULT_TERMINAL_SETTINGS.appTheme);
    return { ...DEFAULT_TERMINAL_SETTINGS };
  }
}

export function saveTerminalSettings(settings: TerminalSettings): void {
  applyAppThemeToDocument(settings.appTheme, settings.appZoom);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota errors
  }
}
