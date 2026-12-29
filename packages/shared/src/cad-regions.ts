/**
 * Plan regions and model mapping (ADR 0039, plan slice 6): which CAD outline becomes the shape of which location node.
 * A drawing's regions (cad-drawing.ts) are matched by name to the children of each level a plan is placed on; the person
 * confirms, and the server writes the shapes. Pure functions here, so the screen's suggestions and the server agree.
 */
import { z } from "zod";

/** What a layer of the drawing is for: outlines that can become shapes, a backdrop only, or not shown at all. */
export const LAYER_ROLES = ["regions", "reference", "hidden"] as const;
export type LayerRole = (typeof LAYER_ROLES)[number];

/** Letters and digits only, lower case: "Flat 101", "FLAT-101" and "flat101" are the same name. */
export const normaliseName = (s: string): string => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

/** The default pattern: a region's label is the node's name or code as it stands. */
export const DEFAULT_REGION_PATTERN = "{label}";

/**
 * What a node would be called for a region: `{label}` is the region's text, `{level}` the number in the level's name
 * (Floor 12 gives 12), `{levelcode}` the level's code. "{level}{label}" turns the label "01" on Floor 3 into "301".
 */
export function expandPattern(pattern: string, label: string, level: { name: string; code: string }): string {
  const digits = /(\d+)\D*$/.exec(level.name)?.[1] ?? "";
  return pattern.replace(/\{label\}/gi, label).replace(/\{levelcode\}/gi, level.code).replace(/\{level\}/gi, digits);
}

export interface MappableNode {
  id: string;
  name: string;
  code: string;
}

/**
 * The node each region would map to on one level: the child whose name or code equals the expanded pattern (or, failing
 * that, is the only one that ends with it). A name that
 * two nodes share, or a node that two regions claim, is left unmatched for the person to decide: a wrong guess is worse
 * than a blank. Returns region key to node id.
 */
export function suggestMapping(regions: readonly { key: string; label: string | null }[], children: readonly MappableNode[], pattern: string, level: { name: string; code: string }): Map<string, string> {
  const byName = new Map<string, MappableNode[]>();
  for (const c of children) for (const k of new Set([normaliseName(c.name), normaliseName(c.code)])) if (k) byName.set(k, [...(byName.get(k) ?? []), c]);
  // A name that only ends with the wanted text ("Flat 301" for "301") counts when nothing matches exactly and only one node does.
  const find = (wanted: string): MappableNode[] => {
    const exact = byName.get(wanted);
    if (exact?.length) return exact;
    if (wanted.length < 2) return [];
    const ends = new Set<MappableNode>();
    for (const [k, nodes] of byName) if (k.endsWith(wanted)) for (const n of nodes) ends.add(n);
    return [...ends];
  };
  const claims = new Map<string, string[]>();
  const wanted = new Map<string, string>();
  for (const r of regions) {
    if (!r.label) continue;
    const hit = find(normaliseName(expandPattern(pattern, r.label, level)));
    if (hit?.length !== 1) continue;
    wanted.set(r.key, hit[0]!.id);
    claims.set(hit[0]!.id, [...(claims.get(hit[0]!.id) ?? []), r.key]);
  }
  const out = new Map<string, string>();
  for (const [key, node] of wanted) if (claims.get(node)!.length === 1) out.set(key, node);
  return out;
}

// ---------- Contracts ----------

const uuid = z.string().uuid();

/** The mapping of one placement, as saved: layer roles, the name pattern, and region to node per level. */
export const mappingInput = z.object({
  pattern: z.string().trim().min(1).max(60),
  layerRoles: z.record(z.string().max(200), z.enum(LAYER_ROLES)),
  /** Null node: the region is explicitly left out. */
  regions: z
    .array(z.object({ levelNodeId: uuid, regionKey: z.string().max(40), nodeId: uuid.nullable() }))
    .max(20_000),
});
export type MappingInput = z.infer<typeof mappingInput>;

export interface MappingRegion {
  key: string;
  label: string | null;
  layer: string;
  /** Picked inside by hand (plan slice 6b) rather than found as a closed outline in the drawing. */
  manual?: boolean;
  /** The outline of a picked room, in drawing units, to show it on the drawing. */
  ring?: number[];
  /** Square metres. */
  areaM2: number;
}

export interface MappingLevel {
  id: string;
  name: string;
  code: string;
  /** Nodes under the level that may take a region (the pack's region types). */
  candidates: { id: string; name: string; code: string; nodeType: string }[];
  /** Region key to node id, as saved. */
  mapped: Record<string, string | null>;
  /** Region key to node id, by name. */
  suggested: Record<string, string>;
}

export interface MappingView {
  placementId: string;
  pattern: string;
  layers: { name: string; color: string; role: LayerRole; regions: number; labelled: number }[];
  /** Regions on `regions` layers, biggest first, at most `regionLimit`; `regionTotal` says how many there are. */
  regions: MappingRegion[];
  regionTotal: number;
  regionLimit: number;
  levels: MappingLevel[];
  /** Saved mappings whose region is no longer in the drawing (after a new version): listed, never dropped silently. */
  removed: { levelNodeId: string; levelName: string; regionKey: string; nodeName: string | null }[];
}

export interface MappingResult extends MappingView {
  /** Shapes written, regions left out as invalid, and nodes another plan already shapes. */
  written: number;
  skipped: { regionKey: string; nodeName: string; reason: string }[];
}

/** A room picked inside by hand: its outline in drawing units (x, y pairs, not repeating the first point) and its name. */
export const manualRegionInput = z.object({
  ring: z
    .array(z.number().refine(Number.isFinite, "A number"))
    .min(6)
    .max(4000)
    .refine((r) => r.length % 2 === 0, "Coordinates come in pairs"),
  label: z.string().trim().max(80).nullable().optional(),
});
export type ManualRegionInput = z.infer<typeof manualRegionInput>;

/** Rooms picked by hand at most per placement. */
export const MAX_MANUAL_REGIONS = 1000;
