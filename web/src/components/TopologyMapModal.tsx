import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  ArrowRight,
  ChevronDown,
  ChevronRight,
  Columns,
  Cpu,
  Folder as FolderIcon,
  Globe,
  Laptop,
  LayoutList,
  Loader2,
  Maximize2,
  Network,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  Server,
  Shield,
  Square,
  Terminal,
  Wifi,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { api } from '../api';
import { useEscapeKey } from '../hooks/usePanelDismiss';
import type { OpenTab, Session, TunnelItem } from '../types';

interface TopologyMapModalProps {
  sessions: Session[];
  tunnels: TunnelItem[];
  tabs: OpenTab[];
  onConnectSession: (session: Session) => void;
  onConnectSessionSplit: (session: Session) => void;
  onOpenTunnelsDrawer: () => void;
  onRefresh: () => void;
  onClose: () => void;
}

type ViewMode = 'flow' | 'graph';
type FilterMode = 'relevant' | 'tunnels' | 'chains' | 'active' | 'all';
type NodeKind = 'local' | 'bastion' | 'host' | 'direct' | 'tunnel';

interface GraphNode {
  id: string;
  kind: NodeKind;
  col: number;
  label: string;
  sublabel: string;
  badge?: string;
  active: boolean;
  reconnecting?: boolean;
  hasError?: boolean;
  environment?: string;
  session?: Session;
  tunnel?: TunnelItem;
  hopChain?: string[];
  x: number;
  y: number;
}

interface GraphEdge {
  id: string;
  from: string;
  to: string;
  kind: 'jump' | 'direct' | 'tunnel-local' | 'tunnel-remote' | 'tunnel-socks5';
  active: boolean;
  reconnecting?: boolean;
  label?: string;
}

const NODE_W = 246;
const NODE_H = 82;
const COL_GAP = 112;
const ROW_GAP = 30;
const PAD_X = 44;
const PAD_Y = 72;

function formatBytes(n: number): string {
  if (!n || n < 1024) return `${n || 0} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

function envBadgeClass(env?: string): string {
  const v = (env || '').toLowerCase();
  if (v === 'prod' || v === 'production') {
    return 'border-rose-500/40 bg-rose-500/15 text-rose-300';
  }
  if (v === 'staging' || v === 'stage') {
    return 'border-amber-500/40 bg-amber-500/15 text-amber-300';
  }
  if (v === 'dev' || v === 'development') {
    return 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300';
  }
  return 'border-slate-700 bg-slate-800/80 text-slate-300';
}

export function TopologyMapModal({
  sessions,
  tunnels,
  tabs,
  onConnectSession,
  onConnectSessionSplit,
  onOpenTunnelsDrawer,
  onRefresh,
  onClose,
}: TopologyMapModalProps) {
  useEscapeKey(onClose);

  const [viewMode, setViewMode] = useState<ViewMode>('flow');
  const [filterMode, setFilterMode] = useState<FilterMode>(() => {
    const hasChainOrTunnel =
      tunnels.length > 0 || sessions.some((s) => (s.jump_host_ids?.length ?? 0) > 0);
    return hasChainOrTunnel ? 'relevant' : 'all';
  });
  const [search, setSearch] = useState('');
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [busyTunnelId, setBusyTunnelId] = useState<string | null>(null);
  const [actionError, setActionError] = useState('');
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});

  // Graph view scroll + zoom + draggable nodes
  const [zoom, setZoom] = useState(1);
  const [customPos, setCustomPos] = useState<Record<string, { x: number; y: number }>>({});
  const graphScrollRef = useRef<HTMLDivElement | null>(null);

  const nodeDragRef = useRef<{
    nodeId: string;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  } | null>(null);

  useEffect(() => {
    const hasActive = tunnels.some((t) => t.running || t.reconnecting);
    if (!hasActive) return;
    const timer = window.setInterval(() => {
      onRefresh();
    }, 3000);
    return () => window.clearInterval(timer);
  }, [tunnels, onRefresh]);

  const openSessionIds = useMemo(() => {
    const set = new Set<string>();
    for (const t of tabs) {
      if (t.session.type !== 'local') set.add(t.session.id);
    }
    return set;
  }, [tabs]);

  const sessionById = useMemo(() => {
    const map = new Map<string, Session>();
    for (const s of sessions) {
      if (s.type !== 'local') map.set(s.id, s);
    }
    return map;
  }, [sessions]);

  const getJumpChainSessions = (sess: Session): Session[] => {
    const hops: Session[] = [];
    const seen = new Set<string>([sess.id]);
    for (const hopId of sess.jump_host_ids || []) {
      const h = sessionById.get(hopId);
      if (h && !seen.has(h.id)) {
        seen.add(h.id);
        hops.push(h);
      }
    }
    return hops;
  };

  const queryLower = search.trim().toLowerCase();

  // Structured human-readable data for Flow View
  const flowData = useMemo(() => {
    const matchesQuery = (...parts: Array<string | number | undefined>) => {
      if (!queryLower) return true;
      return parts
        .filter((p) => p !== undefined && p !== null)
        .join(' ')
        .toLowerCase()
        .includes(queryLower);
    };

    // 1. Tunnels list
    const filteredTunnels = tunnels
      .filter((t) => {
        if (filterMode === 'chains') return false;
        if (filterMode === 'active' && !t.running && !t.reconnecting) return false;
        const gw = t.session_id && t.session_id !== '__direct__' ? sessionById.get(t.session_id) : undefined;
        return matchesQuery(
          t.name,
          t.type,
          t.local_host,
          t.local_port,
          t.remote_host,
          t.remote_port,
          t.direct_host,
          t.direct_user,
          gw?.name,
          gw?.host,
          gw?.username
        );
      })
      .sort((a, b) => Number(b.running) - Number(a.running) || a.name.localeCompare(b.name));

    // 2. Bastion groups (sessions that have jump_host_ids grouped by their primary entry bastion)
    const bastionMap = new Map<string, { bastion: Session; targets: Array<{ session: Session; hops: Session[] }> }>();
    const chainedSessionIds = new Set<string>();

    for (const s of sessions) {
      if (s.type === 'local') continue;
      const hops = getJumpChainSessions(s);
      if (hops.length === 0) continue;
      chainedSessionIds.add(s.id);
      for (const h of hops) chainedSessionIds.add(h.id);

      if (filterMode === 'tunnels') continue;
      if (filterMode === 'active' && !openSessionIds.has(s.id) && !hops.some((h) => openSessionIds.has(h.id))) {
        continue;
      }

      const entryBastion = hops[0];
      const matches = matchesQuery(
        s.name,
        s.host,
        s.username,
        s.folder_id,
        s.environment,
        ...hops.flatMap((h) => [h.name, h.host, h.username])
      );
      if (!matches) continue;

      const existing = bastionMap.get(entryBastion.id) || { bastion: entryBastion, targets: [] };
      existing.targets.push({ session: s, hops });
      bastionMap.set(entryBastion.id, existing);
    }

    const bastionGroups = Array.from(bastionMap.values())
      .map((g) => ({
        ...g,
        targets: g.targets.sort((a, b) => a.session.name.localeCompare(b.session.name)),
      }))
      .sort((a, b) => a.bastion.name.localeCompare(b.bastion.name));

    // 3. Direct hosts (grouped by folder)
    const directByFolder = new Map<string, Session[]>();
    const includeDirect =
      filterMode === 'all' ||
      filterMode === 'active' ||
      (filterMode === 'relevant' && filteredTunnels.length === 0 && bastionGroups.length === 0);

    if (includeDirect) {
      for (const s of sessions) {
        if (s.type === 'local') continue;
        if (chainedSessionIds.has(s.id) && (s.jump_host_ids?.length ?? 0) > 0) continue;
        if (filterMode === 'active' && !openSessionIds.has(s.id)) continue;
        if (!matchesQuery(s.name, s.host, s.username, s.folder_id, s.environment, s.protocol)) {
          continue;
        }
        const folder = s.folder_id || 'General';
        const list = directByFolder.get(folder) || [];
        list.push(s);
        directByFolder.set(folder, list);
      }
    }

    const directFolders = Array.from(directByFolder.entries())
      .map(([folder, list]) => ({
        folder,
        sessions: list.sort((a, b) => {
          const ao = openSessionIds.has(a.id) ? 0 : 1;
          const bo = openSessionIds.has(b.id) ? 0 : 1;
          if (ao !== bo) return ao - bo;
          return a.name.localeCompare(b.name);
        }),
      }))
      .sort((a, b) => a.folder.localeCompare(b.folder));

    const totalBastions = new Set(
      sessions.flatMap((s) => (s.jump_host_ids || []).filter((id) => sessionById.has(id)))
    ).size;

    return {
      tunnels: filteredTunnels,
      bastionGroups,
      directFolders,
      counts: {
        allHosts: sessionById.size,
        bastions: totalBastions,
        chains: sessions.filter((s) => (s.jump_host_ids || []).some((id) => sessionById.has(id))).length,
        tunnels: tunnels.length,
        runningTunnels: tunnels.filter((t) => t.running).length,
        openTabs: openSessionIds.size,
      },
    };
  }, [sessions, tunnels, sessionById, openSessionIds, filterMode, queryLower]);

  // Structured node/edge graph for Graph View
  const graphData = useMemo(() => {
    const bastionIds = new Set<string>();
    const chainedIds = new Set<string>();
    for (const s of sessions) {
      const hops = (s.jump_host_ids || []).filter((id) => sessionById.has(id));
      if (hops.length > 0) {
        chainedIds.add(s.id);
        for (const h of hops) {
          bastionIds.add(h);
          chainedIds.add(h);
        }
      }
    }

    const tunnelGatewaySessionIds = new Set<string>();
    for (const t of tunnels) {
      if (t.session_id && t.session_id !== '__direct__' && sessionById.has(t.session_id)) {
        tunnelGatewaySessionIds.add(t.session_id);
        chainedIds.add(t.session_id);
        const gw = sessionById.get(t.session_id);
        for (const h of gw?.jump_host_ids || []) {
          if (sessionById.has(h)) {
            bastionIds.add(h);
            chainedIds.add(h);
          }
        }
      }
    }

    const includedSessionIds = new Set<string>();
    const addWithAncestors = (sid: string) => {
      const visited = new Set<string>();
      const walk = (id: string) => {
        if (visited.has(id) || !sessionById.has(id)) return;
        visited.add(id);
        includedSessionIds.add(id);
        const sess = sessionById.get(id)!;
        for (const hopId of sess.jump_host_ids || []) walk(hopId);
      };
      walk(sid);
    };

    const includedTunnels = tunnels.filter((t) => {
      if (filterMode === 'chains') return false;
      if (filterMode === 'active') return t.running || Boolean(t.reconnecting);
      return true;
    });

    for (const s of sessions) {
      if (s.type === 'local') continue;
      if (filterMode === 'all') {
        addWithAncestors(s.id);
      } else if (filterMode === 'chains') {
        if ((s.jump_host_ids || []).some((id) => sessionById.has(id))) addWithAncestors(s.id);
      } else if (filterMode === 'relevant') {
        if (chainedIds.has(s.id) || openSessionIds.has(s.id)) addWithAncestors(s.id);
      } else if (filterMode === 'active') {
        if (openSessionIds.has(s.id)) addWithAncestors(s.id);
      }
    }

    for (const t of includedTunnels) {
      if (t.session_id && t.session_id !== '__direct__' && sessionById.has(t.session_id)) {
        addWithAncestors(t.session_id);
      }
    }

    const depthCache = new Map<string, number>();
    const getDepth = (sid: string, stack = new Set<string>()): number => {
      if (depthCache.has(sid)) return depthCache.get(sid)!;
      if (stack.has(sid)) return 1;
      const sess = sessionById.get(sid);
      if (!sess) return 1;
      const hops = (sess.jump_host_ids || []).filter((id) => sessionById.has(id));
      if (hops.length === 0) {
        depthCache.set(sid, 1);
        return 1;
      }
      const nextStack = new Set(stack);
      nextStack.add(sid);
      const prevHop = hops[hops.length - 1];
      const d = Math.max(hops.length + 1, getDepth(prevHop, nextStack) + 1);
      depthCache.set(sid, d);
      return d;
    };

    const rawNodes: Omit<GraphNode, 'x' | 'y'>[] = [];
    const rawEdges: GraphEdge[] = [];
    const edgeKeys = new Set<string>();
    const addEdge = (edge: GraphEdge) => {
      const k = `${edge.from}->${edge.to}:${edge.kind}:${edge.label || ''}`;
      if (edgeKeys.has(k)) return;
      edgeKeys.add(k);
      rawEdges.push(edge);
    };

    const runningTunnelsCount = tunnels.filter((t) => t.running).length;
    rawNodes.push({
      id: 'local',
      kind: 'local',
      col: 0,
      label: 'Local Workstation',
      sublabel: `${openSessionIds.size} SSH active · ${runningTunnelsCount} live tunnels`,
      badge: 'ORIGIN',
      active: openSessionIds.size > 0 || runningTunnelsCount > 0,
    });

    let maxHostCol = 1;
    const sortedSessionIds = Array.from(includedSessionIds).sort((a, b) => {
      const sa = sessionById.get(a)!;
      const sb = sessionById.get(b)!;
      const da = getDepth(a);
      const db = getDepth(b);
      if (da !== db) return da - db;
      const ba = bastionIds.has(a) ? 0 : 1;
      const bb = bastionIds.has(b) ? 0 : 1;
      if (ba !== bb) return ba - bb;
      return sa.name.localeCompare(sb.name);
    });

    for (const sid of sortedSessionIds) {
      const sess = sessionById.get(sid)!;
      const col = getDepth(sid);
      if (col > maxHostCol) maxHostCol = col;
      const isBastion = bastionIds.has(sid) || tunnelGatewaySessionIds.has(sid);
      const hops = (sess.jump_host_ids || []).filter((id) => sessionById.has(id));
      const chainNames = ['Local', ...hops.map((h) => sessionById.get(h)?.name || h), sess.name];
      const hasRunningTunnel = includedTunnels.some(
        (t) => t.session_id === sid && (t.running || t.reconnecting)
      );

      rawNodes.push({
        id: `session:${sid}`,
        kind: isBastion ? 'bastion' : 'host',
        col,
        label: sess.name,
        sublabel: `${sess.username || 'root'}@${sess.host}:${sess.port || 22}`,
        badge: isBastion
          ? 'BASTION'
          : sess.protocol && sess.protocol !== 'ssh'
          ? sess.protocol.toUpperCase()
          : sess.environment?.toUpperCase() || undefined,
        active: openSessionIds.has(sid) || hasRunningTunnel,
        environment: sess.environment,
        session: sess,
        hopChain: chainNames,
      });

      const chainIds = ['local', ...hops.map((h) => `session:${h}`), `session:${sid}`];
      const activePath = openSessionIds.has(sid) || hasRunningTunnel;
      for (let i = 0; i < chainIds.length - 1; i++) {
        addEdge({
          id: `edge:${chainIds[i]}:${chainIds[i + 1]}`,
          from: chainIds[i],
          to: chainIds[i + 1],
          kind: i === 0 && hops.length === 0 ? 'direct' : 'jump',
          active: activePath,
          label: hops.length > 0 && i > 0 ? `hop ${i}` : undefined,
        });
      }
    }

    const directGatewayNodes = new Map<string, string>();
    const tunnelCol = Math.max(2, maxHostCol + 1);
    for (const t of includedTunnels) {
      let gatewayNodeId = '';
      if (t.session_id === '__direct__' || !sessionById.has(t.session_id)) {
        const hostKey = `${t.direct_user || 'root'}@${t.direct_host || 'unknown'}:${t.direct_port || 22}`;
        const existingId = directGatewayNodes.get(hostKey);
        if (existingId) {
          gatewayNodeId = existingId;
        } else {
          gatewayNodeId = `direct:${hostKey}`;
          directGatewayNodes.set(hostKey, gatewayNodeId);
          rawNodes.push({
            id: gatewayNodeId,
            kind: 'direct',
            col: 1,
            label: t.direct_host || 'Direct Host',
            sublabel: hostKey,
            badge: 'DIRECT IP',
            active: t.running || Boolean(t.reconnecting),
            reconnecting: Boolean(t.reconnecting),
          });
          addEdge({
            id: `edge:local:${gatewayNodeId}`,
            from: 'local',
            to: gatewayNodeId,
            kind: 'direct',
            active: t.running || Boolean(t.reconnecting),
            reconnecting: Boolean(t.reconnecting),
          });
        }
      } else {
        gatewayNodeId = `session:${t.session_id}`;
      }

      const tunnelNodeId = `tunnel:${t.id}`;
      const sub =
        t.type === 'local'
          ? `127.0.0.1:${t.local_port} → ${t.remote_host}:${t.remote_port}`
          : t.type === 'remote'
          ? `${t.remote_host || '127.0.0.1'}:${t.remote_port} → ${t.local_host || '127.0.0.1'}:${t.local_port}`
          : `SOCKS5 ${t.local_host || '127.0.0.1'}:${t.local_port}`;

      const badge =
        t.type === 'local' ? 'LOCAL -L' : t.type === 'remote' ? 'REMOTE -R' : 'SOCKS5 -D';

      rawNodes.push({
        id: tunnelNodeId,
        kind: 'tunnel',
        col: tunnelCol,
        label: t.name || badge,
        sublabel: sub,
        badge,
        active: t.running,
        reconnecting: Boolean(t.reconnecting),
        hasError: Boolean(t.last_error || t.error),
        tunnel: t,
      });

      addEdge({
        id: `edge:${gatewayNodeId}:${tunnelNodeId}`,
        from: gatewayNodeId,
        to: tunnelNodeId,
        kind:
          t.type === 'local'
            ? 'tunnel-local'
            : t.type === 'remote'
            ? 'tunnel-remote'
            : 'tunnel-socks5',
        active: t.running,
        reconnecting: Boolean(t.reconnecting),
        label: t.type === 'socks5' ? `:${t.local_port}` : `:${t.local_port}⇄:${t.remote_port || 0}`,
      });
    }

    const byCol = new Map<number, Omit<GraphNode, 'x' | 'y'>[]>();
    for (const n of rawNodes) {
      const list = byCol.get(n.col) || [];
      list.push(n);
      byCol.set(n.col, list);
    }

    const colKeys = Array.from(byCol.keys()).sort((a, b) => a - b);
    const maxRows = Math.max(1, ...colKeys.map((c) => (byCol.get(c) || []).length));
    const totalHeight = Math.max(460, PAD_Y + 40 + maxRows * NODE_H + (maxRows - 1) * ROW_GAP);
    const totalWidth = Math.max(
      760,
      PAD_X * 2 + colKeys.length * NODE_W + Math.max(0, colKeys.length - 1) * COL_GAP
    );

    const colHeaders: Array<{ x: number; label: string; count: number }> = [];
    const positionedNodes: GraphNode[] = [];

    colKeys.forEach((colKey, visualColIdx) => {
      const colNodes = byCol.get(colKey) || [];
      const x = PAD_X + visualColIdx * (NODE_W + COL_GAP);
      const colLabel =
        colKey === 0
          ? 'Origin'
          : colNodes.every((n) => n.kind === 'tunnel')
          ? 'Forwarded Tunnels'
          : colKey === 1
          ? 'Bastions / Gateways'
          : `Hop ${colKey} Targets`;
      colHeaders.push({ x, label: colLabel, count: colNodes.length });

      colNodes.forEach((n, rowIdx) => {
        const autoY = PAD_Y + rowIdx * (NODE_H + ROW_GAP);
        const override = customPos[n.id];
        positionedNodes.push({
          ...n,
          x: override ? override.x : x,
          y: override ? override.y : autoY,
        });
      });
    });

    return {
      nodes: positionedNodes,
      edges: rawEdges,
      colHeaders,
      canvasWidth: totalWidth,
      canvasHeight: totalHeight,
    };
  }, [sessions, tunnels, sessionById, openSessionIds, filterMode, customPos]);

  const nodeMap = useMemo(() => new Map(graphData.nodes.map((n) => [n.id, n])), [graphData.nodes]);

  const matchedGraphIds = useMemo(() => {
    if (!queryLower) return null;
    const set = new Set<string>();
    for (const n of graphData.nodes) {
      const hay = `${n.label} ${n.sublabel} ${n.badge || ''} ${n.session?.folder_id || ''}`.toLowerCase();
      if (hay.includes(queryLower)) set.add(n.id);
    }
    return set;
  }, [graphData.nodes, queryLower]);

  // Connected path highlighting in Graph View when a node is selected
  const connectedIds = useMemo(() => {
    if (!selectedNodeId || viewMode !== 'graph') return null;
    const set = new Set<string>([selectedNodeId]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const e of graphData.edges) {
        if (set.has(e.to) && !set.has(e.from)) {
          set.add(e.from);
          changed = true;
        }
        if (set.has(e.from) && !set.has(e.to) && e.from === selectedNodeId) {
          set.add(e.to);
          changed = true;
        }
      }
    }
    // Also walk downstream from selected node
    const down = new Set<string>([selectedNodeId]);
    let dChanged = true;
    while (dChanged) {
      dChanged = false;
      for (const e of graphData.edges) {
        if (down.has(e.from) && !down.has(e.to)) {
          down.add(e.to);
          set.add(e.to);
          dChanged = true;
        }
      }
    }
    return set;
  }, [selectedNodeId, viewMode, graphData.edges]);

  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (!nodeDragRef.current) return;
      const d = nodeDragRef.current;
      const dx = (e.clientX - d.startX) / zoom;
      const dy = (e.clientY - d.startY) / zoom;
      setCustomPos((prev) => ({
        ...prev,
        [d.nodeId]: { x: Math.max(12, Math.round(d.origX + dx)), y: Math.max(48, Math.round(d.origY + dy)) },
      }));
    };
    const onUp = () => {
      nodeDragRef.current = null;
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [zoom]);

  // Resolve currently inspected item (works seamlessly in BOTH Flow and Graph views)
  const inspected = useMemo(() => {
    if (!selectedNodeId) return null;
    if (selectedNodeId === 'local') {
      return { kind: 'local' as const };
    }
    if (selectedNodeId.startsWith('session:')) {
      const sid = selectedNodeId.slice('session:'.length);
      const sess = sessionById.get(sid);
      if (sess) {
        const hops = getJumpChainSessions(sess);
        return {
          kind: 'session' as const,
          session: sess,
          hopNames: ['Local', ...hops.map((h) => h.name), sess.name],
          tunnels: tunnels.filter((t) => t.session_id === sess.id),
        };
      }
    }
    if (selectedNodeId.startsWith('tunnel:')) {
      const tid = selectedNodeId.slice('tunnel:'.length);
      const t = tunnels.find((item) => item.id === tid);
      if (t) {
        const gw = t.session_id && t.session_id !== '__direct__' ? sessionById.get(t.session_id) : undefined;
        return { kind: 'tunnel' as const, tunnel: t, gateway: gw };
      }
    }
    const gNode = nodeMap.get(selectedNodeId);
    if (gNode?.kind === 'direct') {
      return { kind: 'direct' as const, label: gNode.label, sublabel: gNode.sublabel };
    }
    return null;
  }, [selectedNodeId, sessionById, tunnels, nodeMap]);

  const handleToggleTunnel = async (t: TunnelItem) => {
    setBusyTunnelId(t.id);
    setActionError('');
    try {
      if (t.running || t.reconnecting) {
        await api.stopTunnel(t.id);
      } else {
        await api.startTunnel(t.id);
      }
      onRefresh();
    } catch (err) {
      setActionError((err as Error).message);
    } finally {
      setBusyTunnelId(null);
    }
  };

  const toggleGroup = (key: string) => {
    setCollapsedGroups((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 backdrop-blur-sm p-4"
      data-modal-backdrop="true"
      onMouseDown={onClose}
    >
      <div
        className="flex h-[88vh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl border border-slate-700/90 bg-slate-900 shadow-2xl shadow-black/90"
        onMouseDown={(e) => e.stopPropagation()}
      >
        {/* Top Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 bg-slate-950/85 px-5 py-3">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-cyan-500/35 bg-cyan-500/15 text-cyan-300">
              <Network className="h-4.5 w-4.5" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-white">
                Bastion &amp; Tunnel Topology Map
              </h2>
              <p className="text-[11px] text-slate-400">
                {flowData.counts.bastions} bastion{flowData.counts.bastions === 1 ? '' : 's'} ·{' '}
                {flowData.counts.chains} jump chain{flowData.counts.chains === 1 ? '' : 's'} ·{' '}
                {flowData.counts.runningTunnels}/{flowData.counts.tunnels} live tunnels ·{' '}
                {flowData.counts.openTabs} active SSH
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Flow vs Graph Switcher */}
            <div className="flex items-center rounded-lg border border-slate-800 bg-slate-900 p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setViewMode('flow')}
                className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 font-medium transition-colors ${
                  viewMode === 'flow'
                    ? 'bg-cyan-600 text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
                title="Readable route pipelines with smooth mouse-wheel scrolling"
              >
                <LayoutList className="h-3.5 w-3.5" />
                <span>Route Flow</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode('graph')}
                className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 font-medium transition-colors ${
                  viewMode === 'graph'
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
                title="Visual node-link canvas (scroll to pan, Ctrl+scroll to zoom)"
              >
                <Network className="h-3.5 w-3.5" />
                <span>Visual Graph</span>
              </button>
            </div>

            {/* Search */}
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search host, IP, port..."
                className="h-8 w-48 rounded-lg border border-slate-700/80 bg-slate-950 pl-8 pr-2.5 text-xs text-white placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
              />
            </div>

            {viewMode === 'graph' && (
              <div className="flex items-center rounded-lg border border-slate-800 bg-slate-900 p-0.5">
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.max(0.5, Math.round((z - 0.1) * 100) / 100))}
                  className="rounded p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
                  title="Zoom Out (Ctrl + Wheel)"
                >
                  <ZoomOut className="h-3.5 w-3.5" />
                </button>
                <span className="px-1.5 font-mono text-[11px] text-slate-300">
                  {Math.round(zoom * 100)}%
                </span>
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.min(1.6, Math.round((z + 0.1) * 100) / 100))}
                  className="rounded p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
                  title="Zoom In (Ctrl + Wheel)"
                >
                  <ZoomIn className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setZoom(1);
                    setCustomPos({});
                    graphScrollRef.current?.scrollTo({ top: 0, left: 0, behavior: 'smooth' });
                  }}
                  className="rounded p-1.5 text-slate-400 hover:bg-slate-800 hover:text-cyan-300"
                  title="Reset Layout & Zoom"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
              title="Close (Esc)"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Filter Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 bg-slate-900/90 px-5 py-2">
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            {(
              [
                { id: 'relevant', label: 'Routes & Tunnels', count: flowData.counts.tunnels + flowData.counts.chains },
                { id: 'tunnels', label: 'Tunnels', count: flowData.counts.tunnels },
                { id: 'chains', label: 'Bastion Chains', count: flowData.counts.chains },
                { id: 'active', label: 'Active Now', count: flowData.counts.openTabs + flowData.counts.runningTunnels },
                { id: 'all', label: 'All Hosts', count: flowData.counts.allHosts },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilterMode(tab.id)}
                className={`flex items-center gap-1.5 rounded-full border px-3 py-1 font-medium transition-colors ${
                  filterMode === tab.id
                    ? 'border-indigo-500/70 bg-indigo-500/20 text-indigo-200'
                    : 'border-slate-800 bg-slate-950/70 text-slate-400 hover:border-slate-700 hover:text-slate-200'
                }`}
              >
                <span>{tab.label}</span>
                <span className="rounded-full bg-slate-800/90 px-1.5 py-0.2 font-mono text-[10px] text-slate-300">
                  {tab.count}
                </span>
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenTunnelsDrawer();
            }}
            className="flex items-center gap-1.5 rounded-lg border border-cyan-500/35 bg-cyan-500/10 px-2.5 py-1 text-[11px] font-medium text-cyan-300 hover:bg-cyan-500/20 hover:text-white"
          >
            <ArrowLeftRight className="h-3.5 w-3.5" />
            <span>Manage Tunnels</span>
          </button>
        </div>

        {/* Body: Main Scrollable Area + Clean Inspector */}
        <div className="flex flex-1 min-h-0 overflow-hidden">
          {viewMode === 'flow' ? (
            /* -------------------- ROUTE FLOW VIEW (MOUSE-SCROLL NATIVE) -------------------- */
            <div className="flex-1 overflow-y-auto bg-[#080d17] p-5 space-y-6">
              {flowData.tunnels.length === 0 &&
              flowData.bastionGroups.length === 0 &&
              flowData.directFolders.length === 0 ? (
                <div className="flex h-full min-h-[280px] flex-col items-center justify-center gap-3 text-center">
                  <Network className="h-9 w-9 text-slate-600" />
                  <p className="text-sm font-medium text-slate-300">
                    Nothing matches this filter right now.
                  </p>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setFilterMode('all');
                        setSearch('');
                      }}
                      className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500"
                    >
                      Show All Hosts
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenTunnelsDrawer();
                      }}
                      className="rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-3 py-1.5 text-xs font-medium text-cyan-300 hover:bg-cyan-500/20"
                    >
                      Create a Tunnel
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  {/* SECTION 1: SSH TUNNELS PIPELINES */}
                  {flowData.tunnels.length > 0 && (
                    <section className="space-y-3">
                      <div className="flex items-center justify-between">
                        <h3 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-cyan-300">
                          <ArrowLeftRight className="h-3.5 w-3.5" />
                          <span>SSH Port Forwarding &amp; SOCKS5 Pipelines ({flowData.tunnels.length})</span>
                        </h3>
                      </div>

                      <div className="space-y-2.5">
                        {flowData.tunnels.map((t) => {
                          const gw =
                            t.session_id && t.session_id !== '__direct__'
                              ? sessionById.get(t.session_id)
                              : undefined;
                          const gwHops = gw ? getJumpChainSessions(gw) : [];
                          const isSelected = selectedNodeId === `tunnel:${t.id}`;
                          const active = t.running || Boolean(t.reconnecting);
                          const badgeLabel =
                            t.type === 'local'
                              ? 'LOCAL -L'
                              : t.type === 'remote'
                              ? 'REMOTE -R'
                              : 'SOCKS5 -D';
                          const badgeCls =
                            t.type === 'local'
                              ? 'border-indigo-500/40 bg-indigo-500/15 text-indigo-300'
                              : t.type === 'remote'
                              ? 'border-amber-500/40 bg-amber-500/15 text-amber-300'
                              : 'border-cyan-500/40 bg-cyan-500/15 text-cyan-300';
                          const endpointDesc =
                            t.type === 'local'
                              ? `127.0.0.1:${t.local_port} → ${t.remote_host}:${t.remote_port}`
                              : t.type === 'remote'
                              ? `${t.remote_host || '127.0.0.1'}:${t.remote_port} → ${t.local_host || '127.0.0.1'}:${t.local_port}`
                              : `SOCKS5 ${t.local_host || '127.0.0.1'}:${t.local_port}`;

                          return (
                            <div
                              key={t.id}
                              onClick={() => {
                                setSelectedNodeId(`tunnel:${t.id}`);
                                setActionError('');
                              }}
                              className={`cursor-pointer rounded-xl border p-3.5 transition-all ${
                                isSelected
                                  ? 'border-cyan-400/80 bg-slate-900 ring-1 ring-cyan-500/30'
                                  : t.running
                                  ? 'border-emerald-500/45 bg-slate-900/90 hover:border-emerald-400/70'
                                  : 'border-slate-800 bg-slate-900/75 hover:border-slate-700'
                              }`}
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                                <div className="flex items-center gap-2 min-w-0">
                                  <span
                                    className={`h-2.5 w-2.5 shrink-0 rounded-full ${
                                      t.last_error || t.error
                                        ? 'bg-rose-400'
                                        : t.reconnecting
                                        ? 'bg-amber-400 animate-ping'
                                        : t.running
                                        ? 'bg-emerald-400 animate-pulse'
                                        : 'bg-slate-600'
                                    }`}
                                  />
                                  <span className="text-sm font-semibold text-white truncate">
                                    {t.name}
                                  </span>
                                  <span
                                    className={`rounded-md border px-2 py-0.5 font-mono text-[10px] font-semibold ${badgeCls}`}
                                  >
                                    {badgeLabel}
                                  </span>
                                  {t.running && (
                                    <span className="font-mono text-[11px] text-emerald-300/90">
                                      {t.active_conns} conn · TX {formatBytes(t.bytes_tx)} · RX{' '}
                                      {formatBytes(t.bytes_rx)}
                                    </span>
                                  )}
                                </div>

                                <div className="flex items-center gap-1.5">
                                  {gw && (
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        onConnectSession(gw);
                                        onClose();
                                      }}
                                      className="flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800/80 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:border-indigo-500/60 hover:text-white"
                                      title={`Open SSH terminal on ${gw.name}`}
                                    >
                                      <Terminal className="h-3 w-3 text-indigo-400" />
                                      <span>SSH</span>
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    disabled={busyTunnelId === t.id}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      void handleToggleTunnel(t);
                                    }}
                                    className={`flex items-center gap-1 rounded-lg px-3 py-1 text-[11px] font-semibold transition-colors ${
                                      active
                                        ? 'border border-rose-500/40 bg-rose-500/15 text-rose-200 hover:bg-rose-500/25'
                                        : 'bg-emerald-600 text-white hover:bg-emerald-500'
                                    }`}
                                  >
                                    {busyTunnelId === t.id ? (
                                      <Loader2 className="h-3 w-3 animate-spin" />
                                    ) : active ? (
                                      <>
                                        <Square className="h-3 w-3" /> Stop
                                      </>
                                    ) : (
                                      <>
                                        <Play className="h-3 w-3" /> Start
                                      </>
                                    )}
                                  </button>
                                </div>
                              </div>

                              {/* Visual Flow Pipeline */}
                              <div className="flex flex-wrap items-center gap-2 text-xs">
                                <div className="flex items-center gap-2 rounded-lg border border-slate-800 bg-slate-950/90 px-3 py-1.5">
                                  <Laptop className="h-3.5 w-3.5 text-cyan-400 shrink-0" />
                                  <div>
                                    <div className="text-[11px] font-medium text-slate-200">Local</div>
                                    <div className="font-mono text-[10px] text-slate-500">
                                      :{t.local_port}
                                    </div>
                                  </div>
                                </div>

                                {gwHops.map((hop) => (
                                  <div key={hop.id} className="flex items-center gap-2">
                                    <ArrowRight
                                      className={`h-4 w-4 shrink-0 ${
                                        t.running ? 'text-emerald-400' : 'text-slate-600'
                                      }`}
                                    />
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setSelectedNodeId(`session:${hop.id}`);
                                      }}
                                      className="flex items-center gap-2 rounded-lg border border-indigo-500/35 bg-indigo-500/10 px-3 py-1.5 text-left hover:border-indigo-400"
                                    >
                                      <Shield className="h-3.5 w-3.5 text-indigo-300 shrink-0" />
                                      <div>
                                        <div className="text-[11px] font-medium text-indigo-100">
                                          {hop.name}
                                        </div>
                                        <div className="font-mono text-[10px] text-indigo-300/70">
                                          {hop.host}
                                        </div>
                                      </div>
                                    </button>
                                  </div>
                                ))}

                                <ArrowRight
                                  className={`h-4 w-4 shrink-0 ${
                                    t.running ? 'text-emerald-400' : 'text-slate-600'
                                  }`}
                                />

                                <div className="flex items-center gap-2 rounded-lg border border-slate-700/90 bg-slate-950/90 px-3 py-1.5">
                                  {gw ? (
                                    <Server className="h-3.5 w-3.5 text-indigo-300 shrink-0" />
                                  ) : (
                                    <Wifi className="h-3.5 w-3.5 text-cyan-300 shrink-0" />
                                  )}
                                  <div>
                                    <div className="text-[11px] font-medium text-white">
                                      {gw ? gw.name : t.direct_host || 'Direct Host'}
                                    </div>
                                    <div className="font-mono text-[10px] text-slate-400">
                                      {gw
                                        ? `${gw.username || 'root'}@${gw.host}:${gw.port || 22}`
                                        : `${t.direct_user || 'root'}@${t.direct_host}:${t.direct_port || 22}`}
                                    </div>
                                  </div>
                                </div>

                                <ArrowRight
                                  className={`h-4 w-4 shrink-0 ${
                                    t.type === 'remote'
                                      ? 'rotate-180 text-amber-400'
                                      : t.running
                                      ? 'text-cyan-400'
                                      : 'text-slate-600'
                                  }`}
                                />

                                <div className="flex items-center gap-2 rounded-lg border border-cyan-500/30 bg-cyan-500/10 px-3 py-1.5">
                                  <Globe className="h-3.5 w-3.5 text-cyan-300 shrink-0" />
                                  <span className="font-mono text-[11px] font-medium text-cyan-100">
                                    {endpointDesc}
                                  </span>
                                </div>
                              </div>

                              {(t.last_error || t.error) && (
                                <p className="mt-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-[11px] text-rose-300 break-all">
                                  {t.last_error || t.error}
                                </p>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </section>
                  )}

                  {/* SECTION 2: BASTION / MULTI-HOP JUMP CHAINS */}
                  {flowData.bastionGroups.length > 0 && (
                    <section className="space-y-3">
                      <h3 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-indigo-300">
                        <Shield className="h-3.5 w-3.5" />
                        <span>Bastion &amp; Jump-Host Routes ({flowData.bastionGroups.length} Bastions)</span>
                      </h3>

                      <div className="space-y-3">
                        {flowData.bastionGroups.map(({ bastion, targets }) => {
                          const key = `bastion:${bastion.id}`;
                          const collapsed = Boolean(collapsedGroups[key]);
                          const bastionOpen = openSessionIds.has(bastion.id);

                          return (
                            <div
                              key={bastion.id}
                              className="overflow-hidden rounded-xl border border-indigo-500/30 bg-slate-900/80"
                            >
                              {/* Bastion Hub Header */}
                              <div
                                onClick={() => setSelectedNodeId(`session:${bastion.id}`)}
                                className="flex flex-wrap items-center justify-between gap-2 bg-indigo-950/35 px-4 py-2.5 border-b border-slate-800/80 cursor-pointer hover:bg-indigo-950/50"
                              >
                                <div className="flex items-center gap-2.5 min-w-0">
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      toggleGroup(key);
                                    }}
                                    className="rounded p-0.5 text-slate-400 hover:text-white"
                                  >
                                    {collapsed ? (
                                      <ChevronRight className="h-4 w-4" />
                                    ) : (
                                      <ChevronDown className="h-4 w-4" />
                                    )}
                                  </button>
                                  <div className="flex h-7 w-7 items-center justify-center rounded-lg border border-indigo-500/40 bg-indigo-500/20 text-indigo-300">
                                    <Shield className="h-3.5 w-3.5" />
                                  </div>
                                  <div className="min-w-0">
                                    <div className="flex items-center gap-2">
                                      <span className="text-xs font-semibold text-white truncate">
                                        {bastion.name}
                                      </span>
                                      <span className="rounded bg-indigo-500/20 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-indigo-300">
                                        BASTION · {targets.length} target{targets.length === 1 ? '' : 's'}
                                      </span>
                                      {bastionOpen && (
                                        <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
                                      )}
                                    </div>
                                    <p className="font-mono text-[11px] text-slate-400 truncate">
                                      Local → {bastion.username || 'root'}@{bastion.host}:{bastion.port || 22}
                                    </p>
                                  </div>
                                </div>

                                <div className="flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onConnectSession(bastion);
                                      onClose();
                                    }}
                                    className="flex items-center gap-1 rounded-lg bg-indigo-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-indigo-500"
                                  >
                                    <Terminal className="h-3 w-3" />
                                    <span>Connect Bastion</span>
                                  </button>
                                </div>
                              </div>

                              {/* Target Hosts behind this Bastion */}
                              {!collapsed && (
                                <div className="divide-y divide-slate-800/70 pl-6 pr-3 py-1.5">
                                  {targets.map(({ session: target, hops }) => {
                                    const isSelected = selectedNodeId === `session:${target.id}`;
                                    const isOpen = openSessionIds.has(target.id);
                                    const extraHops = hops.slice(1);

                                    return (
                                      <div
                                        key={target.id}
                                        onClick={() => setSelectedNodeId(`session:${target.id}`)}
                                        className={`group flex flex-wrap items-center justify-between gap-2 rounded-lg px-3 py-2 my-1 cursor-pointer transition-colors ${
                                          isSelected
                                            ? 'bg-cyan-500/15 ring-1 ring-cyan-500/40'
                                            : 'hover:bg-slate-800/60'
                                        }`}
                                      >
                                        <div className="flex flex-wrap items-center gap-2 min-w-0">
                                          <span className="font-mono text-slate-600">└─►</span>
                                          {extraHops.map((eh) => (
                                            <span
                                              key={eh.id}
                                              className="inline-flex items-center gap-1 rounded border border-indigo-500/30 bg-indigo-500/10 px-2 py-0.5 font-mono text-[10px] text-indigo-200"
                                            >
                                              <Shield className="h-2.5 w-2.5" />
                                              {eh.name} →
                                            </span>
                                          ))}
                                          <span
                                            className={`h-2 w-2 shrink-0 rounded-full ${
                                              isOpen ? 'bg-emerald-400 animate-pulse' : 'bg-slate-600'
                                            }`}
                                          />
                                          <Server className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                                          <span className="text-xs font-semibold text-slate-100">
                                            {target.name}
                                          </span>
                                          <span className="font-mono text-[11px] text-slate-400">
                                            {target.username || 'root'}@{target.host}:{target.port || 22}
                                          </span>
                                          {target.environment && (
                                            <span
                                              className={`rounded border px-1.5 py-0.2 text-[9px] font-semibold uppercase ${envBadgeClass(
                                                target.environment
                                              )}`}
                                            >
                                              {target.environment}
                                            </span>
                                          )}
                                        </div>

                                        <div className="flex items-center gap-1.5">
                                          <button
                                            type="button"
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              onConnectSession(target);
                                              onClose();
                                            }}
                                            className="flex items-center gap-1 rounded-md bg-indigo-600/90 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-indigo-500"
                                          >
                                            <Terminal className="h-3 w-3" />
                                            <span>Connect</span>
                                          </button>
                                          <button
                                            type="button"
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              onConnectSessionSplit(target);
                                              onClose();
                                            }}
                                            className="flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] text-slate-300 hover:text-white"
                                            title="Open side-by-side in Split Pane"
                                          >
                                            <Columns className="h-3 w-3" />
                                          </button>
                                        </div>
                                      </div>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </section>
                  )}

                  {/* SECTION 3: DIRECT HOSTS BY FOLDER */}
                  {flowData.directFolders.length > 0 && (
                    <section className="space-y-3">
                      <h3 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
                        <Server className="h-3.5 w-3.5" />
                        <span>Direct Connections</span>
                      </h3>

                      <div className="space-y-2.5">
                        {flowData.directFolders.map(({ folder, sessions: list }) => {
                          const key = `folder:${folder}`;
                          const collapsed = Boolean(collapsedGroups[key]);
                          return (
                            <div
                              key={folder}
                              className="overflow-hidden rounded-xl border border-slate-800 bg-slate-900/70"
                            >
                              <button
                                type="button"
                                onClick={() => toggleGroup(key)}
                                className="flex w-full items-center justify-between bg-slate-950/60 px-4 py-2 text-left hover:bg-slate-900/90"
                              >
                                <span className="flex items-center gap-2 text-xs font-semibold text-slate-200">
                                  {collapsed ? (
                                    <ChevronRight className="h-3.5 w-3.5 text-slate-500" />
                                  ) : (
                                    <ChevronDown className="h-3.5 w-3.5 text-slate-500" />
                                  )}
                                  <FolderIcon className="h-3.5 w-3.5 text-cyan-400" />
                                  <span>{folder}</span>
                                </span>
                                <span className="font-mono text-[10px] text-slate-400">
                                  {list.length} host{list.length === 1 ? '' : 's'}
                                </span>
                              </button>

                              {!collapsed && (
                                <div className="grid grid-cols-1 lg:grid-cols-2 gap-2 p-3">
                                  {list.map((s) => {
                                    const isOpen = openSessionIds.has(s.id);
                                    const isSelected = selectedNodeId === `session:${s.id}`;
                                    return (
                                      <div
                                        key={s.id}
                                        onClick={() => setSelectedNodeId(`session:${s.id}`)}
                                        onDoubleClick={() => {
                                          onConnectSession(s);
                                          onClose();
                                        }}
                                        className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 cursor-pointer transition-all ${
                                          isSelected
                                            ? 'border-cyan-400/70 bg-cyan-500/10'
                                            : isOpen
                                            ? 'border-emerald-500/40 bg-emerald-500/[0.06] hover:border-emerald-400/70'
                                            : 'border-slate-800 bg-slate-950/60 hover:border-slate-700'
                                        }`}
                                      >
                                        <div className="flex items-center gap-2.5 min-w-0">
                                          <span
                                            className={`h-2 w-2 shrink-0 rounded-full ${
                                              isOpen ? 'bg-emerald-400 animate-pulse' : 'bg-slate-600'
                                            }`}
                                          />
                                          <div className="min-w-0">
                                            <div className="flex items-center gap-1.5">
                                              <span className="truncate text-xs font-semibold text-white">
                                                {s.name}
                                              </span>
                                              {s.environment && (
                                                <span
                                                  className={`shrink-0 rounded border px-1 py-0.2 text-[9px] font-semibold uppercase ${envBadgeClass(
                                                    s.environment
                                                  )}`}
                                                >
                                                  {s.environment}
                                                </span>
                                              )}
                                            </div>
                                            <div className="truncate font-mono text-[10px] text-slate-400">
                                              {s.username || 'root'}@{s.host}:{s.port || 22}
                                            </div>
                                          </div>
                                        </div>

                                        <div className="flex items-center gap-1 shrink-0">
                                          <button
                                            type="button"
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              onConnectSession(s);
                                              onClose();
                                            }}
                                            className="rounded-md bg-indigo-600/85 px-2 py-1 text-[10px] font-medium text-white hover:bg-indigo-500"
                                          >
                                            Connect
                                          </button>
                                          <button
                                            type="button"
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              onConnectSessionSplit(s);
                                              onClose();
                                            }}
                                            className="rounded-md border border-slate-700 bg-slate-800 p-1 text-slate-300 hover:text-white"
                                            title="Open in Split Pane"
                                          >
                                            <Columns className="h-3 w-3" />
                                          </button>
                                        </div>
                                      </div>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </section>
                  )}
                </>
              )}
            </div>
          ) : (
            /* -------------------- VISUAL GRAPH VIEW (NATIVE SCROLL + CTRL-ZOOM) -------------------- */
            <div
              ref={graphScrollRef}
              onWheel={(e) => {
                if (e.ctrlKey || e.metaKey) {
                  e.preventDefault();
                  const delta = e.deltaY < 0 ? 0.08 : -0.08;
                  setZoom((z) => Math.min(1.6, Math.max(0.5, Math.round((z + delta) * 100) / 100)));
                }
              }}
              className="relative flex-1 overflow-auto bg-[#070b14]"
              style={{
                backgroundImage:
                  'radial-gradient(rgba(148, 163, 184, 0.14) 1px, transparent 1px)',
                backgroundSize: '24px 24px',
              }}
            >
              <div
                style={{
                  width: `${Math.round(graphData.canvasWidth * zoom)}px`,
                  height: `${Math.round(graphData.canvasHeight * zoom)}px`,
                }}
                className="relative"
              >
                <div
                  style={{
                    width: `${graphData.canvasWidth}px`,
                    height: `${graphData.canvasHeight}px`,
                    transform: `scale(${zoom})`,
                    transformOrigin: '0 0',
                  }}
                  className="relative select-none"
                >
                  {/* Column Lane Headers */}
                  {graphData.colHeaders.map((col, idx) => (
                    <div
                      key={idx}
                      style={{ left: `${col.x}px`, top: '18px', width: `${NODE_W}px` }}
                      className="absolute flex items-center justify-between rounded-lg border border-slate-800/90 bg-slate-900/90 px-3 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-300"
                    >
                      <span>{col.label}</span>
                      <span className="font-mono text-slate-500">{col.count}</span>
                    </div>
                  ))}

                  {/* SVG Edges */}
                  <svg
                    width={graphData.canvasWidth}
                    height={graphData.canvasHeight}
                    className="pointer-events-none absolute inset-0 overflow-visible"
                  >
                    <defs>
                      <marker id="g-arr-slate" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                        <path d="M 0 1 L 10 5 L 0 9 z" fill="#64748b" />
                      </marker>
                      <marker id="g-arr-emerald" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                        <path d="M 0 1 L 10 5 L 0 9 z" fill="#34d399" />
                      </marker>
                      <marker id="g-arr-amber" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                        <path d="M 0 1 L 10 5 L 0 9 z" fill="#fbbf24" />
                      </marker>
                      <marker id="g-arr-cyan" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                        <path d="M 0 1 L 10 5 L 0 9 z" fill="#22d3ee" />
                      </marker>
                    </defs>

                    {graphData.edges.map((edge) => {
                      const from = nodeMap.get(edge.from);
                      const to = nodeMap.get(edge.to);
                      if (!from || !to) return null;

                      const x1 = from.x + NODE_W;
                      const y1 = from.y + NODE_H / 2;
                      const x2 = to.x;
                      const y2 = to.y + NODE_H / 2;
                      const dx = Math.max(52, Math.abs(x2 - x1) * 0.45);
                      const d = `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;

                      const dimBySearch =
                        matchedGraphIds !== null &&
                        !matchedGraphIds.has(edge.from) &&
                        !matchedGraphIds.has(edge.to);
                      const dimBySelect =
                        connectedIds !== null &&
                        !(connectedIds.has(edge.from) && connectedIds.has(edge.to));
                      const opacity = dimBySearch || dimBySelect ? 0.16 : 1;

                      let stroke = '#475569';
                      let marker = 'url(#g-arr-slate)';
                      if (edge.reconnecting) {
                        stroke = '#fbbf24';
                        marker = 'url(#g-arr-amber)';
                      } else if (edge.active) {
                        if (edge.kind === 'tunnel-remote') {
                          stroke = '#fbbf24';
                          marker = 'url(#g-arr-amber)';
                        } else if (edge.kind === 'tunnel-socks5') {
                          stroke = '#22d3ee';
                          marker = 'url(#g-arr-cyan)';
                        } else {
                          stroke = '#34d399';
                          marker = 'url(#g-arr-emerald)';
                        }
                      } else if (edge.kind === 'jump') {
                        stroke = '#818cf8';
                      }

                      return (
                        <g key={edge.id} opacity={opacity}>
                          <path
                            d={d}
                            fill="none"
                            stroke={stroke}
                            strokeWidth={edge.active ? 2.6 : 1.7}
                            strokeDasharray={edge.kind.startsWith('tunnel') ? '6 4' : undefined}
                            markerEnd={edge.kind === 'tunnel-remote' ? undefined : marker}
                            markerStart={edge.kind === 'tunnel-remote' ? marker : undefined}
                          />
                          {edge.active && (
                            <circle r="3.5" fill={stroke}>
                              <animateMotion
                                dur={edge.kind.startsWith('tunnel') ? '1.8s' : '2.8s'}
                                repeatCount="indefinite"
                                path={d}
                                keyPoints={edge.kind === 'tunnel-remote' ? '1;0' : '0;1'}
                                keyTimes="0;1"
                              />
                            </circle>
                          )}
                        </g>
                      );
                    })}
                  </svg>

                  {/* Draggable Graph Nodes */}
                  {graphData.nodes.map((node) => {
                    const isSelected = selectedNodeId === node.id;
                    const dimBySearch = matchedGraphIds !== null && !matchedGraphIds.has(node.id);
                    const dimBySelect = connectedIds !== null && !connectedIds.has(node.id);

                    const borderClass = isSelected
                      ? 'border-cyan-400 ring-2 ring-cyan-500/35 bg-slate-900'
                      : node.hasError
                      ? 'border-rose-500/60 bg-slate-900/95'
                      : node.reconnecting
                      ? 'border-amber-500/60 bg-slate-900/95'
                      : node.active
                      ? 'border-emerald-500/60 bg-slate-900/95'
                      : node.kind === 'bastion'
                      ? 'border-indigo-500/55 bg-slate-900/95'
                      : 'border-slate-700/80 bg-slate-900/90 hover:border-slate-500';

                    const icon =
                      node.kind === 'local' ? (
                        <Laptop className="h-4 w-4 text-cyan-300" />
                      ) : node.kind === 'bastion' ? (
                        <Shield className="h-4 w-4 text-indigo-300" />
                      ) : node.kind === 'direct' ? (
                        <Wifi className="h-4 w-4 text-cyan-300" />
                      ) : node.kind === 'tunnel' ? (
                        <ArrowLeftRight className="h-4 w-4 text-amber-300" />
                      ) : (
                        <Server className="h-4 w-4 text-slate-300" />
                      );

                    return (
                      <div
                        key={node.id}
                        onMouseDown={(e) => {
                          e.stopPropagation();
                          nodeDragRef.current = {
                            nodeId: node.id,
                            startX: e.clientX,
                            startY: e.clientY,
                            origX: node.x,
                            origY: node.y,
                          };
                        }}
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedNodeId((prev) => (prev === node.id ? null : node.id));
                          setActionError('');
                        }}
                        onDoubleClick={(e) => {
                          e.stopPropagation();
                          if (node.session) {
                            onConnectSession(node.session);
                            onClose();
                          } else if (node.tunnel) {
                            void handleToggleTunnel(node.tunnel);
                          }
                        }}
                        style={{
                          left: `${node.x}px`,
                          top: `${node.y}px`,
                          width: `${NODE_W}px`,
                          height: `${NODE_H}px`,
                        }}
                        className={`absolute flex cursor-pointer flex-col justify-between rounded-xl border px-3.5 py-2.5 shadow-lg shadow-black/50 transition-opacity ${borderClass} ${
                          dimBySearch || dimBySelect ? 'opacity-25' : 'opacity-100'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-2">
                            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-slate-800/90">
                              {icon}
                            </span>
                            <span className="truncate text-xs font-semibold text-white">
                              {node.label}
                            </span>
                          </div>
                          <span
                            className={`h-2 w-2 shrink-0 rounded-full ${
                              node.hasError
                                ? 'bg-rose-400'
                                : node.reconnecting
                                ? 'bg-amber-400 animate-ping'
                                : node.active
                                ? 'bg-emerald-400 animate-pulse'
                                : 'bg-slate-600'
                            }`}
                          />
                        </div>
                        <div className="flex items-center justify-between gap-1.5">
                          <span className="truncate font-mono text-[10px] text-slate-400">
                            {node.sublabel}
                          </span>
                          {node.badge && (
                            <span className="shrink-0 rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-slate-300">
                              {node.badge}
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {/* Right Inspector Panel */}
          <aside className="flex w-76 shrink-0 flex-col border-l border-slate-800 bg-slate-900/95">
            <div className="border-b border-slate-800 px-4 py-3 flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                Route Inspector
              </h3>
              {selectedNodeId && (
                <button
                  type="button"
                  onClick={() => setSelectedNodeId(null)}
                  className="text-[11px] text-slate-400 hover:text-white"
                >
                  Clear
                </button>
              )}
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
              {!inspected ? (
                <div className="space-y-3 text-slate-400">
                  <p className="leading-relaxed">
                    Scroll through your tunnels and jump routes with the mouse wheel. Click any{' '}
                    <strong className="text-slate-200">Tunnel</strong>,{' '}
                    <strong className="text-slate-200">Bastion</strong>, or{' '}
                    <strong className="text-slate-200">Server</strong> to inspect its full path or
                    launch actions.
                  </p>
                  <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3 space-y-2 text-[11px]">
                    <div className="flex justify-between">
                      <span className="text-slate-500">Active SSH Tabs</span>
                      <span className="font-mono text-emerald-300">{flowData.counts.openTabs}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">Bastion Gateways</span>
                      <span className="font-mono text-indigo-300">{flowData.counts.bastions}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">Jump-Chained Hosts</span>
                      <span className="font-mono text-indigo-200">{flowData.counts.chains}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">Live Tunnels</span>
                      <span className="font-mono text-cyan-300">
                        {flowData.counts.runningTunnels} / {flowData.counts.tunnels}
                      </span>
                    </div>
                  </div>
                </div>
              ) : inspected.kind === 'local' ? (
                <div className="space-y-3">
                  <div className="flex items-center gap-2 font-semibold text-white">
                    <Laptop className="h-4 w-4 text-cyan-400" />
                    <span>Local Workstation</span>
                  </div>
                  <p className="text-slate-400">
                    Origin point for all SSH sessions, bastion jump chains, and local/SOCKS5 listeners.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenTunnelsDrawer();
                    }}
                    className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-cyan-500/40 bg-cyan-500/15 py-2 text-xs font-medium text-cyan-200 hover:bg-cyan-500/25"
                  >
                    <ArrowLeftRight className="h-3.5 w-3.5" />
                    Manage SSH Tunnels
                  </button>
                </div>
              ) : inspected.kind === 'session' ? (
                <div className="space-y-3.5">
                  <div>
                    <div className="flex items-center gap-2">
                      <Server className="h-4 w-4 text-cyan-400 shrink-0" />
                      <span className="font-semibold text-white truncate">
                        {inspected.session.name}
                      </span>
                    </div>
                    <p className="mt-1 font-mono text-[11px] text-slate-400 break-all">
                      {inspected.session.username || 'root'}@{inspected.session.host}:
                      {inspected.session.port || 22}
                    </p>
                  </div>

                  {inspected.hopNames.length > 2 && (
                    <div className="rounded-lg border border-indigo-500/30 bg-indigo-500/10 p-2.5 space-y-1">
                      <span className="text-[10px] font-semibold uppercase tracking-wider text-indigo-300">
                        Jump Route ({inspected.hopNames.length - 1} hops)
                      </span>
                      <p className="font-mono text-[11px] text-slate-200 leading-relaxed">
                        {inspected.hopNames.join(' → ')}
                      </p>
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        onConnectSession(inspected.session);
                        onClose();
                      }}
                      className="flex items-center justify-center gap-1.5 rounded-lg bg-indigo-600 py-2 text-xs font-medium text-white hover:bg-indigo-500"
                    >
                      <Terminal className="h-3.5 w-3.5" />
                      Connect
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onConnectSessionSplit(inspected.session);
                        onClose();
                      }}
                      className="flex items-center justify-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 py-2 text-xs font-medium text-slate-200 hover:bg-slate-700"
                    >
                      <Columns className="h-3.5 w-3.5" />
                      Open Split
                    </button>
                  </div>

                  {inspected.tunnels.length > 0 && (
                    <div className="space-y-2 pt-1">
                      <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                        Tunnels via This Host ({inspected.tunnels.length})
                      </span>
                      {inspected.tunnels.map((t) => (
                        <div
                          key={t.id}
                          className="flex items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-950/70 px-2.5 py-2"
                        >
                          <div className="min-w-0">
                            <div className="truncate font-medium text-slate-200">{t.name}</div>
                            <div className="truncate font-mono text-[10px] text-slate-400">
                              :{t.local_port}
                              {t.type !== 'socks5' ? ` → ${t.remote_host}:${t.remote_port}` : ' SOCKS5'}
                            </div>
                          </div>
                          <button
                            type="button"
                            disabled={busyTunnelId === t.id}
                            onClick={() => void handleToggleTunnel(t)}
                            className={`shrink-0 rounded px-2 py-1 text-[10px] font-semibold ${
                              t.running || t.reconnecting
                                ? 'bg-rose-500/20 text-rose-300 hover:bg-rose-500/30'
                                : 'bg-emerald-600 text-white hover:bg-emerald-500'
                            }`}
                          >
                            {busyTunnelId === t.id ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : t.running || t.reconnecting ? (
                              'Stop'
                            ) : (
                              'Start'
                            )}
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ) : inspected.kind === 'tunnel' ? (
                <div className="space-y-3.5">
                  <div>
                    <div className="flex items-center gap-2">
                      <ArrowLeftRight className="h-4 w-4 text-cyan-400 shrink-0" />
                      <span className="font-semibold text-white truncate">
                        {inspected.tunnel.name}
                      </span>
                    </div>
                    <p className="mt-1 font-mono text-[11px] text-slate-300 break-all">
                      {inspected.tunnel.type === 'local'
                        ? `127.0.0.1:${inspected.tunnel.local_port} → ${inspected.tunnel.remote_host}:${inspected.tunnel.remote_port}`
                        : inspected.tunnel.type === 'remote'
                        ? `${inspected.tunnel.remote_host || '127.0.0.1'}:${inspected.tunnel.remote_port} → ${inspected.tunnel.local_host || '127.0.0.1'}:${inspected.tunnel.local_port}`
                        : `SOCKS5 ${inspected.tunnel.local_host || '127.0.0.1'}:${inspected.tunnel.local_port}`}
                    </p>
                  </div>

                  <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3 space-y-1.5 text-[11px]">
                    <div className="flex justify-between">
                      <span className="text-slate-500">Status</span>
                      <span
                        className={
                          inspected.tunnel.running
                            ? 'font-semibold text-emerald-300'
                            : inspected.tunnel.reconnecting
                            ? 'font-semibold text-amber-300'
                            : 'text-slate-400'
                        }
                      >
                        {inspected.tunnel.running
                          ? 'Running'
                          : inspected.tunnel.reconnecting
                          ? `Reconnecting (#${inspected.tunnel.reconnect_count ?? 1})`
                          : 'Stopped'}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">Gateway</span>
                      <span className="font-mono text-slate-200 truncate max-w-[140px]">
                        {inspected.gateway
                          ? inspected.gateway.name
                          : inspected.tunnel.direct_host || 'Direct IP'}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">Active Clients</span>
                      <span className="font-mono text-slate-200">
                        {inspected.tunnel.active_conns || 0}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">Traffic</span>
                      <span className="font-mono text-slate-200">
                        TX {formatBytes(inspected.tunnel.bytes_tx)} · RX{' '}
                        {formatBytes(inspected.tunnel.bytes_rx)}
                      </span>
                    </div>
                  </div>

                  {(inspected.tunnel.last_error || inspected.tunnel.error) && (
                    <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-2.5 text-[11px] text-rose-300 break-all">
                      {inspected.tunnel.last_error || inspected.tunnel.error}
                    </div>
                  )}

                  {actionError && <p className="text-[11px] text-rose-400">{actionError}</p>}

                  <button
                    type="button"
                    disabled={busyTunnelId === inspected.tunnel.id}
                    onClick={() => void handleToggleTunnel(inspected.tunnel)}
                    className={`flex w-full items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold ${
                      inspected.tunnel.running || inspected.tunnel.reconnecting
                        ? 'border border-rose-500/40 bg-rose-600/25 text-rose-200 hover:bg-rose-600/35'
                        : 'bg-emerald-600 text-white hover:bg-emerald-500'
                    }`}
                  >
                    {busyTunnelId === inspected.tunnel.id ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" /> Working...
                      </>
                    ) : inspected.tunnel.running || inspected.tunnel.reconnecting ? (
                      <>
                        <Square className="h-3.5 w-3.5" /> Stop Tunnel
                      </>
                    ) : (
                      <>
                        <Play className="h-3.5 w-3.5" /> Start Tunnel
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenTunnelsDrawer();
                    }}
                    className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 py-2 text-xs font-medium text-slate-200 hover:bg-slate-700"
                  >
                    <Maximize2 className="h-3.5 w-3.5" />
                    Edit in Tunnels Drawer
                  </button>
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="flex items-center gap-2 font-semibold text-white">
                    <Wifi className="h-4 w-4 text-cyan-400" />
                    <span>{inspected.label}</span>
                  </div>
                  <p className="font-mono text-[11px] text-slate-400">{inspected.sublabel}</p>
                  <p className="text-slate-400">Direct IP gateway used by forwarding rules.</p>
                </div>
              )}
            </div>

            <div className="border-t border-slate-800 bg-slate-950/60 px-4 py-2.5 flex items-center justify-between text-[11px] text-slate-400">
              <span className="flex items-center gap-1">
                <Cpu className="h-3 w-3 text-slate-500" />
                {viewMode === 'flow' ? 'Scroll to browse' : 'Scroll to pan · Ctrl+Scroll zoom'}
              </span>
              <button
                type="button"
                onClick={onRefresh}
                className="flex items-center gap-1 text-cyan-300 hover:text-white"
              >
                <RefreshCw className="h-3 w-3" /> Refresh
              </button>
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}
