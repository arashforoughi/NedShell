export interface SnippetVarSpec {
  name: string;
  defaultValue: string;
}

const VAR_HISTORY_KEY = 'nedshell_snippet_var_history';
const VAR_REGEX = /\{\{\s*([a-zA-Z0-9_.-]+)(?::([^}]*))?\s*\}\}/g;

export function loadSavedSnippetVars(): Record<string, string> {
  try {
    const raw = localStorage.getItem(VAR_HISTORY_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : {};
  } catch {
    return {};
  }
}

export function saveSnippetVars(values: Record<string, string>): void {
  try {
    const existing = loadSavedSnippetVars();
    const merged = { ...existing, ...values };
    localStorage.setItem(VAR_HISTORY_KEY, JSON.stringify(merged));
  } catch {
    // Ignore storage quota errors
  }
}

export function extractSnippetVars(command: string): SnippetVarSpec[] {
  const seen = new Map<string, SnippetVarSpec>();
  const history = loadSavedSnippetVars();
  let match: RegExpExecArray | null;
  VAR_REGEX.lastIndex = 0;

  while ((match = VAR_REGEX.exec(command)) !== null) {
    const name = match[1];
    const explicitDefault = match[2] !== undefined ? match[2] : '';
    if (!seen.has(name)) {
      seen.set(name, {
        name,
        defaultValue: explicitDefault !== '' ? explicitDefault : history[name] ?? '',
      });
    } else if (explicitDefault !== '') {
      const prev = seen.get(name)!;
      if (prev.defaultValue === '') {
        prev.defaultValue = explicitDefault;
      }
    }
  }

  return Array.from(seen.values());
}

export function interpolateSnippet(command: string, values: Record<string, string>): string {
  VAR_REGEX.lastIndex = 0;
  return command.replace(VAR_REGEX, (_full, name: string, fallback?: string) => {
    const val = values[name];
    if (val !== undefined && val !== '') return val;
    return fallback ?? '';
  });
}
