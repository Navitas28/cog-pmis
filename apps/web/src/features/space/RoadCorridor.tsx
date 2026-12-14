import type { CrossSection, SpaceAlignment, SpaceNode, TimelineFrame } from "@pmis/shared";
import type { ReactNode } from "react";
import type { LocalPoint } from "./geometry/frame";

export interface RoadCorridorProps {
  alignment: SpaceAlignment;
  /** The alignment in local metres, chainage order. */
  alignmentLocal: LocalPoint[];
  crossSection: CrossSection;
  nodes: SpaceNode[];
  frame: TimelineFrame | null;
  /** Layer keys shown, bottom up. */
  visibleLayers: string[];
  /** 0-1. */
  peel: number;
  /** Vertical exaggeration of layer thickness, 1 = true scale. */
  exaggeration: number;
  selectedId: string | null;
  onSelect: (nodeId: string | null) => void;
  /** The chainage under the pointer, for the ruler and the section cut; null off the road. */
  onChainageHover?: (chainage: number | null) => void;
}

/**
 * The road corridor: one ribbon per layer and lane coloured in a shader from its coverage texture, with a chainage
 * ruler and markers, peel animation and layer toggles.
 */
export function RoadCorridor(_props: RoadCorridorProps): ReactNode {
  return null;
}
