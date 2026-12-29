export type ShortcutActionId =
  | 'nextTab'
  | 'prevTab'
  | 'newTab'
  | 'closeTab'
  | 'commandPalette'
  | 'toggleSidebar'
  | 'splitCols'
  | 'splitRows'
  | 'splitGrid'
  | 'splitSingle'
  | 'toggleFullscreen'
  | 'toggleBroadcast'
  | 'shortcutsModal'
  | 'terminalSearch'
  | 'terminalCopy'
  | 'terminalPaste'
  | 'clipboardHistory'
  | 'deleteWordBackward'
  | 'fontZoomIn'
  | 'fontZoomOut'
  | 'fontZoomReset'
  | 'appZoomIn'
  | 'appZoomOut'
  | 'appZoomReset';

export type TabJumpModifier = 'alt' | 'ctrl+alt' | 'off';

export interface ShortcutBinding {
  ctrl: boolean;
  shift: boolean;
  alt: boolean;
  meta: boolean;
  code: string;
  label: string;
}

export type ShortcutMap = Record<ShortcutActionId, ShortcutBinding>;

export interface ShortcutDefinition {
  id: ShortcutActionId;
  category: 'Tab Navigation' | 'Workspace' | 'Terminal';
  title: string;
  description: string;
}

export const SHORTCUTS_STORAGE_KEY = 'nedshell_shortcuts_v1';
export const TAB_JUMP_MOD_KEY = 'nedshell_tab_jump_mod_v1';
export const SHORTCUT_EVENT = 'nedshell-shortcuts-changed';

export const DEFAULT_SHORTCUTS: ShortcutMap = {
  nextTab: {
    ctrl: true,
    shift: false,
    alt: false,
    meta: false,
    code: 'Tab',
    label: 'Ctrl + Tab',
  },
  prevTab: {
    ctrl: true,
    shift: true,
    alt: false,
    meta: false,
    code: 'Tab',
    label: 'Ctrl + Shift + Tab',
  },
  newTab: {
    ctrl: true,
    shift: false,
    alt: false,
    meta: false,
    code: 'KeyT',
    label: 'Ctrl + T',
  },
  closeTab: {
    ctrl: true,
    shift: false,
    alt: false,
    meta: false,
    code: 'KeyW',
    label: 'Ctrl + W',
  },
  commandPalette: {
    ctrl: true,
    shift: true,
    alt: false,
    meta: false,
    code: 'KeyT',
    label: 'Ctrl + Shift + T',
  },
  splitCols: {
    ctrl: true,
    shift: true,
    alt: false,
    meta: false,
    code: 'Backslash',
    label: 'Ctrl + Shift + \\',
  },
  splitRows: {
    ctrl: true,
    shift: true,
    alt: false,
    meta: false,
    code: 'KeyE',
    label: 'Ctrl + Shift + E',
  },
  splitGrid: {
    ctrl: true,
    shift: true,
    alt: false,
    meta: false,
    code: 'KeyG',
    label: 'Ctrl + Shift + G',
  },
  splitSingle: {
    ctrl: true,
    shift: true,
    alt: false,
    meta: false,
    code: 'KeyX',
    label: 'Ctrl + Shift + X',
  },
  toggleSidebar: {
    ctrl: true,
    shift: false,
    alt: false,
    meta: false,
    code: 'Backslash',
    label: 'Ctrl + \\',
  },
  toggleFullscreen: {
    ctrl: false,
    shift: false,
    alt: false,
    meta: false,
    code: 'F11',
    label: 'F11',
  },
  toggleBroadcast: {
    ctrl: false,
    shift: false,
    alt: true,
    meta: false,
    code: 'KeyB',
    label: 'Alt + B',
  },
  shortcutsModal: {
    ctrl: true,
    shift: false,
    alt: false,
    meta: false,
    code: 'Slash',
    label: 'Ctrl + /',
  },
  terminalSearch: {
    ctrl: true,
    shift: true,
    alt: false,
    meta: false,
    code: 'KeyF',
    label: 'Ctrl + Shift + F',
  },
  terminalCopy: {
    ctrl: true,
    shift: true,
    alt: false,
    meta: false,
    code: 'KeyC',
    label: 'Ctrl + Shift + C',
  },
  terminalPaste: {
    ctrl: true,
    shift: true,
    alt: false,
    meta: false,
    code: 'KeyV',
    label: 'Ctrl + Shift + V',
  },
  clipboardHistory: {
    ctrl: false,
    shift: false,
    alt: true,
    meta: false,
    code: 'KeyV',
    label: 'Alt + V',
  },
  deleteWordBackward: {
    ctrl: false,
    shift: false,
    alt: true,
    meta: false,
    code: 'KeyW',
    label: 'Alt + W',
  },
  fontZoomIn: {
    ctrl: true,
    shift: false,
    alt: false,
    meta: false,
    code: 'Equal',
    label: 'Ctrl + +',
  },
  fontZoomOut: {
    ctrl: true,
    shift: false,
    alt: false,
    meta: false,
    code: 'Minus',
    label: 'Ctrl + -',
  },
  fontZoomReset: {
    ctrl: true,
    shift: false,
    alt: false,
    meta: false,
    code: 'Digit0',
    label: 'Ctrl + 0',
  },
  appZoomIn: {
    ctrl: true,
    shift: true,
    alt: false,
    meta: false,
    code: 'Equal',
    label: 'Ctrl + Shift + +',
  },
  appZoomOut: {
    ctrl: true,
    shift: true,
    alt: false,
    meta: false,
    code: 'Minus',
    label: 'Ctrl + Shift + -',
  },
  appZoomReset: {
    ctrl: true,
    shift: true,
    alt: false,
    meta: false,
    code: 'Digit0',
    label: 'Ctrl + Shift + 0',
  },
};

export const SHORTCUT_DEFINITIONS: ShortcutDefinition[] = [
  {
    id: 'nextTab',
    category: 'Tab Navigation',
    title: 'Next Tab',
    description: 'Cycle forward to the next open terminal or desktop tab',
  },
  {
    id: 'prevTab',
    category: 'Tab Navigation',
    title: 'Previous Tab',
    description: 'Cycle backward to the previous open tab',
  },
  {
    id: 'newTab',
    category: 'Tab Navigation',
    title: 'New Localhost Tab',
    description: 'Open a new native workstation shell tab',
  },
  {
    id: 'closeTab',
    category: 'Tab Navigation',
    title: 'Close Active Tab',
    description: 'Close the currently focused tab or pane',
  },
  {
    id: 'commandPalette',
    category: 'Workspace',
    title: 'Command Palette & Quick Connect',
    description: 'Fuzzy-search servers, snippets, layouts, or ephemeral SSH',
  },
  {
    id: 'toggleSidebar',
    category: 'Workspace',
    title: 'Toggle Sidebar',
    description: 'Show or collapse the Session Manager sidebar',
  },
  {
    id: 'splitCols',
    category: 'Workspace',
    title: 'Split Side-by-Side (Columns)',
    description: 'Toggle vertical split pane layout for open tabs',
  },
  {
    id: 'splitRows',
    category: 'Workspace',
    title: 'Split Top / Bottom (Rows)',
    description: 'Toggle horizontal stacked split pane layout for open tabs',
  },
  {
    id: 'splitGrid',
    category: 'Workspace',
    title: 'Grid Split (Multi-Pane)',
    description: 'Toggle 2x2 grid pane layout across open tabs',
  },
  {
    id: 'splitSingle',
    category: 'Workspace',
    title: 'Single Pane (Unsplit)',
    description: 'Collapse split view back to the focused pane',
  },
  {
    id: 'toggleFullscreen',
    category: 'Workspace',
    title: 'Toggle Fullscreen',
    description: 'Enter or exit fullscreen workspace mode',
  },
  {
    id: 'appZoomIn',
    category: 'Workspace',
    title: 'Zoom In Application UI',
    description: 'Scale up the entire NedShell interface (sidebars, tabs, modals & terminal)',
  },
  {
    id: 'appZoomOut',
    category: 'Workspace',
    title: 'Zoom Out Application UI',
    description: 'Scale down the entire NedShell interface',
  },
  {
    id: 'appZoomReset',
    category: 'Workspace',
    title: 'Reset Application Zoom',
    description: 'Restore 100% application interface scale',
  },
  {
    id: 'toggleBroadcast',
    category: 'Workspace',
    title: 'Toggle Broadcast Input',
    description: 'Mirror keystrokes across all live terminal panes',
  },
  {
    id: 'shortcutsModal',
    category: 'Workspace',
    title: 'Keyboard Shortcuts Panel',
    description: 'Open this shortcut reference and keybinding editor',
  },
  {
    id: 'terminalSearch',
    category: 'Terminal',
    title: 'Search Terminal Buffer',
    description: 'Find text inside the active terminal scrollback',
  },
  {
    id: 'terminalCopy',
    category: 'Terminal',
    title: 'Copy Selection',
    description: 'Copy highlighted terminal text to clipboard',
  },
  {
    id: 'terminalPaste',
    category: 'Terminal',
    title: 'Paste Clipboard',
    description: 'Paste clipboard text into the active terminal',
  },
  {
    id: 'clipboardHistory',
    category: 'Terminal',
    title: 'Clipboard History',
    description: 'Open recent clipboard entries and paste any previous item',
  },
  {
    id: 'deleteWordBackward',
    category: 'Terminal',
    title: 'Delete Word Backward',
    description: 'Delete the word before the cursor in the active terminal',
  },
  {
    id: 'fontZoomIn',
    category: 'Terminal',
    title: 'Increase Terminal Font Size',
    description: 'Zoom terminal font larger without scaling sidebars',
  },
  {
    id: 'fontZoomOut',
    category: 'Terminal',
    title: 'Decrease Terminal Font Size',
    description: 'Zoom terminal font smaller without scaling sidebars',
  },
  {
    id: 'fontZoomReset',
    category: 'Terminal',
    title: 'Reset Terminal Font Size',
    description: 'Restore default 14px terminal font size',
  },
];

const CODE_LABELS: Record<string, string> = {
  Tab: 'Tab',
  Space: 'Space',
  Enter: 'Enter',
  Backspace: 'Backspace',
  Delete: 'Delete',
  Insert: 'Insert',
  Home: 'Home',
  End: 'End',
  PageUp: 'PageUp',
  PageDown: 'PageDown',
  ArrowLeft: '←',
  ArrowRight: '→',
  ArrowUp: '↑',
  ArrowDown: '↓',
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'",
  Comma: ',',
  Period: '.',
  Slash: '/',
  Backquote: '`',
  Minus: '-',
  Equal: '=',
};

export function humanizeKeyCode(code: string, fallbackKey = ''): string {
  if (CODE_LABELS[code]) return CODE_LABELS[code];
  if (code.startsWith('Key') && code.length === 4) return code.slice(3).toUpperCase();
  if (code.startsWith('Digit') && code.length === 6) return code.slice(5);
  if (code.startsWith('Numpad')) return `Num ${code.slice(6)}`;
  if (/^F([1-9]|1[0-2])$/.test(code)) return code;
  if (fallbackKey && fallbackKey.length === 1) return fallbackKey.toUpperCase();
  return code || fallbackKey;
}

export function buildBindingLabel(b: Omit<ShortcutBinding, 'label'>, fallbackKey = ''): string {
  const parts: string[] = [];
  if (b.ctrl) parts.push('Ctrl');
  if (b.alt) parts.push('Alt');
  if (b.shift) parts.push('Shift');
  if (b.meta) parts.push('Cmd');
  parts.push(humanizeKeyCode(b.code, fallbackKey));
  return parts.join(' + ');
}

export function formatBindingFromEvent(e: KeyboardEvent): ShortcutBinding | null {
  const ignoredCodes = new Set([
    'ControlLeft',
    'ControlRight',
    'ShiftLeft',
    'ShiftRight',
    'AltLeft',
    'AltRight',
    'MetaLeft',
    'MetaRight',
    'CapsLock',
    'NumLock',
    'ScrollLock',
  ]);
  if (ignoredCodes.has(e.code)) return null;

  const base = {
    ctrl: e.ctrlKey,
    shift: e.shiftKey,
    alt: e.altKey,
    meta: e.metaKey,
    code: e.code,
  };
  return {
    ...base,
    label: buildBindingLabel(base, e.key),
  };
}

export function matchesShortcut(
  e: Pick<KeyboardEvent, 'ctrlKey' | 'shiftKey' | 'altKey' | 'metaKey' | 'code'>,
  binding: ShortcutBinding
): boolean {
  const codesMatch =
    e.code === binding.code ||
    (binding.code === 'Equal' && e.code === 'NumpadAdd') ||
    (binding.code === 'NumpadAdd' && e.code === 'Equal') ||
    (binding.code === 'Minus' && e.code === 'NumpadSubtract') ||
    (binding.code === 'NumpadSubtract' && e.code === 'Minus') ||
    (binding.code === 'Digit0' && e.code === 'Numpad0') ||
    (binding.code === 'Numpad0' && e.code === 'Digit0');
  if (!codesMatch) return false;
  if (e.shiftKey !== binding.shift) return false;
  if (e.altKey !== binding.alt) return false;

  if (binding.ctrl && !binding.meta && binding.code !== 'Tab' && binding.code !== 'Backquote') {
    return (e.ctrlKey || e.metaKey) && !(e.ctrlKey && e.metaKey);
  }
  return e.ctrlKey === binding.ctrl && e.metaKey === binding.meta;
}

export function mergeShortcutsMap(raw: unknown): ShortcutMap {
  const merged: ShortcutMap = Object.keys(DEFAULT_SHORTCUTS).reduce((acc, k) => {
    const key = k as ShortcutActionId;
    acc[key] = { ...DEFAULT_SHORTCUTS[key] };
    return acc;
  }, {} as ShortcutMap);
  if (!raw || typeof raw !== 'object') return merged;
  const src = raw as Partial<Record<ShortcutActionId, Partial<ShortcutBinding>>>;
  for (const k of Object.keys(DEFAULT_SHORTCUTS) as ShortcutActionId[]) {
    const item = src[k];
    if (item && typeof item === 'object' && typeof item.code === 'string' && item.code.trim() !== '') {
      const ctrl = Boolean(item.ctrl);
      const shift = Boolean(item.shift);
      const alt = Boolean(item.alt);
      const meta = Boolean(item.meta);
      const code = item.code.trim();
      const base: ShortcutBinding = {
        ctrl,
        shift,
        alt,
        meta,
        code,
        label: typeof item.label === 'string' && item.label.trim() ? item.label.trim() : code,
      };
      if (!item.label && true) {
        base.label = buildBindingLabel(base);
      }
      merged[k] = base;
    }
  }
  const fsBind = merged.toggleFullscreen;
  if (
    fsBind &&
    !fsBind.ctrl &&
    !fsBind.alt &&
    !fsBind.meta &&
    (/^Key[A-Z]$/.test(fsBind.code) || /^Digit[0-9]$/.test(fsBind.code))
  ) {
    merged.toggleFullscreen = { ...DEFAULT_SHORTCUTS.toggleFullscreen };
  }
  return merged;
}

export function loadShortcuts(): ShortcutMap {
  try {
    const raw = localStorage.getItem(SHORTCUTS_STORAGE_KEY);
    if (!raw) return mergeShortcutsMap(null);
    return mergeShortcutsMap(JSON.parse(raw));
  } catch {
    return mergeShortcutsMap(null);
  }
}

export function saveShortcuts(map: ShortcutMap): void {
  try {
    localStorage.setItem(SHORTCUTS_STORAGE_KEY, JSON.stringify(map));
    window.dispatchEvent(new Event(SHORTCUT_EVENT));
  } catch {
    // Ignore storage quota errors
  }
}

export function resetShortcuts(): ShortcutMap {
  const fresh = { ...DEFAULT_SHORTCUTS };
  saveShortcuts(fresh);
  return fresh;
}

export function loadTabJumpModifier(): TabJumpModifier {
  try {
    const raw = localStorage.getItem(TAB_JUMP_MOD_KEY);
    if (raw === 'alt' || raw === 'ctrl+alt' || raw === 'off') return raw;
  } catch {
    // Ignore storage errors
  }
  return 'alt';
}

export function saveTabJumpModifier(mod: TabJumpModifier): void {
  try {
    localStorage.setItem(TAB_JUMP_MOD_KEY, mod);
    window.dispatchEvent(new Event(SHORTCUT_EVENT));
  } catch {
    // Ignore storage errors
  }
}
