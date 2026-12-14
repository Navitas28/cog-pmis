import type { VerticalKey } from "@pmis/shared";
import type { ReactNode } from "react";

export interface NodePanelProps {
  projectId: string;
  vertical: VerticalKey;
  nodeId: string;
  onClose: () => void;
  /** A breadcrumb or row in the panel selects another node. */
  onSelectNode: (nodeId: string) => void;
}

/**
 * The side panel of the selected node (data from useSpaceNode): tabs Progress, BOQ, Schedule, Photon, Tasks; actions
 * record progress (RecordProgressDrawer), comment (RecordThreadDrawer) and task.
 */
export function NodePanel(_props: NodePanelProps): ReactNode {
  return null;
}
