import type { BuildingInput, CrossSectionInput, SpaceModel, SpacePolygon } from "@pmis/shared";
import type { StackedLevel } from "../setup/answers";

/**
 * The model as it would be once the building answers are saved, for the wizard's live 3D preview: the column holds
 * the drawn footprint and its levels sit where the answers stack them. Other columns keep their saved shapes.
 */
export function buildingPreviewModel(model: SpaceModel, columnNodeId: string, input: BuildingInput | null, levels: StackedLevel[]): SpaceModel | null {
  if (!input) return null;
  const footprint: SpacePolygon = { type: "Polygon", coordinates: [input.footprint.coordinates[0].map(([x, y]) => [x, y] as [number, number])] };
  const stacked = new Map(levels.map((l) => [l.id, l]));
  const nodes = model.nodes.map((n) => {
    if (n.id === columnNodeId) return { ...n, shape: { source: "generated" as const, footprint, baseElevationM: null, heightM: null }, resolvedFootprint: footprint };
    const l = stacked.get(n.id);
    if (!l) return n;
    return { ...n, shape: { source: n.shape?.source ?? ("generated" as const), footprint: null, baseElevationM: l.baseElevationM, heightM: l.heightM }, resolvedFootprint: footprint };
  });
  return { ...model, origin: model.origin ?? centroidOf(footprint), nodes };
}

/** The model with a cross-section as typed, for the road wizard's preview. */
export function roadPreviewModel(model: SpaceModel, input: CrossSectionInput | null): SpaceModel | null {
  return input ? { ...model, crossSection: input } : null;
}

function centroidOf(p: SpacePolygon): { lon: number; lat: number } {
  const ring = p.coordinates[0]!.slice(0, -1);
  return { lon: ring.reduce((s, c) => s + c[0], 0) / ring.length, lat: ring.reduce((s, c) => s + c[1], 0) / ring.length };
}
