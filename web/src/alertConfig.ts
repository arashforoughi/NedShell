export interface AlertSettings {
  enabled: boolean;
  bellEnabled: boolean;
  patternEnabled: boolean;
  patterns: string[];
}

const ALERT_SETTINGS_KEY = 'nedshell_output_alerts_v1';

export const DEFAULT_ALERT_SETTINGS: AlertSettings = {
  enabled: true,
  bellEnabled: true,
  patternEnabled: true,
  patterns: ['ERROR', 'FATAL', 'OOMKilled', 'panic', 'Failed', 'Segmentation fault'],
};

export function loadAlertSettings(): AlertSettings {
  try {
    const raw = localStorage.getItem(ALERT_SETTINGS_KEY);
    if (!raw) return DEFAULT_ALERT_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<AlertSettings>;
    return {
      enabled: typeof parsed.enabled === 'boolean' ? parsed.enabled : DEFAULT_ALERT_SETTINGS.enabled,
      bellEnabled:
        typeof parsed.bellEnabled === 'boolean'
          ? parsed.bellEnabled
          : DEFAULT_ALERT_SETTINGS.bellEnabled,
      patternEnabled:
        typeof parsed.patternEnabled === 'boolean'
          ? parsed.patternEnabled
          : DEFAULT_ALERT_SETTINGS.patternEnabled,
      patterns: Array.isArray(parsed.patterns)
        ? parsed.patterns.map((s) => String(s).trim()).filter(Boolean)
        : DEFAULT_ALERT_SETTINGS.patterns,
    };
  } catch {
    return DEFAULT_ALERT_SETTINGS;
  }
}

export function saveAlertSettings(next: AlertSettings): void {
  try {
    localStorage.setItem(ALERT_SETTINGS_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors
  }
}

// Strip ANSI CSI / OSC escape sequences for clean keyword matching on terminal stream
export function stripAnsiForMatch(input: string): string {
  return input
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '')
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')
    .replace(/\x1b[@-Z\\-_]/g, '');
}
