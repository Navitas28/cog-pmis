/** A level of a column in sort order. `kept` is its shape when that came from a CAD or IFC import (never regenerated). */
export interface StackLevel {
  id: string;
  kept: { baseElevationM: number | null; heightM: number | null } | null;
}

export interface StackHeights {
  groundLevelHeightM: number;
  typicalLevelHeightM: number;
  belowGroundLevelHeightM: number;
}

/** Metres to the stored precision (numeric scale 3), so repeated sums do not drift. */
const roundToMm = (m: number) => Math.round(m * 1000) / 1000;

/**
 * Elevations and heights of the generated levels of one column, from the building questions. The ground level starts
 * at 0; the levels after it in sort order stack up, each of the typical height; the levels before it stack down from 0,
 * each of the below-ground height, so their base elevations are negative.
 *
 * A kept (imported) level is left as it is and anchors the stack: above ground the next generated level starts at its
 * top (base + height), below ground the next one ends at its base. A kept level without both an elevation and a height
 * keeps the place a generated level would have taken. So generated levels sit flush against imported ones instead of
 * overlapping them; a kept ground level moves every generated level with it.
 */
export function stackLevels(levels: readonly StackLevel[], groundIndex: number, heights: StackHeights): Map<string, { baseElevationM: number; heightM: number }> {
  const out = new Map<string, { baseElevationM: number; heightM: number }>();
  const placed = (l: StackLevel) => (l.kept && l.kept.baseElevationM !== null && l.kept.heightM !== null ? { base: l.kept.baseElevationM, height: l.kept.heightM } : null);

  const ground = levels[groundIndex]!;
  const groundBase = placed(ground)?.base ?? 0;

  let top = groundBase;
  for (let i = groundIndex; i < levels.length; i++) {
    const l = levels[i]!;
    const fixed = placed(l);
    if (fixed) {
      top = roundToMm(fixed.base + fixed.height);
      continue;
    }
    const height = i === groundIndex ? heights.groundLevelHeightM : heights.typicalLevelHeightM;
    if (!l.kept) out.set(l.id, { baseElevationM: roundToMm(top), heightM: height });
    top = roundToMm(top + height);
  }

  let bottom = groundBase;
  for (let i = groundIndex - 1; i >= 0; i--) {
    const l = levels[i]!;
    const fixed = placed(l);
    if (fixed) {
      bottom = roundToMm(fixed.base);
      continue;
    }
    const height = heights.belowGroundLevelHeightM;
    bottom = roundToMm(bottom - height);
    if (!l.kept) out.set(l.id, { baseElevationM: bottom, heightM: height });
  }
  return out;
}
