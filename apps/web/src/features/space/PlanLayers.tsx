import type { PlacementView } from "@pmis/shared";
import { Fragment, type RefObject } from "react";
import { CadPlanLayer } from "@/features/cad";
import { CadWallLayer } from "@/features/cad";
import type { LevelPrism } from "./geometry/massing";

/** A hair above a level's top, so a plan never fights the slab it lies on. */
const PLAN_LIFT_M = 0.02;

export const planDrawingUrl = (projectId: string, p: Pick<PlacementView, "fileId" | "versionId">) => `/api/v1/projects/${projectId}/design/files/${p.fileId}/versions/${p.versionId}/derived/drawing`;

/**
 * The plans placed on levels (plan slice 5): one drawing on each of its placement's levels, shown for the levels in
 * `visible` (an isolated level, or every level when the plans toggle is on). The drawing loads once however many levels
 * show it. Outside the picking structure of the building, so plan lines are never raycast. `walls` names the one level,
 * shown alone, whose wall lines also stand up.
 */
export function PlanLayers({ projectId, placements, prisms, visible, walls, liftRef }: { projectId: string; placements: PlacementView[]; prisms: LevelPrism[]; visible: ReadonlySet<string>; walls?: string | null; liftRef: RefObject<Map<string, number>> }) {
  return (
    <>
      {placements.flatMap((p) =>
        prisms
          .filter((l) => p.levelNodeIds.includes(l.nodeId) && visible.has(l.nodeId))
          .map((l) => {
            const at = {
              drawingUrl: planDrawingUrl(projectId, p),
              clip: p.clip,
              hiddenLayers: p.hiddenLayers,
              transform: p.transform,
              y: l.topM + PLAN_LIFT_M,
              lift: () => liftRef.current.get(l.nodeId) ?? 0,
            };
            return (
              <Fragment key={`${p.id}:${l.nodeId}`}>
                <CadPlanLayer {...at} />
                {walls === l.nodeId && <CadWallLayer {...at} />}
              </Fragment>
            );
          }),
      )}
    </>
  );
}
