import type { SpaceNode, SpacePackConfig } from "@pmis/shared";
import type { LocalPoint, Origin } from "./frame";

/**
 * One level of a column as a prism: its footprint ring in local metres (counter-clockwise, not repeating the first
 * point) between its base and top elevations in metres from ground level (negative below ground).
 */
export interface FloorPrism {
  nodeId: string;
  /** The column node (tower) the level belongs to. */
  towerId: string;
  ring: LocalPoint[];
  baseM: number;
  topM: number;
}

/**
 * The prisms of every level node with a shape (base elevation and height) and a resolved footprint, for a `stack` pack.
 * Node types come from `space` (column, level), never from words in code. Empty for a `corridor` pack.
 */
export function buildMassing(_nodes: SpaceNode[], _space: SpacePackConfig, _origin: Origin): FloorPrism[] {
  throw new Error("not implemented");
}
