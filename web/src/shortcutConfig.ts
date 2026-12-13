export type ShortcutActionId =
  | 'nextTab'
  | 'prevTab'
  | 'newTab'
  | 'closeTab'
  | 'commandPalette'
  | 'toggleSidebar'
  | 'toggleBroadcast'
  | 'shortcutsModal'
  | 'terminalSearch'
  | 'terminalCopy'
  | 'terminalPaste'
  | 'fontZoomIn'
  | 'fontZoomOut'
  | 'fontZoomReset';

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
    ctrl: false,
    shift: false,
    alt: true,
    meta: false,
    code: 'KeyT',
    label: 'Alt + T',
  },
  closeTab: {
    ctrl: false,
    shift: false,
    alt: true,
    meta: false,
    code: 'KeyW',
    label: 'Alt + W',
  },
  commandPalette: {
    ctrl: true,
    shift: false,
    alt: false,
    meta: false,
    code: 'KeyK',
    label: 'Ctrl + K',
  },
  toggleSidebar: {
    ctrl: true,
    shift: false,
    alt: false,
    meta: false,
    code: 'KeyB',
    label: 'Ctrl + B',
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
    id: 'fontZoomIn',
    category: 'Terminal',
    title: 'Increase Terminal Font Size',
    description: 'Zoom terminal font larger without zooming the browser window',
  },
  {
    id: 'fontZoomOut',
    category: 'Terminal',
    title: 'Decrease Terminal Font Size',
    description: 'Zoom terminal font smaller without zooming the browser window',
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
  if (e.code !== binding.code) return false;
  if (e.shiftKey !== binding.shift) return false;
  if (e.altKey !== binding.alt) return false;

  // Allow Cmd+Key on macOS to match Ctrl+Key defaults when Meta isn't explicitly required,
  // except for Tab so macOS Cmd+Tab OS app switcher is never hijacked.
  if (binding.ctrl && !binding.meta && binding.code !== 'Tab' && binding.code !== 'Backquote') {
    return (e.ctrlKey || e.metaKey) && !(e.ctrlKey && e.metaKey);
  }
  return e.ctrlKey === binding.ctrl && e.metaKey === binding.meta;
}

export function loadShortcuts(): ShortcutMap {
  try {
    const raw = localStorage.getItem(SHORTCUTS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SHORTCUTS };
    const parsed = JSON.parse(raw) as Partial<Record<ShortcutActionId, ShortcutBinding>>;
    const merged: ShortcutMap = { ...DEFAULT_SHORTCUTS };
    for (const key of Object.keys(DEFAULT_SHORTCUTS) as ShortcutActionId[]) {
      const candidate = parsed[key];
      if (
        candidate &&
        typeof candidate.code === 'string' &&
        typeof candidate.ctrl === 'boolean' &&
        typeof candidate.shift === 'boolean' &&
        typeof candidate.alt === 'boolean' &&
        typeof candidate.meta === 'boolean'
      ) {
        merged[key] = {
          ...candidate,
          label: candidate.label || buildBindingLabel(candidate),
        };
      }
    }
    if (!localStorage.getItem('nedshell_ctrl_tab_restored_v1')) {
      localStorage.setItem('nedshell_ctrl_tab_restored_v1', '1');
      let migrated = false;
      if (merged.nextTab.code === 'Backquote' && merged.nextTab.ctrl && !merged.nextTab.shift && !merged.nextTab.alt) {
        merged.nextTab = { ...DEFAULT_SHORTCUTS.nextTab };
        migrated = true;
      }
      if (merged.prevTab.code === 'Backquote' && merged.prevTab.ctrl && merged.prevTab.shift && !merged.prevTab.alt) {
        merged.prevTab = { ...DEFAULT_SHORTCUTS.prevTab };
        migrated = true;
      }
      if (migrated) {
        try {
          localStorage.setItem(SHORTCUTS_STORAGE_KEY, JSON.stringify(merged));
        } catch {
          // Ignore storage quota errors
        }
      }
    }
    return merged;
  } catch {
    return { ...DEFAULT_SHORTCUTS };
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
