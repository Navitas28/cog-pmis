import type { SpaceNode, SpacePackConfig } from "@pmis/shared";
import type { LocalPoint, Origin } from "./frame";

/**
 * One level node of a column node (the pack's `space.level` and `space.column` types) as a prism: its footprint ring in local metres (counter-clockwise, not repeating the first
 * point) between its base and top elevations in metres from ground level (negative below ground).
 */
export interface LevelPrism {
  nodeId: string;
  /** The column node the level belongs to. */
  columnId: string;
  ring: LocalPoint[];
  baseM: number;
  topM: number;
}

/**
 * The prisms of every level node with a shape (base elevation and height) and a resolved footprint, for a `stack` pack.
 * Node types come from `space` (column, level), never from words in code. Empty for a `corridor` pack.
 */
export function buildMassing(_nodes: SpaceNode[], _space: SpacePackConfig, _origin: Origin): LevelPrism[] {
  throw new Error("not implemented");
}
