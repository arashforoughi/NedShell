import type { Session } from './types';

export type TagColorId =
  | 'indigo'
  | 'cyan'
  | 'emerald'
  | 'amber'
  | 'rose'
  | 'violet'
  | 'orange'
  | 'slate';

export interface TagColorOption {
  id: TagColorId;
  label: string;
  swatchClass: string;
  badgeClass: string;
  tabFocusedClass: string;
  tabUnfocusedClass: string;
  tabIconClass: string;
}

export interface ParsedSessionTag {
  raw: string;
  label: string;
  color: TagColorId;
  badgeClass: string;
}

export const TAG_COLOR_PALETTE: TagColorOption[] = [
  {
    id: 'indigo',
    label: 'Indigo',
    swatchClass: 'bg-indigo-400',
    badgeClass: 'border-indigo-500/40 bg-indigo-500/15 text-indigo-300',
    tabFocusedClass: 'border-indigo-400/80 bg-indigo-500/25 text-indigo-100',
    tabUnfocusedClass: 'border-indigo-500/35 bg-indigo-500/10 text-indigo-200/90 hover:bg-indigo-500/15 hover:text-white',
    tabIconClass: 'text-indigo-400',
  },
  {
    id: 'cyan',
    label: 'Cyan',
    swatchClass: 'bg-cyan-400',
    badgeClass: 'border-cyan-500/40 bg-cyan-500/15 text-cyan-300',
    tabFocusedClass: 'border-cyan-400/80 bg-cyan-500/20 text-cyan-100',
    tabUnfocusedClass: 'border-cyan-500/35 bg-cyan-500/10 text-cyan-200/90 hover:bg-cyan-500/15 hover:text-white',
    tabIconClass: 'text-cyan-400',
  },
  {
    id: 'emerald',
    label: 'Emerald',
    swatchClass: 'bg-emerald-400',
    badgeClass: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300',
    tabFocusedClass: 'border-emerald-400/80 bg-emerald-500/20 text-emerald-100',
    tabUnfocusedClass: 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200/90 hover:bg-emerald-500/15 hover:text-white',
    tabIconClass: 'text-emerald-400',
  },
  {
    id: 'amber',
    label: 'Amber',
    swatchClass: 'bg-amber-400',
    badgeClass: 'border-amber-500/40 bg-amber-500/15 text-amber-300',
    tabFocusedClass: 'border-amber-400/80 bg-amber-500/20 text-amber-100',
    tabUnfocusedClass: 'border-amber-500/35 bg-amber-500/10 text-amber-200/90 hover:bg-amber-500/15 hover:text-white',
    tabIconClass: 'text-amber-400',
  },
  {
    id: 'rose',
    label: 'Rose',
    swatchClass: 'bg-rose-400',
    badgeClass: 'border-rose-500/40 bg-rose-500/15 text-rose-300',
    tabFocusedClass: 'border-rose-400/80 bg-rose-500/20 text-rose-100',
    tabUnfocusedClass: 'border-rose-500/35 bg-rose-500/10 text-rose-200/90 hover:bg-rose-500/15 hover:text-white',
    tabIconClass: 'text-rose-400',
  },
  {
    id: 'violet',
    label: 'Violet',
    swatchClass: 'bg-violet-400',
    badgeClass: 'border-violet-500/40 bg-violet-500/15 text-violet-300',
    tabFocusedClass: 'border-violet-400/80 bg-violet-500/20 text-violet-100',
    tabUnfocusedClass: 'border-violet-500/35 bg-violet-500/10 text-violet-200/90 hover:bg-violet-500/15 hover:text-white',
    tabIconClass: 'text-violet-400',
  },
  {
    id: 'orange',
    label: 'Orange',
    swatchClass: 'bg-orange-400',
    badgeClass: 'border-orange-500/40 bg-orange-500/15 text-orange-300',
    tabFocusedClass: 'border-orange-400/80 bg-orange-500/20 text-orange-100',
    tabUnfocusedClass: 'border-orange-500/35 bg-orange-500/10 text-orange-200/90 hover:bg-orange-500/15 hover:text-white',
    tabIconClass: 'text-orange-400',
  },
  {
    id: 'slate',
    label: 'Slate',
    swatchClass: 'bg-slate-400',
    badgeClass: 'border-slate-600/60 bg-slate-800/80 text-slate-300',
    tabFocusedClass: 'border-slate-400/70 bg-slate-700/60 text-white',
    tabUnfocusedClass: 'border-slate-600/45 bg-slate-800/50 text-slate-200 hover:bg-slate-800/80 hover:text-white',
    tabIconClass: 'text-slate-300',
  },
];

const COLOR_MAP = new Map<TagColorId, TagColorOption>(
  TAG_COLOR_PALETTE.map((c) => [c.id, c])
);

export function serializeSessionTag(label: string, color: TagColorId): string {
  return `${color}:${label.trim()}`;
}

export function parseSessionTag(raw: string): ParsedSessionTag {
  const trimmed = raw.trim();
  const colonIdx = trimmed.indexOf(':');
  if (colonIdx > 0) {
    const prefix = trimmed.slice(0, colonIdx).toLowerCase() as TagColorId;
    const opt = COLOR_MAP.get(prefix);
    const label = trimmed.slice(colonIdx + 1).trim();
    if (opt && label) {
      return { raw: trimmed, label, color: opt.id, badgeClass: opt.badgeClass };
    }
  }
  const fallback = COLOR_MAP.get('indigo')!;
  return {
    raw: trimmed,
    label: trimmed,
    color: fallback.id,
    badgeClass: fallback.badgeClass,
  };
}

export function parseSessionTags(tags?: string[]): ParsedSessionTag[] {
  if (!Array.isArray(tags)) return [];
  return tags
    .map((t) => (typeof t === 'string' ? t.trim() : ''))
    .filter(Boolean)
    .map(parseSessionTag);
}

export function resolveSessionTabTheme(
  session: Pick<Session, 'tags'>
): TagColorOption | null {
  const tags = parseSessionTags(session.tags);
  if (tags.length > 0) {
    return COLOR_MAP.get(tags[0].color) ?? null;
  }
  return null;
}
