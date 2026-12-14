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

/** A box in screen pixels by its centre and size, such as a control floating over the canvas. */
export type Box = Pick<LabelBox, "x" | "y" | "w" | "h">;

/** Boxes that only touch do not overlap (to a hair, so a label slid to touch another is not taken as on it). */
const TOUCH = 1e-6;
const overlaps = (a: Box, b: Box) => Math.abs(a.x - b.x) * 2 < a.w + b.w - TOUCH && Math.abs(a.y - b.y) * 2 < a.h + b.h - TOUCH;

/** A nudged label moves at most this many of its own heights from its anchor, so its leader still reads. */
const MAX_NUDGE = 1.5;

/**
 * Places labels without overlap, highest priority first. One result per item, in the order given.
 *
 * Greedy: labels are placed by priority, ties in the order given, so the same input always gives the same layout. A
 * label on an obstacle (the chrome over the canvas) is hidden. A label that clashes with ones already placed slides
 * past them to its own side (below when its anchor is lower on screen than the label it meets, else above), so
 * stacked labels keep their order on screen; if that takes it more than MAX_NUDGE of its height from its anchor, or
 * onto an obstacle, it is hidden (and keeps its anchor as its position).
 */
export function layoutLabels(items: LabelBox[], obstacles: readonly Box[] = []): PlacedLabel[] {
  const order = items.map((_, i) => i).sort((a, b) => items[b]!.priority - items[a]!.priority || a - b);
  const placed: Box[] = [];
  const out: PlacedLabel[] = items.map((l) => ({ id: l.id, x: l.x, y: l.y, visible: false }));
  const clear = (b: Box) => !obstacles.some((o) => overlaps(o, b));

  for (const i of order) {
    const item = items[i]!;
    let spot: Box = item;
    let down: boolean | null = null;
    let fits = true;
    // Each step moves the spot one way only, past the label it meets, so the slide always ends.
    for (let clash = placed.find((p) => overlaps(p, spot)); clash; clash = placed.find((p) => overlaps(p, spot))) {
      down ??= item.y >= clash.y;
      const gap = (clash.h + item.h) / 2;
      const y = down ? Math.max(spot.y, clash.y + gap) : Math.min(spot.y, clash.y - gap);
      if (y === spot.y || Math.abs(y - item.y) > MAX_NUDGE * item.h) {
        fits = false;
        break;
      }
      spot = { ...item, y };
    }
    if (!fits || !clear(spot)) continue;
    placed.push(spot);
    out[i] = { id: item.id, x: spot.x, y: spot.y, visible: true };
  }
  return out;
}
