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
  /** Present when an AI estimate exists for this allocation: value of work the AI sees as done. */
  ai?: { estimated: number };
}

/**
 * Reported vs AI estimate (domain model 12.4), over only the allocations that have an AI estimate,
 * so work the AI has not looked at never dilutes the comparison.
 */
export interface AiRollup {
  /** Allocated value the AI has an estimate for. */
  value: number;
  /** AI estimate in percent of that value. */
  percent: number;
  /** Reported progress in percent of the same value. */
  reportedPercent: number;
  /** Reported minus AI, in percentage points. Positive means the site reports more than the AI sees. */
  variance: number;
}

export interface RollupResult {
  value: number;
  achieved: number;
  planned: number;
  /** Achieved over value, in percent. Null when nothing of value is allocated here. */
  percent: number | null;
  plannedPercent: number | null;
  ai: AiRollup | null;
}

export function rollUp(nodes: RollupNode[], allocations: RollupAllocation[]): Map<string, RollupResult> {
  const parentOf = new Map(nodes.map((n) => [n.id, n.parentId]));
  const totals = new Map(nodes.map((n) => [n.id, { value: 0, achieved: 0, planned: 0, aiValue: 0, aiEstimated: 0, aiReported: 0 }]));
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
      if (a.ai) {
        t.aiValue += a.value;
        t.aiEstimated += a.ai.estimated;
        t.aiReported += a.achieved;
      }
    }
  }
  const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100_000) / 1000 : null);
  const ai = (t: { aiValue: number; aiEstimated: number; aiReported: number }): AiRollup | null => {
    if (!(t.aiValue > 0)) return null;
    const percent = pct(t.aiEstimated, t.aiValue)!;
    const reportedPercent = pct(t.aiReported, t.aiValue)!;
    return { value: t.aiValue, percent, reportedPercent, variance: Math.round((reportedPercent - percent) * 1000) / 1000 };
  };
  return new Map(
    [...totals.entries()].map(([id, t]) => [
      id,
      { value: t.value, achieved: t.achieved, planned: t.planned, percent: pct(t.achieved, t.value), plannedPercent: pct(t.planned, t.value), ai: ai(t) },
    ]),
  );
}
