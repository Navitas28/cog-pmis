/**
 * Item position (domain model 13.3): a derived view per allocation and BOQ item that lines up scope and work.
 * Nothing here is stored. Measured comes from approved measurements, claimed and certified from running bills
 * (ADR 0013); downstream money (ordered, vendor billed) joins when procurement lands.
 *
 * Leaf items carry quantities. Parent items roll up by value only, because quantities in different units cannot
 * be added. AI figures cover only the allocations that have an AI estimate, so unseen work never dilutes them.
 */

export interface PositionItemInput {
  id: string;
  parentId: string | null;
  /** Leaf quantity and rate; null on parent items. */
  quantity: number | null;
  rate: number | null;
  /** What the item was confirmed at; defaults to the quantity (draft items). Zero for non-tendered items. */
  originalQuantity?: number | null;
  /** Net quantity change waiting on submitted variations. */
  pendingQuantity?: number;
}

export interface PositionAllocationInput {
  id: string;
  boqItemId: string;
  quantity: number;
  /** Quantity planned done by the data date, from the active baseline. */
  planned: number;
  /** Cumulative reported quantity. */
  reported: number;
  /** Latest AI estimate in percent of the allocation, or null when none. */
  aiPercent: number | null;
  /** Approved measured quantity (measurement book). */
  measured?: number;
  /** Claimed up-to-date on the latest bill sent to the customer. */
  claimed?: number;
  /** Certified up-to-date on the latest certified bill, and its amount. */
  certified?: number;
  certifiedAmount?: number;
}

export interface MoneyFigures {
  measuredQuantity: number | null;
  claimedQuantity: number | null;
  certifiedQuantity: number | null;
  /** Certified beyond what is measured (normally certified <= measured <= reported, domain model 12.1). */
  certifiedOverMeasured: boolean;
}

export interface WorkFigures {
  plannedPercent: number | null;
  reportedPercent: number | null;
  /** AI estimate in percent of the work it covers. */
  aiPercent: number | null;
  /** Reported minus AI estimate over the same work, in percentage points. */
  aiVariance: number | null;
}

export interface ItemPositionRow extends WorkFigures, MoneyFigures {
  id: string;
  originalQuantity: number | null;
  /** Original plus approved variations; equal to original until variations exist. */
  currentQuantity: number | null;
  /** Current minus original: the approved variation quantity. */
  approvedVariationQuantity: number | null;
  /** Net quantity waiting on submitted variations. */
  pendingQuantity: number | null;
  /** Placed or reported beyond the current quantity, on lines of a variation not approved yet. */
  aheadQuantity: number | null;
  aheadOfApproval: boolean;
  allocatedQuantity: number | null;
  unallocatedQuantity: number | null;
  plannedQuantity: number | null;
  reportedQuantity: number | null;
  aiQuantity: number | null;
  /** Quantity of the allocations the AI estimate covers. */
  aiCoveredQuantity: number | null;
  value: number;
  plannedValue: number;
  reportedValue: number;
  /** Certified amount up to date; rolls up to parents. */
  certifiedValue: number;
}

export interface AllocationPositionRow extends WorkFigures, MoneyFigures {
  id: string;
  quantity: number;
  plannedQuantity: number;
  reportedQuantity: number;
  aiQuantity: number | null;
  certifiedValue: number;
}

const r4 = (n: number) => Math.round(n * 10_000) / 10_000;
const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 10_000) / 100 : null);

function work(t: { base: number; planned: number; reported: number; aiBase: number; ai: number; aiReported: number }): WorkFigures {
  const aiPercent = pct(t.ai, t.aiBase);
  return {
    plannedPercent: pct(t.planned, t.base),
    reportedPercent: pct(t.reported, t.base),
    aiPercent,
    aiVariance: t.aiBase > 0 ? Math.round(((t.aiReported - t.ai) / t.aiBase) * 10_000) / 100 : null,
  };
}

export function itemPosition(items: PositionItemInput[], allocations: PositionAllocationInput[]): { items: ItemPositionRow[]; allocations: AllocationPositionRow[] } {
  const qty = new Map(items.map((i) => [i.id, { allocated: 0, planned: 0, reported: 0, aiBase: 0, ai: 0, aiReported: 0, measured: 0, claimed: 0, certified: 0 }]));
  const val = new Map(items.map((i) => [i.id, { base: 0, planned: 0, reported: 0, aiBase: 0, ai: 0, aiReported: 0, certified: 0, overMeasured: false }]));
  const byId = new Map(items.map((i) => [i.id, i]));

  const allocRows: AllocationPositionRow[] = allocations.map((a) => {
    const aiQuantity = a.aiPercent === null ? null : (a.aiPercent / 100) * a.quantity;
    const overMeasured = (a.certified ?? 0) > (a.measured ?? 0) + 1e-6;
    const q = qty.get(a.boqItemId);
    if (q) {
      q.measured += a.measured ?? 0;
      q.claimed += a.claimed ?? 0;
      q.certified += a.certified ?? 0;
      q.allocated += a.quantity;
      q.planned += a.planned;
      q.reported += a.reported;
      if (aiQuantity !== null) {
        q.aiBase += a.quantity;
        q.ai += aiQuantity;
        q.aiReported += a.reported;
      }
    }
    // Values roll up the BOQ tree from the leaf item to every ancestor.
    const rate = byId.get(a.boqItemId)?.rate ?? 0;
    const seen = new Set<string>();
    for (let id: string | null | undefined = a.boqItemId; id && !seen.has(id); id = byId.get(id)?.parentId) {
      seen.add(id);
      const v = val.get(id);
      if (!v) break;
      v.planned += a.planned * rate;
      v.reported += a.reported * rate;
      v.certified += a.certifiedAmount ?? 0;
      v.overMeasured ||= overMeasured;
      if (aiQuantity !== null) {
        v.aiBase += a.quantity * rate;
        v.ai += aiQuantity * rate;
        v.aiReported += a.reported * rate;
      }
    }
    return {
      id: a.id,
      quantity: a.quantity,
      plannedQuantity: r4(a.planned),
      reportedQuantity: r4(a.reported),
      aiQuantity: aiQuantity === null ? null : r4(aiQuantity),
      measuredQuantity: r4(a.measured ?? 0),
      claimedQuantity: r4(a.claimed ?? 0),
      certifiedQuantity: r4(a.certified ?? 0),
      certifiedOverMeasured: overMeasured,
      certifiedValue: Math.round((a.certifiedAmount ?? 0) * 100) / 100,
      ...work({ base: a.quantity, planned: a.planned, reported: a.reported, aiBase: aiQuantity === null ? 0 : a.quantity, ai: aiQuantity ?? 0, aiReported: a.reported }),
    };
  });

  // Scope value (current quantity x rate) also rolls up, including unallocated quantity.
  for (const i of items) {
    if (i.quantity === null) continue;
    const seen = new Set<string>();
    for (let id: string | null | undefined = i.id; id && !seen.has(id); id = byId.get(id)?.parentId) {
      seen.add(id);
      const v = val.get(id);
      if (!v) break;
      v.base += i.quantity * (i.rate ?? 0);
    }
  }

  const itemRows: ItemPositionRow[] = items.map((i) => {
    const v = val.get(i.id)!;
    const values = {
      value: Math.round(v.base * 100) / 100,
      plannedValue: Math.round(v.planned * 100) / 100,
      reportedValue: Math.round(v.reported * 100) / 100,
      certifiedValue: Math.round(v.certified * 100) / 100,
      certifiedOverMeasured: v.overMeasured,
    };
    if (i.quantity === null) {
      return {
        id: i.id,
        originalQuantity: null,
        currentQuantity: null,
        approvedVariationQuantity: null,
        pendingQuantity: null,
        aheadQuantity: null,
        aheadOfApproval: false,
        allocatedQuantity: null,
        unallocatedQuantity: null,
        plannedQuantity: null,
        reportedQuantity: null,
        aiQuantity: null,
        aiCoveredQuantity: null,
        measuredQuantity: null,
        claimedQuantity: null,
        certifiedQuantity: null,
        ...values,
        ...work(v),
      };
    }
    const q = qty.get(i.id)!;
    const original = i.originalQuantity === undefined ? i.quantity : i.originalQuantity;
    const ahead = r4(Math.max(0, q.allocated - i.quantity, q.reported - i.quantity));
    return {
      id: i.id,
      originalQuantity: original,
      currentQuantity: i.quantity,
      approvedVariationQuantity: original === null ? null : r4(i.quantity - original),
      pendingQuantity: r4(i.pendingQuantity ?? 0),
      aheadQuantity: ahead,
      aheadOfApproval: ahead > 1e-6,
      allocatedQuantity: r4(q.allocated),
      unallocatedQuantity: r4(i.quantity - q.allocated),
      plannedQuantity: r4(q.planned),
      reportedQuantity: r4(q.reported),
      aiQuantity: q.aiBase > 0 ? r4(q.ai) : null,
      aiCoveredQuantity: q.aiBase > 0 ? r4(q.aiBase) : null,
      measuredQuantity: r4(q.measured),
      claimedQuantity: r4(q.claimed),
      certifiedQuantity: r4(q.certified),
      ...values,
      ...work({ base: i.quantity, planned: q.planned, reported: q.reported, aiBase: q.aiBase, ai: q.ai, aiReported: q.aiReported }),
    };
  });
  return { items: itemRows, allocations: allocRows };
}
