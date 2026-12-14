/** A label to place, in screen pixels: its anchor (centre) and size, and its priority (higher wins a clash). */
export interface LabelBox {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  priority: number;
}

/** Where a label goes, and whether it shows: labels never overlap, so a lower priority one that would is hidden. */
export interface PlacedLabel {
  id: string;
  x: number;
  y: number;
  visible: boolean;
}

/** Places labels without overlap, highest priority first. One result per item, in the order given. */
export function layoutLabels(_items: LabelBox[]): PlacedLabel[] {
  throw new Error("not implemented");
}
