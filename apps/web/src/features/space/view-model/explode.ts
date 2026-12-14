import type { LevelPrism } from "../geometry/massing";

/** The gap between exploded levels, as a share of the column's typical (median) level height. */
const GAP_SHARE = 0.75;

/**
 * How far each level lifts when the stack is exploded, in metres, by node id. 0 at factor 0; at factor 1 each level
 * sits a gap (0.75 of the column's typical level height) above the one below. Linear in the factor, which is clamped to
 * 0..1, so an eased factor gives an eased slide. Levels keep their order, the lowest stays put, and each column
 * explodes on its own.
 */
export function explodeOffsets(prisms: LevelPrism[], factor: number): Map<string, number> {
  const f = Math.min(1, Math.max(0, factor));
  const columns = new Map<string, LevelPrism[]>();
  for (const p of prisms) columns.set(p.columnId, [...(columns.get(p.columnId) ?? []), p]);
  const offsets = new Map<string, number>();
  for (const levels of columns.values()) {
    const gap = GAP_SHARE * median(levels.map((l) => l.topM - l.baseM));
    [...levels].sort((a, b) => a.baseM - b.baseM).forEach((l, i) => offsets.set(l.nodeId, i * gap * f));
  }
  return new Map(prisms.map((p) => [p.nodeId, offsets.get(p.nodeId)!]));
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}
