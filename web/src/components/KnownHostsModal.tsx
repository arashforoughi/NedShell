import { useEffect, useState } from 'react';
import { useEscapeKey } from '../hooks/usePanelDismiss';
import { ShieldCheck, Trash2, X } from 'lucide-react';
import { api } from '../api';
import type { KnownHost } from '../types';

interface KnownHostsModalProps {
  onClose: () => void;
}

export function KnownHostsModal({ onClose }: KnownHostsModalProps) {
  useEscapeKey(onClose);
  const [hosts, setHosts] = useState<KnownHost[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const list = await api.getKnownHosts();
      setHosts(list || []);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const handleRevoke = async (id: string) => {
    try {
      await api.deleteKnownHost(id);
      await load();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4" data-modal-backdrop="true" onMouseDown={onClose}>
      <div className="w-full max-w-2xl rounded-xl border border-slate-800 bg-slate-900 shadow-2xl overflow-hidden" onMouseDown={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-cyan-400" />
            <div>
              <h2 className="font-semibold text-white">Trusted SSH Hosts (known_hosts)</h2>
              <p className="text-xs text-slate-400">
                Trust-On-First-Use fingerprints. Revoke an entry if a server was rebuilt.
              </p>
            </div>
          </div>
          <button onClick={onClose} className="text-slate-400 hover:text-white">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="p-5 max-h-[440px] overflow-y-auto">
          {error && <p className="mb-3 text-xs text-rose-400">{error}</p>}

          {loading ? (
            <p className="text-sm text-slate-500">Loading trusted hosts...</p>
          ) : hosts.length === 0 ? (
            <p className="text-sm text-slate-500">
              No host keys recorded yet. Connect to a server to trust its fingerprint automatically.
            </p>
          ) : (
            <ul className="space-y-2.5">
              {hosts.map((h) => (
                <li
                  key={h.id}
                  className="flex items-center justify-between gap-3 rounded-lg border border-slate-800 bg-slate-950/60 px-3.5 py-2.5"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-sm font-medium text-slate-200">{h.host}</span>
                      <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-cyan-300">
                        {h.key_type}
                      </span>
                    </div>
                    <div className="mt-1 font-mono text-xs text-slate-400 truncate">
                      {h.fingerprint}
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-500">
                      First trusted: {new Date(h.first_seen).toLocaleString()}
                    </div>
                  </div>

                  <button
                    onClick={() => handleRevoke(h.id)}
                    className="shrink-0 rounded-lg border border-slate-800 bg-slate-900 p-2 text-slate-400 hover:border-rose-500/40 hover:text-rose-400"
                    title="Revoke host key"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
