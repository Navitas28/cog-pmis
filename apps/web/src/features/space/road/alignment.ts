import type { LocalPoint } from "../geometry/frame";

/**
 * The alignment as a measured line: chainage in proportion along it from start to end, as the API and sweepCorridor
 * measure it. Gives the point and direction at a chainage and the chainage nearest a point.
 */
export interface AlignmentLine {
  startChainage: number;
  endChainage: number;
  lengthM: number;
  /** The point at a chainage, held to the ends. */
  pointAt(chainage: number): LocalPoint;
  /** The unit direction of travel at a chainage. */
  directionAt(chainage: number): LocalPoint;
  /** The chainage of the point on the line nearest a local point. */
  chainageNear(p: LocalPoint): number;
}

export function alignmentLine(points: LocalPoint[], startChainage: number, endChainage: number): AlignmentLine {
  const line: LocalPoint[] = [];
  for (const p of points) {
    const last = line.at(-1);
    if (!last || last[0] !== p[0] || last[1] !== p[1]) line.push(p);
  }
  const along = [0];
  for (let i = 1; i < line.length; i++) along.push(along[i - 1]! + Math.hypot(line[i]![0] - line[i - 1]![0], line[i]![1] - line[i - 1]![1]));
  const lengthM = along.at(-1) ?? 0;
  const span = endChainage - startChainage;
  const toAlong = (c: number) => (span ? ((c - startChainage) / span) * lengthM : 0);
  const toChainage = (d: number) => (lengthM ? startChainage + (d / lengthM) * span : startChainage);

  /** The segment holding a distance along the line, by binary search. */
  const segmentOf = (d: number) => {
    let lo = 0;
    let hi = line.length - 2;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (along[mid]! <= d) lo = mid;
      else hi = mid - 1;
    }
    return Math.max(0, lo);
  };

  return {
    startChainage,
    endChainage,
    lengthM,
    pointAt(chainage) {
      if (line.length < 2) return line[0] ?? [0, 0];
      const d = Math.min(lengthM, Math.max(0, toAlong(chainage)));
      const i = segmentOf(d);
      const a = line[i]!;
      const b = line[i + 1]!;
      const t = (d - along[i]!) / (along[i + 1]! - along[i]!);
      return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    },
    directionAt(chainage) {
      if (line.length < 2) return [1, 0];
      const i = segmentOf(Math.min(lengthM, Math.max(0, toAlong(chainage))));
      const a = line[i]!;
      const b = line[i + 1]!;
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
      return [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
    },
    chainageNear([px, py]) {
      let best = Infinity;
      let bestD = 0;
      for (let i = 0; i < line.length - 1; i++) {
        const a = line[i]!;
        const b = line[i + 1]!;
        const dx = b[0] - a[0];
        const dy = b[1] - a[1];
        const l2 = dx * dx + dy * dy;
        const t = Math.min(1, Math.max(0, ((px - a[0]) * dx + (py - a[1]) * dy) / l2));
        const ex = a[0] + dx * t - px;
        const ey = a[1] + dy * t - py;
        const e = ex * ex + ey * ey;
        if (e < best) {
          best = e;
          bestD = along[i]! + t * Math.sqrt(l2);
        }
      }
      return toChainage(bestD);
    },
  };
}
