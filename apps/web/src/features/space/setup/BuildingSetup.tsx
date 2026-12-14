import type { SpaceModel } from "@pmis/shared";
import type { ReactNode } from "react";

export interface BuildingSetupProps {
  projectId: string;
  model: SpaceModel;
  /** The column node to shape; null lets the person pick one. */
  columnNodeId: string | null;
  onDone: (model: SpaceModel) => void;
  onCancel: () => void;
}

/** The building questions: draw the footprint on the map, then floor heights and the ground level, with a live preview. */
export function BuildingSetup(_props: BuildingSetupProps): ReactNode {
  return null;
}
