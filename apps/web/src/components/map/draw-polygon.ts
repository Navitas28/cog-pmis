import type { Polygon } from "geojson";
import type { Pos } from "./geo";

/**
 * Drawing a polygon on a map (the site boundary, a building footprint): clicks add corners, a double-click or a click
 * on the first corner closes it, undo takes the last corner off. Pure state, so SiteMap and BuildingSetup share it and
 * it is tested without a map.
 */
export interface DrawState {
  corners: Pos[];
  closed: boolean;
}

export type DrawEvent =
  /** A click at a position. `nearLast` and `nearFirst` say it lands within a few pixels of the last or first corner. */
  | { type: "click"; at: Pos; nearLast?: boolean; nearFirst?: boolean }
  | { type: "close" }
  | { type: "undo" }
  | { type: "reset"; corners?: Pos[] };

export const EMPTY_DRAWING: DrawState = { corners: [], closed: false };

/** The drawing after an event. */
export function drawReducer(_state: DrawState, _event: DrawEvent): DrawState {
  throw new Error("not implemented");
}

/** The closed polygon (ring ending where it starts), or null while it has fewer than 3 corners or is not closed. */
export function drawnPolygon(_state: DrawState): Polygon | null {
  throw new Error("not implemented");
}
