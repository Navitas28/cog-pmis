import type { SpaceNode } from "@pmis/shared";
import type { ReactNode } from "react";

export interface BreadcrumbsProps {
  nodes: SpaceNode[];
  selectedId: string | null;
  /** null goes back to the whole model. */
  onSelect: (nodeId: string | null) => void;
}

/** The path to the selection, for example Site > Tower 1 > Floor 3; each crumb selects its node. */
export function Breadcrumbs(_props: BreadcrumbsProps): ReactNode {
  return null;
}
