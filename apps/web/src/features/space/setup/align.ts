/**
 * Lining sheets up (docs/plans/drawing-driven-3d.md, phase 2): the sheets of one set draw the same site, each somewhere
 * else on its own canvas. The texts they share (room names, lift and duct labels, sizes) say how far: every pair of equal
 * texts votes for a shift, and the shift that explains the most different spots wins. Moves only, no turning.
 */
export interface SheetText {
  s: string;
  x: number;
  y: number;
}

export interface Alignment {
  /** Add to a point of the base sheet to get the same spot on the other sheet, in drawing units. */
  shift: [number, number];
  /** How many spots of the base sheet were found again. */
  matches: number;
  /** False when another shift explains nearly as many, as with identical neighbouring buildings. */
  clear: boolean;
}

/** Fewer spots than this is chance. */
const MIN_MATCHES = 5;
/** A text so common that it says nothing about where it is. */
const TOO_COMMON = 400;

const norm = (s: string) => s.replace(/\\[A-Za-z][^;]*;|[{}\s]/g, "").toUpperCase();

/** `base` is the texts inside the boxed buildings, `other` all texts of the other sheet. */
export function alignByTexts(base: readonly SheetText[], other: readonly SheetText[], metresPerUnit: number): Alignment | null {
  const where = new Map<string, SheetText[]>();
  for (const t of other) {
    const k = norm(t.s);
    if (k.length < 3) continue;
    const list = where.get(k);
    if (list) list.push(t);
    else where.set(k, [t]);
  }
  // Shifts within 0.2 m of each other are the same shift.
  const cell = 0.2 / metresPerUnit;
  const votes = new Map<string, { spots: Set<number>; dx: number[]; dy: number[] }>();
  base.forEach((t, i) => {
    const list = where.get(norm(t.s));
    if (!list || list.length > TOO_COMMON) return;
    for (const u of list) {
      const dx = u.x - t.x;
      const dy = u.y - t.y;
      const key = `${Math.round(dx / cell)},${Math.round(dy / cell)}`;
      let v = votes.get(key);
      if (!v) votes.set(key, (v = { spots: new Set(), dx: [], dy: [] }));
      v.spots.add(i);
      v.dx.push(dx);
      v.dy.push(dy);
    }
  });
  const ranked = [...votes.values()].sort((a, b) => b.spots.size - a.spots.size);
  const best = ranked[0];
  if (!best || best.spots.size < MIN_MATCHES) return null;
  const median = (v: number[]) => [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)]!;
  const shift: [number, number] = [median(best.dx), median(best.dy)];
  // The neighbouring cells are the same shift split by rounding; only one clearly elsewhere is a rival.
  const rival = ranked.find((v) => Math.hypot(median(v.dx) - shift[0], median(v.dy) - shift[1]) > 2 * cell);
  return { shift, matches: best.spots.size, clear: !rival || rival.spots.size < best.spots.size * 0.8 };
}
