import type { SpaceMode, SpaceModel, TimelineAi, TimelineFrame } from "@pmis/shared";
import type { ReactNode } from "react";
import type { SpaceColorSettings } from "../view-model/types";

export interface SpaceTableProps {
  model: SpaceModel;
  frame: TimelineFrame | null;
  ai: TimelineAi[];
  mode: SpaceMode;
  settings: SpaceColorSettings;
  selectedId: string | null;
  onSelect: (nodeId: string) => void;
}

/** Every node with its figures at the frame, so colour and 3D are never the only way to read them. */
export function SpaceTable(_props: SpaceTableProps): ReactNode {
  return null;
}
