import type { SpaceNode, SpacePackConfig, SpacePolygon } from "@pmis/shared";
import { toLocal, type LocalPoint, type Origin } from "./frame";

/**
 * One level node of a column node (the pack's `space.level` and `space.column` types) as a prism: its footprint ring in local metres (counter-clockwise, not repeating the first
 * point) between its base and top elevations in metres from ground level (negative below ground).
 */
export interface LevelPrism {
  nodeId: string;
  /** The column node the level belongs to. */
  columnId: string;
  ring: LocalPoint[];
  baseM: number;
  topM: number;
}

/** The outer ring of a footprint in local metres: counter-clockwise, without the closing corner or repeated corners. */
function localRing(footprint: SpacePolygon, origin: Origin): LocalPoint[] {
  const ring: LocalPoint[] = [];
  for (const p of footprint.coordinates[0] ?? []) {
    const q = toLocal(origin, p);
    const last = ring[ring.length - 1];
    if (!last || last[0] !== q[0] || last[1] !== q[1]) ring.push(q);
  }
  while (ring.length > 1 && ring[0]![0] === ring[ring.length - 1]![0] && ring[0]![1] === ring[ring.length - 1]![1]) ring.pop();
  let area2 = 0;
  for (let i = 0; i < ring.length; i++) {
    const [x1, y1] = ring[i]!;
    const [x2, y2] = ring[(i + 1) % ring.length]!;
    area2 += x1 * y2 - x2 * y1;
  }
  return area2 < 0 ? ring.reverse() : ring;
}

/**
 * The prisms of every level node with a shape (base elevation and height) and a resolved footprint, for a `stack` pack.
 * Node types come from `space` (column, level), never from words in code. Empty for a `corridor` pack.
 *
 * A level belongs to its nearest ancestor of the column type; a level outside any column is not drawn. Prisms come
 * grouped by column, columns in the order the nodes give them (tree order), and bottom up within a column.
 */
export function buildMassing(nodes: SpaceNode[], space: SpacePackConfig, origin: Origin): LevelPrism[] {
  if (space.kind !== "stack") return [];
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const columnOrder = new Map(nodes.filter((n) => n.nodeType === space.column).map((n, i) => [n.id, i]));
  const columnOf = (node: SpaceNode): string | null => {
    const seen = new Set<string>();
    for (let p = node.parentId ? byId.get(node.parentId) : undefined; p && !seen.has(p.id); p = p.parentId ? byId.get(p.parentId) : undefined) {
      if (p.nodeType === space.column) return p.id;
      seen.add(p.id);
    }
    return null;
  };

  const prisms: LevelPrism[] = [];
  for (const node of nodes) {
    if (node.nodeType !== space.level) continue;
    const base = node.shape?.baseElevationM;
    const height = node.shape?.heightM;
    const columnId = columnOf(node);
    if (base == null || height == null || !node.resolvedFootprint || !columnId) continue;
    const ring = localRing(node.resolvedFootprint, origin);
    if (ring.length < 3) continue;
    prisms.push({ nodeId: node.id, columnId, ring, baseM: base, topM: base + height });
  }
  return prisms.sort((a, b) => columnOrder.get(a.columnId)! - columnOrder.get(b.columnId)! || a.baseM - b.baseM);
}
