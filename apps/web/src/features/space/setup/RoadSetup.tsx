import type { SpaceModel } from "@pmis/shared";
import type { ReactNode } from "react";

export interface RoadSetupProps {
  projectId: string;
  model: SpaceModel;
  onDone: (model: SpaceModel) => void;
  onCancel: () => void;
}

/** The road's cross-section: widths and layer thicknesses (pack defaults), with a live section drawing. */
export function RoadSetup(_props: RoadSetupProps): ReactNode {
  return null;
}
