import type { ITheme } from '@xterm/xterm';

export type TerminalThemeId =
  | 'deep-slate'
  | 'tokyo-night'
  | 'dracula'
  | 'nord'
  | 'gruvbox-dark';

export type CursorStyleOption = 'block' | 'underline' | 'bar';

export interface TerminalThemePreset {
  id: TerminalThemeId;
  name: string;
  swatches: [string, string, string];
  theme: ITheme;
}

export interface TerminalSettings {
  theme: TerminalThemeId;
  fontFamily: string;
  fontSize: number;
  cursorStyle: CursorStyleOption;
  cursorBlink: boolean;
}

export const FONT_OPTIONS: { label: string; value: string }[] = [
  { label: 'JetBrains Mono', value: '"JetBrains Mono", "Fira Code", monospace' },
  { label: 'Fira Code', value: '"Fira Code", "JetBrains Mono", monospace' },
  { label: 'Cascadia Code', value: '"Cascadia Code", "JetBrains Mono", monospace' },
  { label: 'System Monospace', value: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace' },
];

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
};

export const DEFAULT_TERMINAL_SETTINGS: TerminalSettings = {
  theme: 'deep-slate',
  fontFamily: FONT_OPTIONS[0].value,
  fontSize: 14,
  cursorStyle: 'block',
  cursorBlink: true,
};

const STORAGE_KEY = 'nedshell_terminal_settings';

export function loadTerminalSettings(): TerminalSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_TERMINAL_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<TerminalSettings>;
    const themeId =
      parsed.theme && parsed.theme in TERMINAL_THEMES ? parsed.theme : DEFAULT_TERMINAL_SETTINGS.theme;
    const fontSize =
      typeof parsed.fontSize === 'number' && parsed.fontSize >= 12 && parsed.fontSize <= 18
        ? parsed.fontSize
        : DEFAULT_TERMINAL_SETTINGS.fontSize;
    const cursorStyle =
      parsed.cursorStyle === 'block' || parsed.cursorStyle === 'underline' || parsed.cursorStyle === 'bar'
        ? parsed.cursorStyle
        : DEFAULT_TERMINAL_SETTINGS.cursorStyle;

    return {
      theme: themeId,
      fontFamily: typeof parsed.fontFamily === 'string' && parsed.fontFamily ? parsed.fontFamily : DEFAULT_TERMINAL_SETTINGS.fontFamily,
      fontSize,
      cursorStyle,
      cursorBlink: typeof parsed.cursorBlink === 'boolean' ? parsed.cursorBlink : true,
    };
  } catch {
    return { ...DEFAULT_TERMINAL_SETTINGS };
  }
}

export function saveTerminalSettings(settings: TerminalSettings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota errors
  }
}
