import type { SpaceMode } from "@pmis/shared";
import type { ReactNode } from "react";

export interface ModeSwitchProps {
  value: SpaceMode;
  onChange: (mode: SpaceMode) => void;
}

/** The colour mode: progress, variance, schedule status, AI vs reported. */
export function ModeSwitch(_props: ModeSwitchProps): ReactNode {
  return null;
}
