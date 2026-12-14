import type { SpaceLane, SpaceNode } from "@pmis/shared";

/** A node that stands for a stretch of road: from before to. Structures at a point (from = to) are not stretches. */
export const isStretch = (n: SpaceNode): n is SpaceNode & { fromChainage: number; toChainage: number } =>
  n.fromChainage !== null && n.toChainage !== null && n.toChainage > n.fromChainage;

/** Whether a node's side covers a lane: a node on both sides, or with no side, covers both. */
export const onLane = (n: SpaceNode, lane: SpaceLane) => !n.side || n.side === "both" || n.side === lane;

/**
 * The node a click at a chainage on a lane selects: the deepest stretch node that holds the chainage on that lane (a
 * segment before its stretch, a stretch before its package). The road's end chainage counts as inside the last stretch.
 */
export function nodeAtChainage(nodes: SpaceNode[], chainage: number, lane: SpaceLane): SpaceNode | null {
  let best: SpaceNode | null = null;
  for (const n of nodes) {
    if (!isStretch(n) || !onLane(n, lane)) continue;
    if (chainage < n.fromChainage || chainage > n.toChainage) continue;
    if (chainage === n.toChainage && nodes.some((m) => m !== n && isStretch(m) && m.depth === n.depth && m.fromChainage === chainage && onLane(m, lane))) continue;
    if (!best || n.depth > best.depth) best = n;
  }
  return best;
}

/** Stretch nodes with stretch nodes under them (a package, its stretches): the ones labelled on the road at all times. */
export function groupingStretches(nodes: SpaceNode[]): (SpaceNode & { fromChainage: number; toChainage: number })[] {
  const parents = new Set(nodes.filter(isStretch).map((n) => n.parentId));
  return nodes.filter(isStretch).filter((n) => parents.has(n.id));
}
