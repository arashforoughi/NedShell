import { useState } from 'react';
import { useEscapeKey } from '../hooks/usePanelDismiss';
import { Shield, X } from 'lucide-react';
import { api } from '../api';

interface SftpChmodModalProps {
  sessionId: string;
  remotePath: string;
  initialOctal?: string;
  onUpdated: () => void;
  onClose: () => void;
}

function parseOctalPerm(octal: string): number {
  const clean = octal.replace(/^0+/, '') || '0';
  const parsed = parseInt(clean, 8);
  return Number.isNaN(parsed) ? 0o644 : parsed & 0o777;
}

function formatOctalPerm(bits: number): string {
  return (bits & 0o777).toString(8).padStart(4, '0');
}

export function SftpChmodModal({
  sessionId,
  remotePath,
  initialOctal = '0644',
  onUpdated,
  onClose,
}: SftpChmodModalProps) {
  useEscapeKey(onClose);
  const [bits, setBits] = useState<number>(() => parseOctalPerm(initialOctal));
  const [octalInput, setOctalInput] = useState<string>(() =>
    formatOctalPerm(parseOctalPerm(initialOctal))
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const toggleBit = (mask: number) => {
    const next = bits ^ mask;
    setBits(next);
    setOctalInput(formatOctalPerm(next));
  };

  const handleOctalText = (val: string) => {
    setOctalInput(val);
    if (/^[0-7]{3,4}$/.test(val.trim())) {
      setBits(parseInt(val.trim(), 8) & 0o777);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!/^[0-7]{3,4}$/.test(octalInput.trim())) {
      setError('Enter a valid 3- or 4-digit octal permission (e.g., 0644 or 0755).');
      return;
    }
    setSaving(true);
    try {
      await api.sftpChmod(sessionId, remotePath, octalInput.trim());
      onUpdated();
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const rows: { label: string; r: number; w: number; x: number }[] = [
    { label: 'Owner', r: 0o400, w: 0o200, x: 0o100 },
    { label: 'Group', r: 0o040, w: 0o020, x: 0o010 },
    { label: 'Public', r: 0o004, w: 0o002, x: 0o001 },
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4" data-modal-backdrop="true" onMouseDown={onClose}>
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-sm rounded-xl border border-slate-800 bg-slate-900 shadow-2xl overflow-hidden"
       onMouseDown={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
          <div className="flex items-center gap-2 min-w-0">
            <Shield className="h-4 w-4 text-cyan-400 shrink-0" />
            <h2 className="text-sm font-semibold text-white truncate">File Permissions (chmod)</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-4 space-y-4">
          <div className="rounded-lg border border-slate-800 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-300 truncate">
            {remotePath}
          </div>

          <table className="w-full text-center text-xs">
            <thead>
              <tr className="text-slate-400 border-b border-slate-800">
                <th className="py-1.5 text-left font-medium">Scope</th>
                <th className="py-1.5 font-medium">Read (4)</th>
                <th className="py-1.5 font-medium">Write (2)</th>
                <th className="py-1.5 font-medium">Exec (1)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {rows.map((row) => (
                <tr key={row.label}>
                  <td className="py-2 text-left font-medium text-slate-200">{row.label}</td>
                  <td>
                    <input
                      type="checkbox"
                      checked={(bits & row.r) !== 0}
                      onChange={() => toggleBit(row.r)}
                    />
                  </td>
                  <td>
                    <input
                      type="checkbox"
                      checked={(bits & row.w) !== 0}
                      onChange={() => toggleBit(row.w)}
                    />
                  </td>
                  <td>
                    <input
                      type="checkbox"
                      checked={(bits & row.x) !== 0}
                      onChange={() => toggleBit(row.x)}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          <div className="flex items-center justify-between gap-3">
            <label className="text-xs text-slate-400">Octal Mode</label>
            <input
              value={octalInput}
              onChange={(e) => handleOctalText(e.target.value)}
              maxLength={4}
              className="w-28 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-right font-mono text-sm text-cyan-300 focus:border-indigo-500 focus:outline-none"
            />
          </div>

          {error && <p className="text-xs text-rose-400">{error}</p>}
        </div>

        <div className="flex justify-end gap-2 border-t border-slate-800 bg-slate-950/60 px-4 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg px-3 py-1.5 text-xs text-slate-400 hover:text-white"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
          >
            {saving ? 'Applying...' : 'Apply Permissions'}
          </button>
        </div>
      </form>
    </div>
  );
}
