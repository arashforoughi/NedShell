import type { CredentialMeta, Folder, Session } from '../types';

export type ExportFormat = 'xlsx' | 'ssh_config' | 'ansible' | 'csv' | 'json' | 'markdown';

export interface ExportFormatMeta {
  id: ExportFormat;
  label: string;
  filename: string;
  mimeType: string;
  description: string;
  isBinary?: boolean;
}

export const EXPORT_FORMATS: ExportFormatMeta[] = [
  {
    id: 'xlsx',
    label: 'Excel (.xlsx)',
    filename: 'nedshell-sessions.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    description: 'Styled workbook grouped by folder with auto-sized columns',
    isBinary: true,
  },
  {
    id: 'ssh_config',
    label: 'SSH Config',
    filename: 'nedshell_ssh_config',
    mimeType: 'text/plain;charset=utf-8',
    description: 'OpenSSH ~/.ssh/config Host blocks divided by folder comments',
  },
  {
    id: 'ansible',
    label: 'Ansible Inventory',
    filename: 'hosts.ini',
    mimeType: 'text/plain;charset=utf-8',
    description: 'INI inventory grouped by folder with host, port & ProxyJump args',
  },
  {
    id: 'csv',
    label: 'CSV (.csv)',
    filename: 'nedshell-sessions.csv',
    mimeType: 'text/csv;charset=utf-8',
    description: 'UTF-8 spreadsheet compatible with Excel, Sheets & CLI scripts',
  },
  {
    id: 'json',
    label: 'JSON (.json)',
    filename: 'nedshell-sessions.json',
    mimeType: 'application/json;charset=utf-8',
    description: 'Structured inventory grouped by folder (no secrets included)',
  },
  {
    id: 'markdown',
    label: 'Markdown (.md)',
    filename: 'nedshell-servers.md',
    mimeType: 'text/markdown;charset=utf-8',
    description: 'Documentation tables sectioned by folder for Obsidian & Git',
  },
];

export interface ExportOptions {
  sessions: Session[];
  allSessions: Session[];
  folders: Folder[];
  credentials: CredentialMeta[];
}

export interface ExportArtifact {
  filename: string;
  mimeType: string;
  previewText: string;
  blobData: BlobPart;
  hostCount: number;
}

export interface FolderSessionGroup {
  folderKey: string;
  folderLabel: string;
  sessions: Session[];
}

function escapeXml(val: string): string {
  return val
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function colIndexToLetter(idx: number): string {
  let n = idx + 1;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    crc = CRC_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function buildStoredZip(files: { name: string; data: Uint8Array }[]): Uint8Array {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const file of files) {
    const nameBytes = encoder.encode(file.name);
    const checksum = crc32(file.data);
    const size = file.data.length;

    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lView = new DataView(localHeader.buffer);
    lView.setUint32(0, 0x04034b50, true);
    lView.setUint16(4, 20, true);
    lView.setUint16(6, 0x0800, true);
    lView.setUint16(8, 0, true);
    lView.setUint16(10, 0, true);
    lView.setUint16(12, 0x21, true);
    lView.setUint32(14, checksum, true);
    lView.setUint32(18, size, true);
    lView.setUint32(22, size, true);
    lView.setUint16(26, nameBytes.length, true);
    lView.setUint16(28, 0, true);
    localHeader.set(nameBytes, 30);

    localParts.push(localHeader, file.data);

    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cView = new DataView(centralHeader.buffer);
    cView.setUint32(0, 0x02014b50, true);
    cView.setUint16(4, 20, true);
    cView.setUint16(6, 20, true);
    cView.setUint16(8, 0x0800, true);
    cView.setUint16(10, 0, true);
    cView.setUint16(12, 0, true);
    cView.setUint16(14, 0x21, true);
    cView.setUint32(16, checksum, true);
    cView.setUint32(20, size, true);
    cView.setUint32(24, size, true);
    cView.setUint16(28, nameBytes.length, true);
    cView.setUint16(30, 0, true);
    cView.setUint16(32, 0, true);
    cView.setUint16(34, 0, true);
    cView.setUint16(36, 0, true);
    cView.setUint32(38, 0, true);
    cView.setUint32(42, offset, true);
    centralHeader.set(nameBytes, 46);

    centralParts.push(centralHeader);
    offset += localHeader.length + size;
  }

  const centralSize = centralParts.reduce((sum, p) => sum + p.length, 0);
  const eocd = new Uint8Array(22);
  const eView = new DataView(eocd.buffer);
  eView.setUint32(0, 0x06054b50, true);
  eView.setUint16(4, 0, true);
  eView.setUint16(6, 0, true);
  eView.setUint16(8, files.length, true);
  eView.setUint16(10, files.length, true);
  eView.setUint32(12, centralSize, true);
  eView.setUint32(16, offset, true);
  eView.setUint16(20, 0, true);

  const totalLen = offset + centralSize + eocd.length;
  const out = new Uint8Array(totalLen);
  let cursor = 0;
  for (const part of localParts) {
    out.set(part, cursor);
    cursor += part.length;
  }
  for (const part of centralParts) {
    out.set(part, cursor);
    cursor += part.length;
  }
  out.set(eocd, cursor);
  return out;
}

function buildXlsxBytes(headers: string[], rows: string[][]): Uint8Array {
  const encoder = new TextEncoder();
  const allRows = [headers, ...rows];

  const colWidths = headers.map((h, colIdx) => {
    let maxLen = h.length;
    for (const r of rows) {
      const cellLen = (r[colIdx] || '').length;
      if (cellLen > maxLen) maxLen = cellLen;
    }
    return Math.min(Math.max(maxLen + 4, 12), 48);
  });

  const colsXml = colWidths
    .map((w, idx) => `<col min="${idx + 1}" max="${idx + 1}" width="${w}" customWidth="1"/>`)
    .join('');

  const sheetRowsXml = allRows
    .map((row, rIdx) => {
      const rowNum = rIdx + 1;
      const styleIdx = rIdx === 0 ? 1 : 0;
      const cellsXml = row
        .map((val, cIdx) => {
          const ref = `${colIndexToLetter(cIdx)}${rowNum}`;
          return `<c r="${ref}" t="inlineStr" s="${styleIdx}"><is><t xml:space="preserve">${escapeXml(
            val ?? ''
          )}</t></is></c>`;
        })
        .join('');
      return `<row r="${rowNum}"${rIdx === 0 ? ' ht="22" customHeight="1"' : ''}>${cellsXml}</row>`;
    })
    .join('');

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
</Types>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    <sheet name="NedShell Sessions" sheetId="1" r:id="rId1"/>
  </sheets>
</workbook>`;

  const workbookRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="2">
    <font><sz val="11"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
  </fonts>
  <fills count="3">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF1E293B"/><bgColor indexed="64"/></patternFill></fill>
  </fills>
  <borders count="2">
    <border><left/><right/><top/><bottom/><diagonal/></border>
    <border>
      <left style="thin"><color rgb="FFCBD5E1"/></left>
      <right style="thin"><color rgb="FFCBD5E1"/></right>
      <top style="thin"><color rgb="FFCBD5E1"/></top>
      <bottom style="thin"><color rgb="FFCBD5E1"/></bottom>
      <diagonal/>
    </border>
  </borders>
  <cellStyleXfs count="1">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>
  </cellStyleXfs>
  <cellXfs count="2">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1"/>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/>
  </cellXfs>
</styleSheet>`;

  const sheet1Xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetViews>
    <sheetView workbookViewId="0">
      <pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>
    </sheetView>
  </sheetViews>
  <cols>${colsXml}</cols>
  <sheetData>${sheetRowsXml}</sheetData>
</worksheet>`;

  return buildStoredZip([
    { name: '[Content_Types].xml', data: encoder.encode(contentTypesXml) },
    { name: '_rels/.rels', data: encoder.encode(rootRelsXml) },
    { name: 'xl/workbook.xml', data: encoder.encode(workbookXml) },
    { name: 'xl/_rels/workbook.xml.rels', data: encoder.encode(workbookRelsXml) },
    { name: 'xl/styles.xml', data: encoder.encode(stylesXml) },
    { name: 'xl/worksheets/sheet1.xml', data: encoder.encode(sheet1Xml) },
  ]);
}

function sanitizeSshAlias(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/\s+/g, '-')
    .replace(/[^a-zA-Z0-9._-]/g, '');
  return cleaned || 'host';
}

function sanitizeIniGroup(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned || 'general';
}

function escapeCsvCell(val: string): string {
  if (/[",\r\n]/.test(val)) {
    return `"${val.replace(/"/g, '""')}"`;
  }
  return val;
}

export function formatTagLabel(tag: string): string {
  const idx = tag.indexOf(':');
  return idx > 0 ? tag.slice(idx + 1) : tag;
}

export function resolveFolderPath(folderId: string | undefined, folderMap: Map<string, Folder>): string {
  const trimmed = (folderId || '').trim();
  if (!trimmed || trimmed.toLowerCase() === 'general') return '';

  // If folderId matches an explicit Folder entity ID, walk its parent chain
  if (folderMap.has(trimmed)) {
    const parts: string[] = [];
    const seen = new Set<string>();
    let cur = folderMap.get(trimmed);
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id);
      parts.unshift(cur.name);
      cur = cur.parent_id ? folderMap.get(cur.parent_id) : undefined;
    }
    const resolved = parts.join('/');
    return resolved.toLowerCase() === 'general' ? '' : resolved;
  }

  // Otherwise folder_id is already stored as the folder path/name (e.g. "TRADINGTERMINAL/EC2")
  return trimmed;
}

export function groupSessionsByFolder(sessions: Session[], folders: Folder[]): FolderSessionGroup[] {
  const folderMap = new Map<string, Folder>();
  folders.forEach((f) => folderMap.set(f.id, f));

  const map = new Map<string, FolderSessionGroup>();
  for (const s of sessions) {
    const path = resolveFolderPath(s.folder_id, folderMap);
    const key = path || '__general__';
    const label = path || 'General';
    let group = map.get(key);
    if (!group) {
      group = { folderKey: key, folderLabel: label, sessions: [] };
      map.set(key, group);
    }
    group.sessions.push(s);
  }

  return Array.from(map.values()).sort((a, b) => {
    if (a.folderKey === '__general__') return -1;
    if (b.folderKey === '__general__') return 1;
    return a.folderLabel.localeCompare(b.folderLabel);
  });
}

export function exportSessions(format: ExportFormat, options: ExportOptions): ExportArtifact {
  const { sessions, allSessions, folders, credentials } = options;

  const folderMap = new Map<string, Folder>();
  folders.forEach((f) => folderMap.set(f.id, f));

  const getFolderPath = (folderId?: string): string => resolveFolderPath(folderId, folderMap);

  const credMap = new Map<string, CredentialMeta>();
  credentials.forEach((c) => credMap.set(c.id, c));

  const sessionById = new Map<string, Session>();
  allSessions.forEach((s) => sessionById.set(s.id, s));

  const aliasById = new Map<string, string>();
  const usedAliases = new Set<string>();
  for (const s of allSessions) {
    const base = sanitizeSshAlias(s.name || s.host);
    let candidate = base;
    let counter = 2;
    while (usedAliases.has(candidate.toLowerCase())) {
      candidate = `${base}-${counter++}`;
    }
    usedAliases.add(candidate.toLowerCase());
    aliasById.set(s.id, candidate);
  }

  const getJumpNames = (s: Session): string[] =>
    (s.jump_host_ids || [])
      .map((id) => sessionById.get(id)?.name || sessionById.get(id)?.host || '')
      .filter(Boolean);

  const getJumpAliases = (s: Session): string[] =>
    (s.jump_host_ids || [])
      .map((id) => aliasById.get(id) || '')
      .filter(Boolean);

  const groupedAll = groupSessionsByFolder(sessions, folders);
  const orderedSessions = groupedAll.flatMap((g) => g.sessions);

  const headers = [
    'Folder',
    'Name',
    'Environment',
    'Protocol',
    'Host',
    'Port',
    'Username',
    'Credential',
    'Jump Hosts',
    'Agent Forward',
    'Tags',
    'Favorite',
  ];

  const tableRows = orderedSessions.map((s) => {
    const cred = s.credential_id ? credMap.get(s.credential_id) : undefined;
    const protocol = (s.protocol || 'ssh').toUpperCase();
    const defaultPort = protocol === 'RDP' ? 3389 : protocol === 'VNC' ? 5900 : 22;
    return [
      getFolderPath(s.folder_id) || 'General',
      s.name || s.host,
      s.environment || '',
      protocol,
      s.host,
      String(s.port || defaultPort),
      s.username || '',
      cred ? `${cred.name} (${cred.type})` : '',
      getJumpNames(s).join(' -> '),
      s.agent_forward ? 'Yes' : 'No',
      (s.tags || []).map(formatTagLabel).join(', '),
      s.favorite ? 'Yes' : 'No',
    ];
  });

  const meta = EXPORT_FORMATS.find((f) => f.id === format)!;

  if (format === 'xlsx') {
    const bytes = buildXlsxBytes(headers, tableRows);
    const previewLines = [
      `# Excel Workbook (.xlsx) — ${orderedSessions.length} server(s) across ${groupedAll.length} folder(s)`,
      headers.join(' | '),
      '-'.repeat(84),
      ...tableRows.slice(0, 18).map((r) => r.join(' | ')),
      ...(tableRows.length > 18 ? [`... (${tableRows.length - 18} more rows)`] : []),
    ];
    return {
      filename: meta.filename,
      mimeType: meta.mimeType,
      previewText: previewLines.join('\n'),
      blobData: bytes as unknown as BlobPart,
      hostCount: orderedSessions.length,
    };
  }

  if (format === 'csv') {
    const csvLines = [
      headers.map(escapeCsvCell).join(','),
      ...tableRows.map((row) => row.map(escapeCsvCell).join(',')),
    ];
    const text = csvLines.join('\r\n') + '\r\n';
    return {
      filename: meta.filename,
      mimeType: meta.mimeType,
      previewText: text,
      blobData: '\uFEFF' + text,
      hostCount: orderedSessions.length,
    };
  }

  if (format === 'ssh_config') {
    const sshSessions = orderedSessions.filter((s) => (s.protocol || 'ssh') === 'ssh');
    const sshGroups = groupSessionsByFolder(sshSessions, folders);
    const blocks: string[] = [
      `# Generated by NedShell on ${new Date().toISOString()}`,
      `# Exported ${sshSessions.length} SSH host(s)`,
      '',
    ];

    for (const group of sshGroups) {
      blocks.push('# ============================================================================');
      blocks.push(`# Folder: ${group.folderLabel}`);
      blocks.push('# ============================================================================');
      blocks.push('');

      for (const s of group.sessions) {
        const alias = aliasById.get(s.id) || sanitizeSshAlias(s.name || s.host);
        const metaComments: string[] = [];
        if (s.name && s.name !== alias) metaComments.push(s.name);
        if (s.environment) metaComments.push(`env=${s.environment}`);
        const cleanTags = (s.tags || []).map(formatTagLabel);
        if (cleanTags.length > 0) metaComments.push(`tags=${cleanTags.join(',')}`);

        if (metaComments.length > 0) {
          blocks.push(`# ${metaComments.join(' | ')}`);
        }
        blocks.push(`Host ${alias}`);
        blocks.push(`    HostName ${s.host}`);
        if (s.username) blocks.push(`    User ${s.username}`);
        if (s.port && s.port !== 22) blocks.push(`    Port ${s.port}`);
        const jumps = getJumpAliases(s);
        if (jumps.length > 0) {
          blocks.push(`    ProxyJump ${jumps.join(',')}`);
        }
        if (s.agent_forward) {
          blocks.push('    ForwardAgent yes');
        }
        blocks.push('');
      }
    }

    const text = blocks.join('\n');
    return {
      filename: meta.filename,
      mimeType: meta.mimeType,
      previewText: text,
      blobData: text,
      hostCount: sshSessions.length,
    };
  }

  if (format === 'ansible') {
    const sshSessions = orderedSessions.filter((s) => (s.protocol || 'ssh') === 'ssh');
    const sshGroups = groupSessionsByFolder(sshSessions, folders);

    const lines: string[] = [
      `# Generated by NedShell on ${new Date().toISOString()}`,
      `# Ansible inventory (${sshSessions.length} SSH host(s))`,
      '',
    ];

    for (const group of sshGroups) {
      const iniGroup = sanitizeIniGroup(group.folderLabel);
      lines.push('# ----------------------------------------------------------------------------');
      lines.push(`# Folder: ${group.folderLabel}`);
      lines.push('# ----------------------------------------------------------------------------');
      lines.push(`[${iniGroup}]`);

      for (const s of group.sessions) {
        const alias = aliasById.get(s.id) || sanitizeSshAlias(s.name || s.host);
        const vars: string[] = [`ansible_host=${s.host}`];
        if (s.port && s.port !== 22) vars.push(`ansible_port=${s.port}`);
        if (s.username) vars.push(`ansible_user=${s.username}`);

        const jumpSpecs = (s.jump_host_ids || [])
          .map((id) => sessionById.get(id))
          .filter((j): j is Session => Boolean(j))
          .map((j) => {
            const userPrefix = j.username ? `${j.username}@` : '';
            const portSuffix = j.port && j.port !== 22 ? `:${j.port}` : '';
            return `${userPrefix}${j.host}${portSuffix}`;
          });
        if (jumpSpecs.length > 0) {
          vars.push(`ansible_ssh_common_args='-o ProxyJump=${jumpSpecs.join(',')}'`);
        }

        lines.push(`${alias} ${vars.join(' ')}`);
      }
      lines.push('');
    }

    const text = lines.join('\n');
    return {
      filename: meta.filename,
      mimeType: meta.mimeType,
      previewText: text,
      blobData: text,
      hostCount: sshSessions.length,
    };
  }

  if (format === 'markdown') {
    const mdEscape = (v: string) => (v || '—').replace(/\|/g, '\\|');
    const cols = ['Name', 'Env', 'Protocol', 'Endpoint', 'User', 'Jump Host', 'Tags'];
    const mdLines = [
      `# NedShell Server Inventory`,
      '',
      `Exported on ${new Date().toISOString()} (${orderedSessions.length} server(s))`,
      '',
    ];

    for (const group of groupedAll) {
      mdLines.push(`## ${group.folderLabel}`);
      mdLines.push('');
      mdLines.push(`| ${cols.join(' | ')} |`);
      mdLines.push(`| ${cols.map(() => '---').join(' | ')} |`);

      for (const s of group.sessions) {
        const proto = (s.protocol || 'ssh').toUpperCase();
        const defPort = proto === 'RDP' ? 3389 : proto === 'VNC' ? 5900 : 22;
        const port = s.port || defPort;
        const endpoint = `${s.host}:${port}`;
        const row = [
          mdEscape(s.name || s.host),
          mdEscape(s.environment || ''),
          proto,
          `\`${endpoint}\``,
          mdEscape(s.username || ''),
          mdEscape(getJumpNames(s).join(' → ')),
          mdEscape((s.tags || []).map(formatTagLabel).join(', ')),
        ];
        mdLines.push(`| ${row.join(' | ')} |`);
      }
      mdLines.push('');
    }

    const text = mdLines.join('\n');
    return {
      filename: meta.filename,
      mimeType: meta.mimeType,
      previewText: text,
      blobData: text,
      hostCount: orderedSessions.length,
    };
  }

  // JSON format grouped by folder
  const payload = {
    exported_at: new Date().toISOString(),
    generator: 'NedShell',
    total_servers: orderedSessions.length,
    folders: groupedAll.map((group) => ({
      folder: group.folderLabel,
      count: group.sessions.length,
      servers: group.sessions.map((s) => {
        const cred = s.credential_id ? credMap.get(s.credential_id) : undefined;
        return {
          name: s.name,
          environment: s.environment || null,
          protocol: s.protocol || 'ssh',
          host: s.host,
          port: s.port,
          username: s.username || null,
          credential: cred ? { name: cred.name, type: cred.type } : null,
          jump_hosts: getJumpNames(s),
          agent_forward: Boolean(s.agent_forward),
          tags: (s.tags || []).map(formatTagLabel),
          favorite: Boolean(s.favorite),
        };
      }),
    })),
  };
  const jsonText = JSON.stringify(payload, null, 2) + '\n';
  return {
    filename: meta.filename,
    mimeType: meta.mimeType,
    previewText: jsonText,
    blobData: jsonText,
    hostCount: orderedSessions.length,
  };
}

export function downloadExportArtifact(artifact: ExportArtifact): void {
  const blob = new Blob([artifact.blobData], { type: artifact.mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = artifact.filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
