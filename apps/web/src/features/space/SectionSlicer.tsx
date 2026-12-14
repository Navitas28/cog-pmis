import type { CrossSection, TimelineFrame } from "@pmis/shared";
import type { ReactNode } from "react";

export interface SectionSlicerProps {
  crossSection: CrossSection;
  frame: TimelineFrame | null;
  startChainage: number;
  endChainage: number;
  chainage: number;
  onChainageChange: (chainage: number) => void;
  onClose: () => void;
}

/** The road cut: the layer stack at a chainage with each layer's status per lane (view-model/section.ts). */
export function SectionSlicer(_props: SectionSlicerProps): ReactNode {
  return null;
}
