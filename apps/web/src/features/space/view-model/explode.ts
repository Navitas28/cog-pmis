import type { FloorPrism } from "../geometry/massing";

/**
 * How far each level lifts when the stack is exploded, in metres, by node id. 0 at factor 0; at factor 1 each level
 * sits a gap above the one below. Levels keep their order and the lowest stays put.
 */
export function explodeOffsets(_prisms: FloorPrism[], _factor: number): Map<string, number> {
  throw new Error("not implemented");
}
