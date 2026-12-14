import type { LocalPoint, Vec3 } from "../geometry/frame";
import type { CameraPose } from "./camera-presets";

/** A camera flight along the road: its length in seconds and the pose at any second of it. */
export interface FlyPath {
  durationS: number;
  /** Metres along the line at `t` seconds, clamped to the flight. */
  distanceAt(t: number): number;
  /** The pose `t` seconds in, clamped to the flight; the camera looks ahead along the alignment. */
  at(t: number): CameraPose;
}

export interface FlyOptions {
  /** Scene height of the road at a distance along the line (terrain); 0 everywhere when not given. */
  groundAt?: (distanceM: number) => number;
  /** How far behind the point reached the camera trails, how high it flies and how far ahead it looks, in metres. */
  behindM?: number;
  heightM?: number;
  aheadM?: number;
}

/** Half the stretch of road each end of the camera averages over, in metres: the wider, the softer the bends. */
const SMOOTH_HALF_M = 180;
const SAMPLES = 41;

/**
 * A flight along the alignment (local metres, chainage order) at `speed` metres per second, above and behind the road.
 * The camera and its target each sit at the average of the line over a stretch of road (a moving average with a tent's weights), so they glide
 * through bends instead of turning on the spot; past the ends the line runs straight on.
 */
export function flyPath(alignmentLocal: LocalPoint[], speed: number, options: FlyOptions = {}): FlyPath {
  const { groundAt = () => 0, behindM = 70, heightM = 26, aheadM = 90 } = options;
  const line = distinct(alignmentLocal);
  const along = [0];
  for (let i = 1; i < line.length; i++) along.push(along[i - 1]! + Math.hypot(line[i]![0] - line[i - 1]![0], line[i]![1] - line[i - 1]![1]));
  const length = along.at(-1) ?? 0;
  const durationS = speed > 0 ? length / speed : 0;

  /** The point `d` metres along the line, straight on past either end. */
  const pointAt = (d: number): LocalPoint => {
    if (line.length < 2) return line[0] ?? [0, 0];
    let i = 0;
    while (i < line.length - 2 && along[i + 1]! < d) i++;
    const a = line[i]!;
    const b = line[i + 1]!;
    const t = (d - along[i]!) / (along[i + 1]! - along[i]!);
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  };

  /** The line and its ground averaged over [centre - half, centre + half], as a scene position. */
  const average = (centre: number): Vec3 => {
    let x = 0;
    let y = 0;
    let h = 0;
    let sum = 0;
    for (let k = 0; k < SAMPLES; k++) {
      const offset = -1 + (2 * k) / (SAMPLES - 1);
      // A tent: the road near the centre weighs most, so the turn eases in and out.
      const w = 1 - Math.abs(offset) + 1e-3;
      const d = centre + offset * SMOOTH_HALF_M;
      const p = pointAt(d);
      x += w * p[0];
      y += w * p[1];
      h += w * groundAt(Math.min(length, Math.max(0, d)));
      sum += w;
    }
    return [x / sum, h / sum, -y / sum];
  };

  const distanceAt = (t: number) => Math.min(length, Math.max(0, t * speed));

  return {
    durationS,
    distanceAt,
    at(t) {
      const d = distanceAt(t);
      const target = average(d + aheadM);
      const base = average(d - behindM);
      return { position: [base[0], base[1] + heightM, base[2]], target };
    },
  };
}

function distinct(line: LocalPoint[]): LocalPoint[] {
  const out: LocalPoint[] = [];
  for (const p of line) {
    const last = out.at(-1);
    if (!last || last[0] !== p[0] || last[1] !== p[1]) out.push(p);
  }
  return out;
}
