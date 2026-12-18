import { pointInRing, type CadRegion } from "@pmis/shared";

/**
 * Which plan region lies under a point (ADR 0038): a grid over the regions' boxes, then an exact test, the smallest
 * region winning, so a room is picked rather than the floor round it. Built once per drawing.
 */
export class RegionIndex {
  private readonly cells = new Map<string, number[]>();
  private readonly boxes: [number, number, number, number][] = [];
  private readonly cell: number;
  private readonly x0: number;
  private readonly y0: number;

  constructor(private readonly regions: readonly CadRegion[], extent: [number, number, number, number]) {
    this.x0 = extent[0];
    this.y0 = extent[1];
    this.cell = Math.max(extent[2] - extent[0], extent[3] - extent[1], 1) / 64;
    regions.forEach((r, idx) => {
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (let i = 0; i + 1 < r.ring.length; i += 2) {
        minX = Math.min(minX, r.ring[i]!);
        maxX = Math.max(maxX, r.ring[i]!);
        minY = Math.min(minY, r.ring[i + 1]!);
        maxY = Math.max(maxY, r.ring[i + 1]!);
      }
      this.boxes.push([minX, minY, maxX, maxY]);
      for (let cx = this.cx(minX); cx <= this.cx(maxX); cx++) for (let cy = this.cy(minY); cy <= this.cy(maxY); cy++) this.add(cx, cy, idx);
    });
  }

  private cx = (x: number) => Math.floor((x - this.x0) / this.cell);
  private cy = (y: number) => Math.floor((y - this.y0) / this.cell);
  private add(cx: number, cy: number, idx: number) {
    const k = `${cx},${cy}`;
    const list = this.cells.get(k);
    if (list) list.push(idx);
    else this.cells.set(k, [idx]);
  }

  /** The smallest region that holds (x, y), or null. */
  at(x: number, y: number): CadRegion | null {
    let best: CadRegion | null = null;
    for (const idx of this.cells.get(`${this.cx(x)},${this.cy(y)}`) ?? []) {
      const b = this.boxes[idx]!;
      if (x < b[0] || x > b[2] || y < b[1] || y > b[3]) continue;
      const r = this.regions[idx]!;
      if (pointInRing(x, y, r.ring) && (!best || r.area < best.area)) best = r;
    }
    return best;
  }
}
