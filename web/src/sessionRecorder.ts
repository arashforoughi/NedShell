export type AsciicastEvent = [number, 'o', string];

// Strip ANSI/CSI/OSC escape sequences for clean .log plain-text transcripts
export function stripAnsi(input: string): string {
  return input
    // OSC sequences: ESC ] ... BEL or ESC \
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '')
    // CSI sequences: ESC [ ... final byte
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')
    // Two-byte ESC sequences
    .replace(/\x1b[@-Z\\-_]/g, '')
    // Normalize CRLF to LF
    .replace(/\r\n/g, '\n');
}

export function formatDuration(totalSeconds: number): string {
  const sec = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(sec / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  const rem = sec % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return hrs > 0 ? `${pad(hrs)}:${pad(mins)}:${pad(rem)}` : `${pad(mins)}:${pad(rem)}`;
}

function sanitizeFilename(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || 'nedshell-session';
}

function fileTimestamp(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-` +
    `${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
  );
}

function triggerDownload(content: string, mimeType: string, filename: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export class SessionRecorder {
  public isRecording = false;
  public startedAtMs: number | null = null;
  private startedAtUnix = 0;
  private cols = 80;
  private rows = 24;
  private title = 'NedShell Session';
  private subtitle = '';
  private events: AsciicastEvent[] = [];

  public start(cols: number, rows: number, title: string, subtitle: string): void {
    this.cols = cols > 0 ? cols : 80;
    this.rows = rows > 0 ? rows : 24;
    this.title = title || 'NedShell Session';
    this.subtitle = subtitle || '';
    this.events = [];
    this.startedAtMs = performance.now();
    this.startedAtUnix = Math.floor(Date.now() / 1000);
    this.isRecording = true;
  }

  public stop(): void {
    this.isRecording = false;
  }

  public recordOutput(chunk: string): void {
    if (!this.isRecording || this.startedAtMs === null || !chunk) {
      return;
    }
    const elapsed = Math.max(0, (performance.now() - this.startedAtMs) / 1000);
    this.events.push([Number(elapsed.toFixed(6)), 'o', chunk]);
  }

  public hasData(): boolean {
    return this.events.length > 0;
  }

  public toCast(): string {
    const header = JSON.stringify({
      version: 2,
      width: this.cols,
      height: this.rows,
      timestamp: this.startedAtUnix || Math.floor(Date.now() / 1000),
      title: this.subtitle ? `${this.title} (${this.subtitle})` : this.title,
      env: {
        TERM: 'xterm-256color',
      },
    });
    const lines = [header, ...this.events.map((ev) => JSON.stringify(ev))];
    return lines.join('\n') + '\n';
  }

  public toPlainLog(): string {
    const iso = new Date((this.startedAtUnix || Math.floor(Date.now() / 1000)) * 1000).toISOString();
    const banner = [
      `# NedShell Session Transcript`,
      `# Host: ${this.title}${this.subtitle ? ` (${this.subtitle})` : ''}`,
      `# Recorded: ${iso}`,
      `# ------------------------------------------------------------`,
      '',
    ].join('\n');
    const raw = this.events.map((ev) => ev[2]).join('');
    return banner + stripAnsi(raw);
  }

  public downloadCast(): void {
    const base = sanitizeFilename(this.title);
    triggerDownload(this.toCast(), 'application/x-asciicast', `${base}-${fileTimestamp()}.cast`);
  }

  public downloadLog(): void {
    const base = sanitizeFilename(this.title);
    triggerDownload(this.toPlainLog(), 'text/plain;charset=utf-8', `${base}-${fileTimestamp()}.log`);
  }
}
