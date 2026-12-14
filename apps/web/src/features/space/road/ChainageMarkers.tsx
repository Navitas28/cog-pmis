import { type ReactNode, useEffect, useMemo } from "react";
import { BufferAttribute, BufferGeometry } from "three";
import type { AlignmentLine } from "./alignment";

/** Chainages of the markers: every km, or every 5 or 10 km on a long road, so they never crowd. */
export function markerChainages(start: number, end: number): number[] {
  const length = end - start;
  const step = length <= 15_000 ? 1000 : length <= 80_000 ? 5000 : 10_000;
  const out: number[] = [];
  for (let c = Math.ceil(start / step) * step; c <= end + 1e-6; c += step) out.push(c);
  return out;
}

export interface ChainageMarkersProps {
  line: AlignmentLine;
  chainages: number[];
  /** Scene height of the road's top at a chainage. */
  topAt: (chainage: number) => number;
  /** How far the posts rise above the road's top, in metres. */
  heightM: number;
}

/** Thin posts over the road's centreline at each marker chainage; their labels float on top (Labels). */
export function ChainageMarkers({ line, chainages, topAt, heightM }: ChainageMarkersProps): ReactNode {
  const geometry = useMemo(() => {
    const positions = new Float32Array(chainages.length * 6);
    chainages.forEach((c, i) => {
      const [x, y] = line.pointAt(c);
      const top = topAt(c);
      positions.set([x, top, -y, x, top + heightM, -y], i * 6);
    });
    const g = new BufferGeometry();
    g.setAttribute("position", new BufferAttribute(positions, 3));
    return g;
  }, [line, chainages, topAt, heightM]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  return (
    <lineSegments geometry={geometry} raycast={() => undefined}>
      <lineBasicMaterial color="#6a60ee" transparent opacity={0.55} depthWrite={false} />
    </lineSegments>
  );
}
