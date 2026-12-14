import type { SpaceMode, SpaceNode, TimelineAi, TimelineFrame } from "@pmis/shared";
import type { ReactNode } from "react";
import type { LevelPrism } from "./geometry/massing";
import type { SpaceColorSettings } from "./view-model/types";

export interface BuildingProps {
  nodes: SpaceNode[];
  prisms: LevelPrism[];
  frame: TimelineFrame | null;
  ai: TimelineAi[];
  mode: SpaceMode;
  settings: SpaceColorSettings;
  /** 0-1. */
  explode: number;
  selectedId: string | null;
  /** The level shown alone (double-click); null shows all. */
  isolatedId: string | null;
  onSelect: (nodeId: string | null) => void;
  onHover: (nodeId: string | null) => void;
  onIsolate: (nodeId: string | null) => void;
}

/** The building stack: extruded level meshes with crisp edges, coloured by mode, exploding and isolating with easing. */
export function Building(_props: BuildingProps): ReactNode {
  return null;
}
