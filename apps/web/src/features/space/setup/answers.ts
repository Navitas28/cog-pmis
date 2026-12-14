import {
  type BuildingInput,
  buildingInputSchema,
  type CrossSectionInput,
  crossSectionInputSchema,
  LEVEL_HEIGHT_DEFAULTS,
  type SpaceModel,
  type SpaceNode,
  type SpacePolygon,
  type VerticalPack,
  inSentence,
  INVALID_FOOTPRINT,
} from "@pmis/shared";
import type { z } from "zod";

/**
 * The setup wizards' answers and the inputs they become (plan 3d-space-phase-a, W3). Answers are what the person typed,
 * as strings, in the units they think in (level heights and widths in metres, layer thicknesses in millimetres); the
 * inputs are the API contracts in space.ts. Limits come from the contract schemas, so the messages here never drift
 * from what the API accepts.
 */

/** A result with an input, or a message per wrong answer. */
export type Checked<T> = { ok: true; input: T } | { ok: false; errors: Record<string, string> };

// ---------- Numbers ----------

/** A typed decimal: spaces trimmed, a comma read as a decimal point. NaN when it is not a number. */
export function parseDecimal(text: string): number {
  const t = text.trim().replace(",", ".");
  return /^-?(\d+\.?\d*|\.\d+)$/.test(t) ? Number(t) : NaN;
}

const roundTo = (n: number, places: number) => Math.round(n * 10 ** places) / 10 ** places;
/** A number as an answer: rounded to the given places, without trailing zeros. */
const show = (n: number, places: number) => String(roundTo(n, places));

interface Limits {
  min: number;
  max: number;
  /** Whether `min` itself is allowed (min(0)) or only numbers above it (positive()). */
  minAllowed: boolean;
}

/** Bounds of a number schema, read from the schema itself. */
function limitsOf(schema: z.ZodNumber): Limits {
  const min = schema.minValue ?? -Infinity;
  return { min, max: schema.maxValue ?? Infinity, minAllowed: schema.safeParse(min).success };
}

const rangeMessage = (l: Limits, unit: string, scale = 1) =>
  l.minAllowed ? `Between ${l.min * scale} and ${l.max * scale} ${unit}` : `More than ${l.min * scale} and at most ${l.max * scale} ${unit}`;

/** A typed number checked against limits: the number in the schema's unit, or a message. */
function checkNumber(text: string, limits: Limits, opts: { unit: string; scale?: number; places: number; missing: string }): number | string {
  const scale = opts.scale ?? 1;
  const typed = parseDecimal(text);
  if (Number.isNaN(typed)) return opts.missing;
  const value = roundTo(typed / scale, opts.places);
  const inRange = (limits.minAllowed ? value >= limits.min : value > limits.min) && value <= limits.max;
  return inRange ? value : rangeMessage(limits, opts.unit, scale);
}

// ---------- Building ----------

const heightLimits = limitsOf(buildingInputSchema.shape.groundLevelHeightM);

export type LevelHeights = { -readonly [K in keyof typeof LEVEL_HEIGHT_DEFAULTS]: number };
export type HeightField = keyof LevelHeights;
export const HEIGHT_LIMITS = { min: heightLimits.min, max: heightLimits.max };

export interface BuildingAnswers {
  /** The drawn footprint, closed and valid; null while there is none. */
  footprint: SpacePolygon | null;
  groundLevelNodeId: string | null;
  groundLevelHeightM: string;
  typicalLevelHeightM: string;
  belowGroundLevelHeightM: string;
}

const bySort = (a: SpaceNode, b: SpaceNode) => a.sort - b.sort || a.code.localeCompare(b.code);

/** The nodes of the pack's column type (towers), in tree order. None for a corridor pack. */
export function columnsOf(model: SpaceModel): SpaceNode[] {
  const space = model.space;
  return space.kind === "stack" ? model.nodes.filter((n) => n.nodeType === space.column) : [];
}

/** The level nodes (floors) directly under a column, in sort order, as the API stacks them. */
export function levelsOf(model: SpaceModel, columnId: string): SpaceNode[] {
  const space = model.space;
  if (space.kind !== "stack") return [];
  return model.nodes.filter((n) => n.parentId === columnId && n.nodeType === space.level).sort(bySort);
}

/**
 * The level the questions suggest as ground, by the pack's ground word in any case: a level named exactly that, else
 * the first that holds it as a whole word ("Ground floor", not "Underground parking"), else the first that holds it at
 * all, else the first level.
 */
export function defaultGroundLevel(levels: SpaceNode[], groundWord: string): string | null {
  const word = groundWord.trim().toLowerCase();
  const name = (l: SpaceNode) => l.name.trim().toLowerCase();
  const wholeWord = new RegExp(`(^|[^\\p{L}\\p{N}])${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^\\p{L}\\p{N}])`, "u");
  const pick = word ? (levels.find((l) => name(l) === word) ?? levels.find((l) => wholeWord.test(name(l))) ?? levels.find((l) => name(l).includes(word))) : undefined;
  return (pick ?? levels[0])?.id ?? null;
}

const generatedHeight = (l: SpaceNode) => (l.shape?.source === "generated" ? l.shape.heightM : null);

/** The most frequent of some numbers, or null. */
function mostCommon(values: number[]): number | null {
  const counts = new Map<number, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  let best: number | null = null;
  for (const [v, c] of counts) if (best === null || c > counts.get(best)!) best = v;
  return best;
}

/**
 * Where the questions start for a column: a column shaped before starts from its footprint, its ground level (the first
 * level at or above elevation 0) and the heights its generated levels were given; a new one from no footprint, the
 * default ground level and the default heights.
 */
export function buildingAnswersFor(model: SpaceModel, columnId: string): BuildingAnswers {
  const column = model.nodes.find((n) => n.id === columnId);
  const levels = levelsOf(model, columnId);
  const groundWord = model.space.kind === "stack" ? model.space.groundLevel : "";
  const groundIndex = levels.findIndex((l) => l.shape?.baseElevationM != null && l.shape.baseElevationM >= 0);
  const ground = groundIndex >= 0 ? levels[groundIndex]! : null;
  const above = levels.slice(groundIndex + 1).map(generatedHeight);
  const below = groundIndex > 0 ? levels.slice(0, groundIndex).map(generatedHeight) : [];
  const known = (xs: (number | null)[]) => xs.filter((x): x is number => x !== null);
  const heights: LevelHeights = {
    groundLevelHeightM: (ground && generatedHeight(ground)) ?? LEVEL_HEIGHT_DEFAULTS.groundLevelHeightM,
    typicalLevelHeightM: (ground && mostCommon(known(above))) ?? LEVEL_HEIGHT_DEFAULTS.typicalLevelHeightM,
    belowGroundLevelHeightM: (ground && mostCommon(known(below))) ?? LEVEL_HEIGHT_DEFAULTS.belowGroundLevelHeightM,
  };
  return {
    footprint: column?.shape?.footprint ?? null,
    groundLevelNodeId: ground?.id ?? defaultGroundLevel(levels, groundWord),
    groundLevelHeightM: show(heights.groundLevelHeightM, 3),
    typicalLevelHeightM: show(heights.typicalLevelHeightM, 3),
    belowGroundLevelHeightM: show(heights.belowGroundLevelHeightM, 3),
  };
}

/** Typed level heights in metres, to the millimetre; null for each one that is not a valid height. */
export function heightsOf(a: Pick<BuildingAnswers, HeightField>): { [K in HeightField]: number | null } {
  const one = (t: string) => {
    const v = checkNumber(t, heightLimits, { unit: "m", places: 3, missing: "" });
    return typeof v === "number" ? v : null;
  };
  return { groundLevelHeightM: one(a.groundLevelHeightM), typicalLevelHeightM: one(a.typicalLevelHeightM), belowGroundLevelHeightM: one(a.belowGroundLevelHeightM) };
}

/**
 * The answers as the building input, or a message per wrong answer. Heights are metres to the millimetre, footprint
 * positions to 7 decimals (about 1 cm). `words` name the level node type ("Floor") and the footprint in the messages.
 */
export function toBuildingInput(a: BuildingAnswers, words: { level: string; footprint: string }): Checked<BuildingInput> {
  const errors: Record<string, string> = {};
  if (!a.footprint) errors.footprint = `Draw the ${inSentence(words.footprint)} on the map`;
  if (!a.groundLevelNodeId) errors.groundLevelNodeId = `Pick the ${inSentence(words.level)} at ground level`;
  const heights: Partial<LevelHeights> = {};
  for (const f of ["groundLevelHeightM", "typicalLevelHeightM", "belowGroundLevelHeightM"] as const) {
    const v = checkNumber(a[f], heightLimits, { unit: "m", places: 3, missing: "Enter a height in metres" });
    if (typeof v === "number") heights[f] = v;
    else errors[f] = v;
  }
  if (Object.keys(errors).length) return { ok: false, errors };
  const ring = a.footprint!.coordinates[0]!.map(([x, y]) => [roundTo(x, 7), roundTo(y, 7)] as [number, number]);
  const input = { footprint: { type: "Polygon" as const, coordinates: [ring] as [[number, number][]] }, groundLevelNodeId: a.groundLevelNodeId!, ...(heights as LevelHeights) };
  const parsed = buildingInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, errors: { footprint: parsed.error.issues[0]?.message ?? `The ${inSentence(words.footprint)} is not valid` } };
  return { ok: true, input };
}

/**
 * Whether the API refused a building save for its footprint (so the setup offers the outline again): a 400 with the
 * INVALID_FOOTPRINT code, or a schema issue under `footprint`.
 */
export function footprintRefused(status: number, body: unknown): boolean {
  if (status !== 400 || !body || typeof body !== "object") return false;
  const b = body as { code?: unknown; issues?: unknown };
  if (b.code === INVALID_FOOTPRINT) return true;
  return Array.isArray(b.issues) && b.issues.some((i: { path?: unknown }) => typeof i?.path === "string" && (i.path === "footprint" || i.path.startsWith("footprint.")));
}

/** A level as the answers would stack it, for the elevation diagram and preview. */
export interface StackedLevel {
  id: string;
  name: string;
  baseElevationM: number;
  heightM: number;
  /** Its shape came from a CAD or IFC import and is kept as it is. */
  imported: boolean;
}

const mm = (m: number) => roundTo(m, 3);

/**
 * The levels of a column stacked as the API will (model-stack.ts): the ground level at 0 with its height, the levels
 * after it in sort order stacked up at the typical height, those before it stacked down at the below-ground height. An
 * imported level keeps its shape and the generated ones sit flush against it. Bottom up; empty without a ground level.
 */
export function levelStack(levels: SpaceNode[], groundLevelNodeId: string | null, heights: LevelHeights): StackedLevel[] {
  const groundIndex = levels.findIndex((l) => l.id === groundLevelNodeId);
  if (groundIndex < 0) return [];
  const kept = (l: SpaceNode) => (l.shape && l.shape.source !== "generated" ? l.shape : null);
  const placed = (l: SpaceNode) => {
    const k = kept(l);
    return k && k.baseElevationM !== null && k.heightM !== null ? { base: k.baseElevationM, height: k.heightM } : null;
  };
  const out = new Map<string, StackedLevel>();
  const groundBase = placed(levels[groundIndex]!)?.base ?? 0;

  let top = groundBase;
  for (let i = groundIndex; i < levels.length; i++) {
    const l = levels[i]!;
    const fixed = placed(l);
    if (fixed) {
      out.set(l.id, { id: l.id, name: l.name, baseElevationM: fixed.base, heightM: fixed.height, imported: true });
      top = mm(fixed.base + fixed.height);
      continue;
    }
    const height = i === groundIndex ? heights.groundLevelHeightM : heights.typicalLevelHeightM;
    out.set(l.id, { id: l.id, name: l.name, baseElevationM: mm(top), heightM: height, imported: kept(l) !== null });
    top = mm(top + height);
  }
  let bottom = groundBase;
  for (let i = groundIndex - 1; i >= 0; i--) {
    const l = levels[i]!;
    const fixed = placed(l);
    if (fixed) {
      out.set(l.id, { id: l.id, name: l.name, baseElevationM: fixed.base, heightM: fixed.height, imported: true });
      bottom = mm(fixed.base);
      continue;
    }
    const height = heights.belowGroundLevelHeightM;
    bottom = mm(bottom - height);
    out.set(l.id, { id: l.id, name: l.name, baseElevationM: bottom, heightM: height, imported: kept(l) !== null });
  }
  return levels.map((l) => out.get(l.id)!);
}

// ---------- Cross-section ----------

const sectionShape = crossSectionInputSchema.shape;
const widthLimits = {
  carriagewayWidthM: limitsOf(sectionShape.carriagewayWidthM),
  medianWidthM: limitsOf(sectionShape.medianWidthM),
  shoulderWidthM: limitsOf(sectionShape.shoulderWidthM),
};
const thicknessLimits = limitsOf(sectionShape.layers.element.shape.thicknessM);

export type WidthField = keyof typeof widthLimits;
export const WIDTH_LIMITS = widthLimits;
/** Layer thickness limits in millimetres, as typed. */
export const THICKNESS_LIMITS_MM = { min: thicknessLimits.min * 1000, max: thicknessLimits.max * 1000 };

/** A new road's section, in metres: a two-lane carriageway (3.5 m per side), no median, shoulders of 1.5 m. */
export const CROSS_SECTION_DEFAULTS = { carriagewayWidthM: 3.5, medianWidthM: 0, shoulderWidthM: 1.5 } as const;

export interface LayerAnswer {
  layer: string;
  /** Whether the road has this layer; a left-out layer keeps its thickness for when it is put back. */
  included: boolean;
  thicknessMm: string;
}

export interface CrossSectionAnswers {
  carriagewayWidthM: string;
  medianWidthM: string;
  shoulderWidthM: string;
  /** Every layer of the pack, bottom up in construction order. */
  layers: LayerAnswer[];
}

const toMm = (m: number) => show(m * 1000, 1);

/**
 * Where the section editor starts: the saved cross-section with every pack layer listed (layers it left out shown off,
 * at the pack's default thickness), or the defaults with every layer at the pack's thickness.
 */
export function crossSectionAnswersFor(model: SpaceModel, pack: VerticalPack): CrossSectionAnswers {
  const saved = model.crossSection;
  const widths = saved ?? CROSS_SECTION_DEFAULTS;
  return {
    carriagewayWidthM: show(widths.carriagewayWidthM, 3),
    medianWidthM: show(widths.medianWidthM, 3),
    shoulderWidthM: show(widths.shoulderWidthM, 3),
    layers: pack.layers.map((l) => {
      const kept = saved?.layers.find((s) => s.layer === l.key);
      const thickness = kept?.thicknessM ?? l.thicknessM;
      return { layer: l.key, included: saved ? kept !== undefined : true, thicknessMm: thickness === undefined ? "" : toMm(thickness) };
    }),
  };
}

/**
 * The answers as the cross-section input, or a message per wrong answer (a layer's under `layer:<key>`). Widths are
 * metres to the millimetre; thicknesses are typed in millimetres and sent in metres. Only included layers go, in the
 * order given (the pack's, bottom up).
 */
export function toCrossSectionInput(a: CrossSectionAnswers): Checked<CrossSectionInput> {
  const errors: Record<string, string> = {};
  const widths: Partial<Record<WidthField, number>> = {};
  for (const f of ["carriagewayWidthM", "medianWidthM", "shoulderWidthM"] as const) {
    const v = checkNumber(a[f], widthLimits[f], { unit: "m", places: 3, missing: "Enter a width in metres" });
    if (typeof v === "number") widths[f] = v;
    else errors[f] = v;
  }
  const layers: CrossSectionInput["layers"] = [];
  for (const l of a.layers.filter((x) => x.included)) {
    const v = checkNumber(l.thicknessMm, thicknessLimits, { unit: "mm", scale: 1000, places: 4, missing: "Enter a thickness in millimetres" });
    if (typeof v === "number") layers.push({ layer: l.layer, thicknessM: v });
    else errors[`layer:${l.layer}`] = v;
  }
  if (!a.layers.some((l) => l.included)) errors.layers = "Keep at least one layer";
  if (Object.keys(errors).length) return { ok: false, errors };
  return { ok: true, input: { ...(widths as Record<WidthField, number>), layers } };
}

/** The full width across both sides (2 x carriageway + median + 2 x shoulder) and the depth of all layers, in metres. */
export function sectionTotals(s: CrossSectionInput): { fullWidthM: number; depthM: number } {
  return {
    fullWidthM: mm(2 * s.carriagewayWidthM + s.medianWidthM + 2 * s.shoulderWidthM),
    depthM: mm(s.layers.reduce((sum, l) => sum + l.thicknessM, 0)),
  };
}
