import type { CadBox, CadDrawing } from "@pmis/shared";

export interface View {
  /** The drawing point at the middle of the view. */
  cx: number;
  cy: number;
  /** Pixels per drawing unit. */
  zoom: number;
}

/** The view that shows `box` whole in a `width` x `height` pixel area, with a margin of `pad` of each side. */
export function fitView(box: CadBox, width: number, height: number, pad = 0.05): View {
  const w = Math.max(box[2] - box[0], 1e-9);
  const h = Math.max(box[3] - box[1], 1e-9);
  const zoom = Math.min(width / (w * (1 + pad * 2)), height / (h * (1 + pad * 2)));
  return { cx: (box[0] + box[2]) / 2, cy: (box[1] + box[3]) / 2, zoom };
}

/** The box a "Fit" shows: the dense area box, else every point, else a small default. */
export function fitBox(d: Pick<CadDrawing, "robustExtents" | "extents">): CadBox {
  return d.robustExtents ?? d.extents ?? [-100, -100, 100, 100];
}
