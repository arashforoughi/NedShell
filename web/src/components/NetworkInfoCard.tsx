import { useCallback, useEffect, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Eye,
  EyeOff,
  Globe,
  Network,
  RefreshCw,
} from 'lucide-react';
import { api, type NetworkInfoResponse } from '../api';

const IP_MASK_KEY = 'nedshell_home_ip_masked_v1';

function countryCodeToFlag(code?: string): string {
  const clean = (code || '').trim().toUpperCase();
  if (clean.length !== 2 || !/^[A-Z]{2}$/.test(clean)) return '🌐';
  const base = 0x1f1e6;
  return String.fromCodePoint(
    base + (clean.charCodeAt(0) - 65),
    base + (clean.charCodeAt(1) - 65)
  );
}

export function NetworkInfoCard() {
  const [info, setInfo] = useState<NetworkInfoResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [masked, setMasked] = useState<boolean>(() => {
    try {
      return localStorage.getItem(IP_MASK_KEY) === 'true';
    } catch {
      return false;
    }
  });
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [showAllIfaces, setShowAllIfaces] = useState(false);

  const loadInfo = useCallback(async (forceRefresh = false) => {
    setLoading(true);
    try {
      const res = await api.getNetworkInfo(forceRefresh);
      setInfo(res);
    } catch {
      // Keep previous info on transient failure
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadInfo(false);
  }, [loadInfo]);

  const toggleMask = () => {
    setMasked((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(IP_MASK_KEY, String(next));
      } catch {}
      return next;
    });
  };

  const copyValue = async (key: string, value: string) => {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((curr) => (curr === key ? null : curr));
      }, 1600);
    } catch {}
  };

  const pub = info?.public;
  const hasPublicIP = Boolean(pub?.ip);
  const flagEmoji = countryCodeToFlag(pub?.country_code);
  const locationText = [pub?.city, pub?.country].filter(Boolean).join(', ');
  const extraInterfaces = (info?.interfaces || []).filter((it) => !it.is_primary);

  return (
    <div className="flex h-full flex-col justify-between gap-4 rounded-2xl border border-slate-800/90 bg-gradient-to-br from-slate-900/90 via-slate-900/75 to-emerald-950/35 p-5 shadow-xl shadow-black/25">
      {/* Header */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-emerald-500/30 bg-emerald-500/15 text-emerald-300">
            <Globe className="h-4.5 w-4.5" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-bold text-white truncate">Network &amp; IP</h3>
              {pub?.country_code && (
                <span className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/35 bg-emerald-500/15 px-2 py-0.5 text-xs font-semibold text-emerald-200">
                  <span>{flagEmoji}</span>
                  <span>{pub.country || pub.country_code}</span>
                </span>
              )}
            </div>
            <p className="text-xs text-slate-400 truncate">
              {locationText
                ? `${locationText}${pub?.isp ? ` · ${pub.isp}` : ''}`
                : loading
                ? 'Detecting network...'
                : 'Local interface & public egress'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={toggleMask}
            className="rounded-xl border border-slate-700/80 bg-slate-900/90 p-2 text-slate-300 hover:border-emerald-500/50 hover:text-white transition-colors"
            title={masked ? 'Show IP addresses' : 'Mask IP addresses for screen sharing'}
          >
            {masked ? <Eye className="h-4 w-4 text-amber-300" /> : <EyeOff className="h-4 w-4" />}
          </button>
          <button
            type="button"
            onClick={() => void loadInfo(true)}
            disabled={loading}
            className="rounded-xl border border-slate-700/80 bg-slate-900/90 p-2 text-slate-300 hover:border-emerald-500/50 hover:text-white disabled:opacity-40 transition-colors"
            title="Refresh public & private IPs (useful after toggling VPN)"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin text-emerald-400' : ''}`} />
          </button>
        </div>
      </div>

      {/* Public & Private IP Boxes */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {/* Public IP */}
        <div className="rounded-xl border border-slate-800/90 bg-slate-950/70 px-3.5 py-3 space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Public IP
            </span>
            {pub?.provider && (
              <span className="font-mono text-[11px] text-slate-500">{pub.provider}</span>
            )}
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono text-lg font-bold tracking-tight text-white truncate">
              {hasPublicIP
                ? masked
                  ? '•••.•••.•••.•••'
                  : pub?.ip
                : loading
                ? 'Checking...'
                : 'Offline'}
            </span>
            {hasPublicIP && (
              <button
                type="button"
                onClick={() => void copyValue('public', pub?.ip || '')}
                className="shrink-0 rounded-lg border border-slate-700/80 bg-slate-900 p-1.5 text-slate-300 hover:border-emerald-500/50 hover:text-white transition-colors"
                title="Copy Public IP"
              >
                {copiedKey === 'public' ? (
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
              </button>
            )}
          </div>
        </div>

        {/* Private / LAN IP */}
        <div className="rounded-xl border border-slate-800/90 bg-slate-950/70 px-3.5 py-3 space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Private IP
            </span>
            {info?.private_interface && (
              <span className="rounded-md bg-slate-800/90 px-1.5 py-0.5 font-mono text-[11px] text-cyan-300">
                {info.private_interface}
              </span>
            )}
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono text-lg font-bold tracking-tight text-emerald-300 truncate">
              {info?.private_ip
                ? masked
                  ? '•••.•••.•••.•••'
                  : info.private_ip
                : loading
                ? 'Detecting...'
                : 'Unavailable'}
            </span>
            {info?.private_ip && (
              <button
                type="button"
                onClick={() => void copyValue('private', info.private_ip)}
                className="shrink-0 rounded-lg border border-slate-700/80 bg-slate-900 p-1.5 text-slate-300 hover:border-emerald-500/50 hover:text-white transition-colors"
                title="Copy Private IP"
              >
                {copiedKey === 'private' ? (
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Footer: Country / ISP pill or Extra Interfaces Drawer */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-800/75 text-xs">
        <div className="flex items-center gap-2 text-slate-300 min-w-0">
          <Network className="h-3.5 w-3.5 text-slate-500 shrink-0" />
          <span className="truncate">
            {pub?.asn ? `AS${pub.asn}` : 'LAN'}
            {pub?.isp ? ` · ${pub.isp}` : pub?.country ? ` · ${pub.country}` : ''}
          </span>
        </div>

        {extraInterfaces.length > 0 && (
          <button
            type="button"
            onClick={() => setShowAllIfaces((v) => !v)}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-950/70 px-2 py-1 text-xs font-medium text-slate-300 hover:border-slate-700 hover:text-white transition-colors shrink-0"
          >
            <span>
              +{extraInterfaces.length} interface{extraInterfaces.length === 1 ? '' : 's'}
            </span>
            {showAllIfaces ? (
              <ChevronUp className="h-3.5 w-3.5" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" />
            )}
          </button>
        )}
      </div>

      {showAllIfaces && extraInterfaces.length > 0 && (
        <div className="flex flex-wrap gap-1.5 pt-0.5">
          {extraInterfaces.map((it) => {
            const key = `iface-${it.name}-${it.ip}`;
            return (
              <button
                key={key}
                type="button"
                onClick={() => void copyValue(key, it.ip)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-950/80 px-2.5 py-1 font-mono text-xs text-slate-300 hover:border-emerald-500/40 hover:text-white transition-colors"
                title={`Click to copy ${it.ip}`}
              >
                <span className="text-slate-500">{it.name}:</span>
                <span>{masked ? '•••.•••.•••.•••' : it.ip}</span>
                {copiedKey === key && <Check className="h-3 w-3 text-emerald-400" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
