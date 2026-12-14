import type { SpaceModel, TimelineAi, TimelineFrame } from "@pmis/shared";
import type { SpaceColorSettings } from "../view-model/types";

/** One row of the space table: a node and its figures at the frame shown. */
export interface SpaceTableRow {
  id: string;
  name: string;
  code: string;
  nodeType: string;
  /** Depth in the tree, for the indent in tree order. */
  depth: number;
  percent: number | null;
  plannedPercent: number | null;
  /** Reported minus planned, in points. */
  variance: number | null;
  /** Behind plan by more than the delayed threshold: amber, as on the stack view. */
  behind: boolean;
  /** The latest AI estimate (not replayed per frame). */
  ai: number | null;
  /** The node's colour in the scene for the current mode, for the swatch; none leaves the swatch out. */
  color?: string;
}

/**
 * The space table's rows from the model and the frame shown, in tree order. `colorOf` gives each row the colour it has
 * in the scene (colorFor of the current mode), so the table reads as the key to the 3D view.
 */
export function spaceTableRows(
  model: SpaceModel,
  frame: TimelineFrame | null,
  ai: readonly TimelineAi[],
  settings: SpaceColorSettings,
  colorOf?: (nodeId: string) => string,
): SpaceTableRow[] {
  const figures = new Map(frame?.nodes.map((n) => [n.id, n]));
  const estimates = new Map(ai.map((a) => [a.id, a.percent]));
  return model.nodes.map((n) => {
    const f = figures.get(n.id);
    const percent = f?.percent ?? null;
    const plannedPercent = f?.plannedPercent ?? null;
    const variance = percent !== null && plannedPercent !== null ? Math.round((percent - plannedPercent) * 10) / 10 : null;
    return {
      id: n.id,
      name: n.name,
      code: n.code,
      nodeType: n.nodeType,
      depth: n.depth,
      percent,
      plannedPercent,
      variance,
      behind: variance !== null && variance < -settings.statusDelayedPts - 1e-9,
      ai: estimates.get(n.id) ?? null,
      ...(colorOf ? { color: colorOf(n.id) } : {}),
    };
  });
}
