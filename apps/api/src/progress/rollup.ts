/**
 * Roll-up of progress up the location tree (domain model 8.4).
 * Progress is weighted by value: a node's percent is achieved value over allocated value of everything under it,
 * never a plain average of its children.
 */

export interface RollupNode {
  id: string;
  parentId: string | null;
}

export interface RollupAllocation {
  locationNodeId: string;
  /** Allocated value: quantity x rate. */
  value: number;
  /** Value of work reported done. */
  achieved: number;
  /** Value of work planned done by the data date. */
  planned: number;
}

export interface RollupResult {
  value: number;
  achieved: number;
  planned: number;
  /** Achieved over value, in percent. Null when nothing of value is allocated here. */
  percent: number | null;
  plannedPercent: number | null;
}

export function rollUp(nodes: RollupNode[], allocations: RollupAllocation[]): Map<string, RollupResult> {
  const parentOf = new Map(nodes.map((n) => [n.id, n.parentId]));
  const totals = new Map(nodes.map((n) => [n.id, { value: 0, achieved: 0, planned: 0 }]));
  for (const a of allocations) {
    // Add the allocation to its node and every ancestor.
    const seen = new Set<string>();
    for (let id: string | null | undefined = a.locationNodeId; id && !seen.has(id); id = parentOf.get(id)) {
      seen.add(id);
      const t = totals.get(id);
      if (!t) break;
      t.value += a.value;
      t.achieved += a.achieved;
      t.planned += a.planned;
    }
  }
  const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100_000) / 1000 : null);
  return new Map([...totals.entries()].map(([id, t]) => [id, { ...t, percent: pct(t.achieved, t.value), plannedPercent: pct(t.planned, t.value) }]));
}
