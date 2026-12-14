/** Steps between chainage markers, in metres. */
const STEPS = [1000, 2000, 5000, 10_000, 20_000, 50_000, 100_000];
/** The least gap between two markers on screen, in pixels. */
const MIN_GAP_PX = 120;

/** The smallest round step whose markers stand at least MIN_GAP_PX apart at this many pixels per metre. */
export function markerStep(pixelsPerMetre: number): number {
  return STEPS.find((s) => s * pixelsPerMetre >= MIN_GAP_PX) ?? STEPS.at(-1)!;
}

/** Chainages of the markers on whole steps from start to end. */
export function markerChainages(start: number, end: number, step: number): number[] {
  const out: number[] = [];
  for (let c = Math.ceil(start / step) * step; c <= end + 1e-6; c += step) out.push(c);
  return out;
}
