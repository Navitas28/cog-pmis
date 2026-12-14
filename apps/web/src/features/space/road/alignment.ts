import { sweptLine } from "../geometry/corridor";
import type { LocalPoint } from "../geometry/frame";

/**
 * The alignment as the road is drawn (geometry/corridor.ts sweptLine: points where the line doubles back are left out),
 * with each point's chainage in proportion along the line as the API measures it. Gives the point and direction at a
 * chainage, the chainage nearest a point and the chainage a distance along the drawn line, so everything placed along
 * the road sits on it.
 */
export interface AlignmentLine {
  startChainage: number;
  endChainage: number;
  /** Length of the drawn line in metres. */
  lengthM: number;
  /** The drawn points, chainage order. */
  points: LocalPoint[];
  /** The point at a chainage, held to the ends. */
  pointAt(chainage: number): LocalPoint;
  /** The unit direction of travel at a chainage. */
  directionAt(chainage: number): LocalPoint;
  /** The chainage of the point on the line nearest a local point. */
  chainageNear(p: LocalPoint): number;
  /** The chainage `d` metres along the drawn line from its start. */
  chainageAlong(d: number): number;
}

export function alignmentLine(points: LocalPoint[], startChainage: number, endChainage: number): AlignmentLine {
  const swept = sweptLine(points, startChainage, endChainage);
  const line = swept?.points ?? points.slice(0, 1);
  const ch = swept?.chainages ?? [startChainage];
  const along = [0];
  for (let i = 1; i < line.length; i++) along.push(along[i - 1]! + Math.hypot(line[i]![0] - line[i - 1]![0], line[i]![1] - line[i - 1]![1]));
  const lengthM = along.at(-1) ?? 0;

  /** The last index whose value is at or before `v` in a rising list, held to the segments. */
  const segmentOf = (list: number[], v: number) => {
    let lo = 0;
    let hi = list.length - 2;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (list[mid]! <= v) lo = mid;
      else hi = mid - 1;
    }
    return Math.max(0, lo);
  };
  const between = (list: number[], i: number, v: number) => (list[i + 1]! > list[i]! ? Math.min(1, Math.max(0, (v - list[i]!) / (list[i + 1]! - list[i]!))) : 0);

  return {
    startChainage,
    endChainage,
    lengthM,
    points: line,
    pointAt(chainage) {
      if (line.length < 2) return line[0] ?? [0, 0];
      const i = segmentOf(ch, chainage);
      const t = between(ch, i, chainage);
      const a = line[i]!;
      const b = line[i + 1]!;
      return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    },
    directionAt(chainage) {
      if (line.length < 2) return [1, 0];
      const i = segmentOf(ch, chainage);
      const a = line[i]!;
      const b = line[i + 1]!;
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
      return [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
    },
    chainageNear([px, py]) {
      let best = Infinity;
      let bestC = startChainage;
      for (let i = 0; i < line.length - 1; i++) {
        const a = line[i]!;
        const b = line[i + 1]!;
        const dx = b[0] - a[0];
        const dy = b[1] - a[1];
        const t = Math.min(1, Math.max(0, ((px - a[0]) * dx + (py - a[1]) * dy) / (dx * dx + dy * dy)));
        const e = (a[0] + dx * t - px) ** 2 + (a[1] + dy * t - py) ** 2;
        if (e < best) {
          best = e;
          bestC = ch[i]! + (ch[i + 1]! - ch[i]!) * t;
        }
      }
      return bestC;
    },
    chainageAlong(d) {
      if (line.length < 2) return startChainage;
      const i = segmentOf(along, d);
      return ch[i]! + (ch[i + 1]! - ch[i]!) * between(along, i, d);
    },
  };
}
