/**
 * 3D space contracts (plan docs/plans/3d-space-phase-a.md): the model of a project in 3D, the shapes and templates it is
 * drawn from, the model timeline the time slider replays, and the summary of one node for the side panel.
 * The 3D space is a view of the location tree; no business rule lives in it.
 *
 * Conventions, the same as the other responses:
 * - Geometry is GeoJSON in WGS84, positions [lon, lat] without height. The types are assignable to the `geojson` ones.
 * - Shape dimensions, chainage and coverage ranges are numbers in metres: they feed geometry, not sums of work.
 * - BOQ quantities and money are decimal strings, as the database gives them. Money is null for a role that does not see
 *   its tag (field visibility, ADR 0019): the endpoints mark it with @Redact on the existing entities.
 * - Percentages are numbers 0-100, null when there is nothing to measure.
 * - Dates are YYYY-MM-DD, instants ISO 8601.
 */
import { z } from "zod";
import { SIDES } from "./contracts.js";
import type { RedactionSpec } from "./sensitivity.js";
import { VERTICAL_KEYS } from "./verticals.js";

/** Where a node's shape came from: generated from the building questions, or a 2D CAD (DXF) or IFC import later. */
export const SPACE_SHAPE_SOURCES = ["generated", "dxf", "ifc"] as const;
export type SpaceShapeSource = (typeof SPACE_SHAPE_SOURCES)[number];

/** What the colours of the 3D space show: reported progress, reported minus planned, schedule status, or AI vs reported. */
export const SPACE_MODES = ["progress", "variance", "schedule", "ai"] as const;
export type SpaceMode = (typeof SPACE_MODES)[number];

/** Carriageway sides of linear work, as coverage is kept (progress/chainage.ts). */
export const SPACE_LANES = ["lhs", "rhs"] as const;
export type SpaceLane = (typeof SPACE_LANES)[number];

// ---------- Geometry ----------

const lon = z.number().min(-180).max(180);
const lat = z.number().min(-90).max(90);
const lonLat = z.tuple([lon, lat]);
const closed = (r: [number, number][]) => r[0]![0] === r[r.length - 1]![0] && r[0]![1] === r[r.length - 1]![1];
const closedRing = z.array(lonLat).min(4).refine(closed, "A polygon ring must end where it starts");

/** A polygon as the API returns it: outer ring first, then holes. */
export const spacePolygonSchema = z.object({ type: z.literal("Polygon"), coordinates: z.array(closedRing).min(1) });
export type SpacePolygon = z.infer<typeof spacePolygonSchema>;

export const spaceLineStringSchema = z.object({ type: z.literal("LineString"), coordinates: z.array(lonLat).min(2) });
export type SpaceLineString = z.infer<typeof spaceLineStringSchema>;

/** A drawn position; a height some tools add is dropped. */
const inputPosition = lonLat.or(z.tuple([lon, lat, z.number()]).transform(([x, y]) => [x, y] as [number, number]));

/**
 * A building footprint as drawn: one outer ring, no holes (a courtyard is not shaped in Phase A), at most 500 corners.
 */
export const footprintInputSchema = z.object({
  type: z.literal("Polygon"),
  coordinates: z.tuple([z.array(inputPosition).min(4).max(501).refine(closed, "A polygon ring must end where it starts")]),
});

/** West, south, east, north in degrees. */
export const spaceBoundsSchema = z.tuple([lon, lat, lon, lat]);
export type SpaceBounds = z.infer<typeof spaceBoundsSchema>;

// ---------- Pack config ----------

/**
 * How a vertical is drawn in 3D (VerticalPack.space). stack: nodes of the `level` type stacked inside each node of the
 * `column` type. `groundLevel` is the word that names the level at ground ("Ground"): the building questions suggest the
 * first level whose name holds it, case-insensitive, as the ground level; levels before it in sort order go below
 * ground. corridor: linear work swept along the alignment with the cross-section template.
 */
export const spacePackConfigSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("stack"),
    column: z.string(),
    level: z.string(),
    groundLevel: z.string(),
    /** Node types under a level that a plan region may become the shape of (for buildings, the units and zones). */
    regionTypes: z.array(z.string()).default([]),
    /** The region type that is a single room, where the pack has one. */
    roomType: z.string().optional(),
    /** Words on a plan that name a room, as regular expression parts. */
    roomNames: z.array(z.string()).default([]),
    /** Drawing layer names that hold a building's outer lines, and those that bound a room, as regular expression parts. */
    outlineLayers: z.array(z.string()).default([]),
    roomLayers: z.array(z.string()).default([]),
  }),
  z.object({ kind: z.literal("corridor") }),
]);
export type SpacePackConfig = z.infer<typeof spacePackConfigSchema>;

// ---------- Shapes and templates ----------

/**
 * A node's stored shape. A column node (tower) holds the footprint; a level node (floor) holds its base elevation and
 * height and a null footprint, which inherits the nearest ancestor's. Elevations are metres from ground level, negative
 * below ground.
 */
export const nodeShapeSchema = z.object({
  source: z.enum(SPACE_SHAPE_SOURCES),
  footprint: spacePolygonSchema.nullable(),
  baseElevationM: z.number().nullable(),
  heightM: z.number().positive().nullable(),
});
export type NodeShape = z.infer<typeof nodeShapeSchema>;

const thicknessM = z.number().positive().max(5);

/**
 * The cross-section template of a road (one per alignment, the same along all of it in Phase A). A divided road: one
 * carriageway per lane side (lhs, rhs) of `carriagewayWidthM` each, the median between them, a shoulder outside each.
 * Total width = 2 x carriageway + median + 2 x shoulder; an undivided road has a median of 0. Coverage is kept per lane
 * side only (work on side "both" counts on both); the median is a neutral strip with no coverage. Layers bottom up, in pack
 * construction order; a layer key must be one of the pack's layers (checked by the service).
 */
export const crossSectionInputSchema = z.object({
  carriagewayWidthM: z.number().positive().max(50),
  medianWidthM: z.number().min(0).max(50),
  shoulderWidthM: z.number().min(0).max(20),
  layers: z
    .array(z.object({ layer: z.string().min(1).max(60), thicknessM }))
    .min(1)
    .max(30)
    .refine((ls) => new Set(ls.map((l) => l.layer)).size === ls.length, "Each layer once"),
});
export type CrossSectionInput = z.infer<typeof crossSectionInputSchema>;
export const crossSectionSchema = crossSectionInputSchema;
export type CrossSection = z.infer<typeof crossSectionSchema>;

const levelHeightM = z.number().min(2).max(10);

/**
 * The building questions for one column node (PUT /projects/:id/space/buildings/:nodeId): its footprint, the level node
 * that sits at ground, and level heights: the ground level's, each level above it, each level below ground. The service
 * regenerates the `generated` shapes of the column and its levels in sort order (levels before the ground level go
 * below ground) and never touches `dxf` or `ifc` shapes. Column and level are the pack's `space` node types.
 */
export const buildingInputSchema = z.object({
  footprint: footprintInputSchema,
  groundLevelNodeId: z.string().uuid(),
  groundLevelHeightM: levelHeightM,
  typicalLevelHeightM: levelHeightM,
  belowGroundLevelHeightM: levelHeightM,
});
export type BuildingInput = z.infer<typeof buildingInputSchema>;

/** Sensible level heights for a new column, in metres: a taller ground level, typical levels, levels below ground. */
export const LEVEL_HEIGHT_DEFAULTS = { groundLevelHeightM: 3.6, typicalLevelHeightM: 3.0, belowGroundLevelHeightM: 3.3 } as const;

/** The `code` of a building save refused (400) because its footprint is not a valid polygon, so the setup can offer the outline again. */
export const INVALID_FOOTPRINT = "invalid_footprint";

// ---------- Model: GET /projects/:id/space ----------

/** A location node with its shape. `resolvedFootprint` is its own footprint or the nearest ancestor's. */
export const spaceNodeSchema = z.object({
  id: z.string().uuid(),
  parentId: z.string().uuid().nullable(),
  nodeType: z.string(),
  code: z.string(),
  name: z.string(),
  depth: z.number().int().nonnegative(),
  sort: z.number().int(),
  fromChainage: z.number().nullable(),
  toChainage: z.number().nullable(),
  side: z.enum(SIDES).nullable(),
  shape: nodeShapeSchema.nullable(),
  resolvedFootprint: spacePolygonSchema.nullable(),
});
export type SpaceNode = z.infer<typeof spaceNodeSchema>;

export const spaceAlignmentSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  startChainage: z.number(),
  endChainage: z.number(),
  lengthM: z.number().nonnegative(),
  geometry: spaceLineStringSchema,
});
export type SpaceAlignment = z.infer<typeof spaceAlignmentSchema>;

/**
 * Everything the scene is drawn from. `origin` is the centre of the local metre frame (site centroid, else alignment
 * midpoint, else the first footprint's centroid); null with `bounds` when the project has no geometry yet (the setup
 * empty state). Nodes are the whole location tree in tree order (parents first, siblings by sort).
 */
export const spaceModelSchema = z.object({
  projectId: z.string().uuid(),
  vertical: z.enum(VERTICAL_KEYS),
  space: spacePackConfigSchema,
  origin: z.object({ lon, lat }).nullable(),
  site: spacePolygonSchema.nullable(),
  bounds: spaceBoundsSchema.nullable(),
  nodes: z.array(spaceNodeSchema),
  alignment: spaceAlignmentSchema.nullable(),
  crossSection: crossSectionSchema.nullable(),
});
export type SpaceModel = z.infer<typeof spaceModelSchema>;

// ---------- Timeline: GET /projects/:id/space/timeline ----------

const percent = z.number().min(0).max(100);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
const isoInstant = z.string().datetime({ offset: true });

/** A [from, to) chainage stretch in metres, from < to. */
export const chainageRangeSchema = z.tuple([z.number(), z.number()]).refine(([a, b]) => b > a, "A range runs forward");
export type SpaceRange = z.infer<typeof chainageRangeSchema>;

/** Roll-up of one node at a frame date: reported and planned percent, the same figures as progress/locations?asOf. */
export const timelineNodeSchema = z.object({ id: z.string().uuid(), percent: percent.nullable(), plannedPercent: percent.nullable() });
export type TimelineNode = z.infer<typeof timelineNodeSchema>;

/**
 * Coverage of one layer on one lane at a frame date: done stretches (range corrections applied in entry order, the same
 * as progress/linear?asOf) and the stretches planned done by then. Merged, sorted, non-overlapping.
 */
export const timelineLaneSchema = z.object({
  layer: z.string(),
  lane: z.enum(SPACE_LANES),
  covered: z.array(chainageRangeSchema),
  planned: z.array(chainageRangeSchema),
});
export type TimelineLane = z.infer<typeof timelineLaneSchema>;

export const timelineFrameSchema = z.object({
  date: isoDate,
  nodes: z.array(timelineNodeSchema),
  lanes: z.array(timelineLaneSchema),
});
export type TimelineFrame = z.infer<typeof timelineFrameSchema>;

/** The latest AI estimate of a node against reported progress over the same work (not replayed per frame in Phase A). */
export const timelineAiSchema = z.object({ id: z.string().uuid(), percent, reportedPercent: percent, variance: z.number() });
export type TimelineAi = z.infer<typeof timelineAiSchema>;

/**
 * The model timeline: one frame at each month end from the first planned or recorded date to the later of today and the
 * plan finish, plus one at today, in date order. Building frames fill `nodes` and leave `lanes` empty; road frames fill
 * both (nodes for stretches and segments).
 */
export const spaceTimelineSchema = z.object({
  today: isoDate,
  hasPlan: z.boolean(),
  frames: z.array(timelineFrameSchema),
  ai: z.array(timelineAiSchema),
});
export type SpaceTimeline = z.infer<typeof spaceTimelineSchema>;

// ---------- Node summary: GET /projects/:id/space/nodes/:nodeId ----------

/** Decimal string of a quantity, as the database gives it. */
const decimalString = z.string().regex(/^-?\d+(\.\d+)?$/);
/** Money: a decimal string, null when the role does not see contract money. */
const moneyString = decimalString.nullable();

/**
 * Progress of the node's subtree, the same figures as its row in progress/locations. Redacted as `location_progress`
 * (value, achievedValue, plannedValue) and `ai_progress` (ai.value).
 */
export const nodeSummaryProgressSchema = z.object({
  percent: percent.nullable(),
  plannedPercent: percent.nullable(),
  ai: z.object({ value: moneyString, percent, reportedPercent: percent, variance: z.number() }).nullable(),
  value: moneyString,
  achievedValue: moneyString,
  plannedValue: moneyString,
});

/** A BOQ allocation in the subtree. Redacted as `allocation` (rate, amount). Left = allocated - done. */
export const nodeSummaryAllocationSchema = z.object({
  id: z.string().uuid(),
  boqItemId: z.string().uuid(),
  itemCode: z.string(),
  itemName: z.string(),
  unit: z.string().nullable(),
  locationId: z.string().uuid(),
  locationName: z.string(),
  layer: z.string().nullable(),
  fromChainage: z.number().nullable(),
  toChainage: z.number().nullable(),
  side: z.enum(SIDES).nullable(),
  allocatedQuantity: decimalString,
  doneQuantity: decimalString,
  leftQuantity: decimalString,
  percent: percent.nullable(),
  rate: moneyString,
  amount: moneyString,
});
export type NodeSummaryAllocation = z.infer<typeof nodeSummaryAllocationSchema>;

/** A schedule activity linked to work in the subtree (through activity_allocations), with its forecast (ADR 0014). */
export const nodeSummaryActivitySchema = z.object({
  id: z.string().uuid(),
  code: z.string(),
  name: z.string(),
  status: z.enum(["not_started", "in_progress", "done"]),
  plannedStart: isoDate.nullable(),
  plannedFinish: isoDate.nullable(),
  actualStart: isoDate.nullable(),
  actualFinish: isoDate.nullable(),
  projectedFinish: isoDate.nullable(),
  /** Working days it can slip without moving the projected finish; null once done. */
  slackDays: z.number().int().nullable(),
  /** Calendar days the projected finish is after the baseline finish. */
  delayDays: z.number().int().nullable(),
  critical: z.boolean(),
});
export type NodeSummaryActivity = z.infer<typeof nodeSummaryActivitySchema>;

/** An AI observation in the subtree. */
export const nodeSummaryObservationSchema = z.object({
  id: z.string().uuid(),
  capturedAt: isoInstant,
  status: z.string(),
  /** The work observed, for the row: "<item code> <item name>" or the activity's name. */
  workName: z.string(),
  estimatedPercent: percent,
  confidence: z.number().min(0).max(1),
  note: z.string().nullable(),
});

/** An open recovery action for work in the subtree behind target because of a hindrance (as on the project home). */
export const nodeSummaryHindranceSchema = z.object({
  /** The recovery action's task. */
  id: z.string().uuid(),
  title: z.string(),
  /** Start of the period whose review raised it. */
  since: isoDate,
  dueDate: isoDate.nullable(),
  overdue: z.boolean(),
  allocationId: z.string().uuid(),
  itemCode: z.string(),
  itemName: z.string(),
});

/** Everything about one node and its subtree, for the side panel. */
export const nodeSummarySchema = z.object({
  node: z.object({
    id: z.string().uuid(),
    nodeType: z.string(),
    code: z.string(),
    name: z.string(),
    /** Ancestors from the root down, without the node itself, for the breadcrumbs. */
    path: z.array(z.object({ id: z.string().uuid(), name: z.string(), nodeType: z.string() })),
  }),
  progress: nodeSummaryProgressSchema,
  allocations: z.array(nodeSummaryAllocationSchema),
  activities: z.array(nodeSummaryActivitySchema),
  /** Open observations: how many, and the latest few (newest first). */
  observations: z.object({ open: z.number().int().nonnegative(), latest: z.array(nodeSummaryObservationSchema) }),
  hindrances: z.array(nodeSummaryHindranceSchema),
  /** Open tasks and comments on the node itself. */
  counts: z.object({ openTasks: z.number().int().nonnegative(), comments: z.number().int().nonnegative() }),
});
export type NodeSummary = z.infer<typeof nodeSummarySchema>;

/** Where money sits in a node summary, for @Redact on GET /projects/:id/space/nodes/:nodeId. */
export const NODE_SUMMARY_REDACTION = { progress: "location_progress", "progress.ai": "ai_progress", "allocations[]": "allocation" } as const satisfies RedactionSpec;
