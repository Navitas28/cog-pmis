/**
 * The drawing document, `CadDrawing` v1 (ADR 0037): our own form of a DWG or DXF drawing. The cad-converter service
 * makes it, the API checks it with `cadDrawingSchema` before keeping it, and the browser reads only this, never the
 * original file (the same rule as the schedule document of ADR 0025).
 *
 * Everything is already flat: blocks are expanded, arcs, circles, ellipses and bulges are cut into short segments,
 * splines go through their fit points, and dimensions arrive as the lines and text of their blocks. Only model space
 * is drawn. Every coordinate is in drawing units with `offset` already subtracted, so numbers stay small for the GPU.
 * `version` is the seam: a binary form can come later as version 2.
 */
import { z } from "zod";

export const CAD_DRAWING_VERSION = 1 as const;

/** [minX, minY, maxX, maxY] */
export const cadBoxSchema = z.tuple([z.number(), z.number(), z.number(), z.number()]);
export type CadBox = z.infer<typeof cadBoxSchema>;

const rgb = z.string().regex(/^#[0-9a-f]{6}$/);
/** A flat list of x, y pairs: [x0, y0, x1, y1, ...]. */
const coords = z.array(z.number()).refine((a) => a.length % 2 === 0, "coordinates come in pairs");

export const cadLayerSchema = z.object({
  name: z.string(),
  /** Layer colour; entities that carry their own colour say so. White (#ffffff) means "the contrast colour". */
  color: rgb,
  /** Off or frozen in the file: hidden at first, but the person can switch it on. */
  on: z.boolean(),
  entityCount: z.number().int().min(0),
});

export const cadPathSchema = z.object({
  /** Layer index into `layers`. */
  l: z.number().int().min(0),
  p: coords,
  /** Closed: the last point joins the first. */
  c: z.boolean().optional(),
  /** Own colour, when not the layer's. */
  rgb: rgb.optional(),
});

export const cadFillSchema = z.object({
  l: z.number().int().min(0),
  ring: coords,
  rgb: rgb.optional(),
});

export const cadTextSchema = z.object({
  l: z.number().int().min(0),
  s: z.string().max(2000),
  x: z.number(),
  y: z.number(),
  /** Height in drawing units. */
  h: z.number(),
  /** Rotation in degrees, anticlockwise. */
  r: z.number(),
  /** Which side of the text (x, y) is on; left and bottom when not said. */
  ax: z.enum(["center", "right"]).optional(),
  ay: z.enum(["middle", "top"]).optional(),
  rgb: rgb.optional(),
});

/** A closed outline that can become a node's shape later (domain model: plan region). */
export const cadRegionSchema = z.object({
  /** Stable across versions of the same drawing: a hash of the layer and the ring rounded to a tolerance. */
  key: z.string(),
  l: z.number().int().min(0),
  ring: coords,
  area: z.number(),
  label: z.string().nullable(),
  source: z.enum(["polyline", "hatch", "circle"]),
});

export const cadDrawingSchema = z.object({
  version: z.literal(CAD_DRAWING_VERSION),
  source: z.object({
    format: z.enum(["dxf", "dwg"]),
    /** The DWG release code, for example AC1018; the DXF release for DXF files. */
    release: z.string().nullable(),
    fileName: z.string(),
    converter: z.string(),
  }),
  units: z.object({
    /** $INSUNITS as found in the file, null when it is missing or unitless. */
    insunits: z.number().int().nullable(),
    unitName: z.string().nullable(),
    /** Null when the file does not say; the person confirms it when placing the plan. */
    metresPerUnit: z.number().positive().nullable(),
  }),
  /** Subtracted from every x and y of the file. */
  offset: z.tuple([z.number(), z.number()]),
  /** Every drawn point. Null for an empty drawing. */
  extents: cadBoxSchema.nullable(),
  /** The box round `areas`: stray far-away entities do not stretch it. Use this to fit the view. */
  robustExtents: cadBoxSchema.nullable(),
  /** Groups of entities that lie together, biggest first, so a sheet with several plans can jump between them. */
  areas: z.array(cadBoxSchema).max(16),
  layers: z.array(cadLayerSchema).max(5000),
  paths: z.array(cadPathSchema),
  fills: z.array(cadFillSchema),
  texts: z.array(cadTextSchema),
  regions: z.array(cadRegionSchema),
  /** Names of paper space layouts: listed, not drawn (shortcut 157). */
  layouts: z.array(z.string()),
  warnings: z.array(z.string()),
  stats: z.object({
    /** Entities read, by DXF type. */
    entities: z.record(z.string(), z.number().int()),
    /** Entity types met but not drawn, with how many. */
    unsupported: z.record(z.string(), z.number().int()),
    xrefs: z.array(z.string()),
  }),
});

export type CadDrawing = z.infer<typeof cadDrawingSchema>;
export type CadLayer = z.infer<typeof cadLayerSchema>;
export type CadPath = z.infer<typeof cadPathSchema>;
export type CadFill = z.infer<typeof cadFillSchema>;
export type CadText = z.infer<typeof cadTextSchema>;
export type CadRegion = z.infer<typeof cadRegionSchema>;

/** Limits both ends agree on (ADR 0037). */
export const CAD_LIMITS = {
  /** Largest design file the converter accepts. */
  inputBytes: 100 * 1024 * 1024,
  /** Largest drawing document, uncompressed. */
  drawingBytes: 64 * 1024 * 1024,
  /** Largest DXF made from a DWG; checked by the converter and again by the API. */
  dxfBytes: 512 * 1024 * 1024,
} as const;

/** The status of the server's processing of one design file version (domain model: derivation). */
export const DERIVATION_STATUSES = ["queued", "running", "ready", "failed", "unsupported"] as const;
export type DerivationStatus = (typeof DERIVATION_STATUSES)[number];

/** What the screens get about a derivation. `error` is a message for people. */
export interface DerivationView {
  status: DerivationStatus;
  error: string | null;
  /** Layers, units and warnings of a ready drawing, for the list and the notice under the viewer. */
  summary: DerivationSummary | null;
  hasThumbnail: boolean;
}

export interface DerivationSummary {
  release: string | null;
  layers: number;
  unitName: string | null;
  metresPerUnit: number | null;
  warnings: string[];
  unsupported: Record<string, number>;
  xrefs: string[];
  layouts: string[];
}

export const derivedKinds = ["converted_dxf", "drawing", "thumbnail"] as const;
export type DerivedKind = (typeof derivedKinds)[number];

/** $INSUNITS to metres per unit, and the unit's name. 0 and unknown values are unitless. */
export const INSUNITS: Record<number, { name: string; metres: number }> = {
  1: { name: "inches", metres: 0.0254 },
  2: { name: "feet", metres: 0.3048 },
  4: { name: "millimetres", metres: 0.001 },
  5: { name: "centimetres", metres: 0.01 },
  6: { name: "metres", metres: 1 },
  7: { name: "kilometres", metres: 1000 },
  14: { name: "decimetres", metres: 0.1 },
};
