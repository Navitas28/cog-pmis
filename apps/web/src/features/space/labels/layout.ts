/** A label to place, in screen pixels: its anchor (centre) and size, and its priority (higher wins a clash). */
export interface LabelBox {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  priority: number;
}

/** Where a label goes, and whether it shows: labels never overlap, so a lower priority one that would is hidden. */
export interface PlacedLabel {
  id: string;
  x: number;
  y: number;
  visible: boolean;
}

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Boxes that only touch do not overlap. */
const overlaps = (a: Box, b: Box) => Math.abs(a.x - b.x) * 2 < a.w + b.w && Math.abs(a.y - b.y) * 2 < a.h + b.h;

/**
 * Places labels without overlap, highest priority first. One result per item, in the order given.
 *
 * Greedy: labels are placed by priority, ties in the order given, so the same input always gives the same layout. A
 * label that clashes with one already placed gets one nudge: just above that label, else just below it, if the spot
 * is free; otherwise it is hidden (and keeps its anchor as its position).
 */
export function layoutLabels(items: LabelBox[]): PlacedLabel[] {
  const order = items.map((_, i) => i).sort((a, b) => items[b]!.priority - items[a]!.priority || a - b);
  const placed: Box[] = [];
  const out: PlacedLabel[] = items.map((l) => ({ id: l.id, x: l.x, y: l.y, visible: false }));
  const free = (b: Box) => !placed.some((p) => overlaps(p, b));

  for (const i of order) {
    const item = items[i]!;
    const clash = placed.find((p) => overlaps(p, item));
    const spot = !clash
      ? item
      : [clash.y - (clash.h + item.h) / 2, clash.y + (clash.h + item.h) / 2].map((y) => ({ ...item, y })).find(free);
    if (!spot) continue;
    placed.push(spot);
    out[i] = { id: item.id, x: spot.x, y: spot.y, visible: true };
  }
  return out;
}
