import type { SpaceBounds } from "@pmis/shared";
import type { ReactNode } from "react";
import type { Origin } from "./geometry/frame";

export interface TerrainProps {
  origin: Origin;
  /** The area to cover, west, south, east, north; padded by the component. */
  bounds: SpaceBounds;
  /** Satellite imagery draped on the terrain instead of the neutral ground with a soft grid. */
  satellite: boolean;
}

/** Ground from the Terrarium elevation tiles the maps use, neutral with a soft grid by default. */
export function Terrain(_props: TerrainProps): ReactNode {
  return null;
}
