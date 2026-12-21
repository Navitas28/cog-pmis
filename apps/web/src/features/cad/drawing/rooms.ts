/**
 * Rooms proposed from a plan (docs/plans/drawing-driven-3d.md, phase 4): at every text that names a room, the outline the
 * wall lines around it enclose. The person reviews the list before anything is created.
 */
import type { LayerBatch } from "./build";
import { faceAt } from "./faces";

/** Words that name a room on a building plan. */
export const ROOM_NAME = /\b(living|bed ?room|m[.]? ?bed|kitchen|dining|toilet|bath|utility|lobby|balcony|study|store|foyer|pooja|puja|office|shop|hall|room|lounge|wc)\b/i;
/** Layers whose lines bound a room; fittings count, since plans often leave door openings. */
export const ROOM_LAYERS = /wall|col.?hatch|column|door|window|beam|furn|fixture|plumb/i;

const MIN_M2 = 1.5;
const MAX_M2 = 60;

export interface ProposedRoom {
  name: string;
  /** x, y pairs in drawing units. */
  ring: number[];
  areaM2: number;
}

export function proposeRooms(
  batches: readonly LayerBatch[],
  layers: ReadonlySet<number>,
  texts: readonly { s: string; x: number; y: number; h: number }[],
  box: readonly [number, number, number, number],
  metresPerUnit: number,
): ProposedRoom[] {
  const seen = new Set<string>();
  const rooms: ProposedRoom[] = [];
  for (const t of texts) {
    const name = t.s.trim();
    if (name.length > 40 || !ROOM_NAME.test(name)) continue;
    if (t.x < box[0] || t.x > box[2] || t.y < box[1] || t.y > box[3]) continue;
    // A point inside the word rather than at its corner, which can sit on a wall.
    const face = faceAt(batches, layers, t.x + t.h * 2, t.y + t.h / 2, { unitsPerMetre: 1 / metresPerUnit, gapM: 0.6 });
    if (!face.ok || face.areaM2 < MIN_M2 || face.areaM2 > MAX_M2) continue;
    // Two words in one room give the same outline.
    const xs = face.ring.filter((_, i) => i % 2 === 0);
    const ys = face.ring.filter((_, i) => i % 2 === 1);
    const key = `${Math.round((Math.min(...xs) + Math.max(...xs)) * metresPerUnit)},${Math.round((Math.min(...ys) + Math.max(...ys)) * metresPerUnit)},${Math.round(face.areaM2)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    rooms.push({ name, ring: face.ring, areaM2: face.areaM2 });
  }
  return rooms.sort((a, b) => b.areaM2 - a.areaM2);
}
