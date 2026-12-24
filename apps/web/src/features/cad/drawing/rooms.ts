/**
 * Rooms proposed from a plan (docs/plans/drawing-driven-3d.md, phase 4): at every text that names a room, the outline the
 * wall lines around it enclose. The person reviews the list before anything is created.
 */
import type { LayerBatch } from "./build";
import { faceAt } from "./faces";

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
  texts: readonly { s: string; x: number; y: number; h: number; ax?: "center" | "right"; ay?: "middle" | "top" }[],
  box: readonly [number, number, number, number],
  metresPerUnit: number,
  /** The words that name a room, as patterns; from the vertical pack. */
  roomNames: readonly string[],
): ProposedRoom[] {
  if (!roomNames.length) return [];
  const roomName = new RegExp(`\\b(${roomNames.join("|")})\\b`, "i");
  const seen = new Set<string>();
  const rooms: ProposedRoom[] = [];
  for (const t of texts) {
    const name = t.s.trim();
    if (name.length > 40 || !roomName.test(name)) continue;
    if (t.x < box[0] || t.x > box[2] || t.y < box[1] || t.y > box[3]) continue;
    // A point inside the word rather than at its corner, which can sit on a wall.
    // Which way the word runs from its anchor depends on how the text is aligned.
    const dx = t.ax === "right" ? -2 * t.h : t.ax === "center" ? 0 : 2 * t.h;
    const dy = t.ay === "top" ? -t.h / 2 : t.ay === "middle" ? 0 : t.h / 2;
    const face = faceAt(batches, layers, t.x + dx, t.y + dy, { unitsPerMetre: 1 / metresPerUnit, gapM: 0.6 });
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
