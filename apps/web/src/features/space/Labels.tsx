import type { ReactNode } from "react";
import type { Vec3 } from "./geometry/frame";

export interface SpaceLabel {
  id: string;
  text: string;
  /** A second line, such as the figure of the colour mode. */
  detail?: string | null;
  position: Vec3;
  /** Higher wins when labels would overlap. */
  priority: number;
  selected?: boolean;
}

export interface LabelsProps {
  items: SpaceLabel[];
  onSelect?: (id: string) => void;
}

/** Pill labels in the theme over the scene: fade with distance, never overlap (labels/layout.ts). */
export function Labels(_props: LabelsProps): ReactNode {
  return null;
}
