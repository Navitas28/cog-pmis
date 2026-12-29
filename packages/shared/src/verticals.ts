/**
 * Vertical packs: configuration that makes the generic core behave like a building or a road project.
 * Core code must read node types, stages, layers and labels from here, never hardcode them.
 * See docs/domain-model.md section 9.
 */
import type { SpacePackConfig } from "./space.js";

export const VERTICAL_KEYS = ["building", "road"] as const;
export type VerticalKey = (typeof VERTICAL_KEYS)[number];

export interface NodeTypeDef {
  key: string;
  /** Node type keys allowed as children. */
  children: string[];
  /** True when nodes of this type carry a chainage range instead of being a pure tree level. */
  linear?: boolean;
  /**
   * Where a node of a type that is not linear sits along the chainage, when it is given one: over a range (a package,
   * which a schedule import may create without one) or at one point (a structure such as a culvert).
   */
  chainage?: "range" | "point";
  /** Short code prefix used when generating node codes, for example "T" for tower. */
  codePrefix: string;
  /** How schedule task names, WBS names and activity codes name a location of this type (project import, ADR 0026). */
  words?: LocationWords;
}

/**
 * The words that name locations of one node type in a schedule file (ADR 0026, shortcut 92). The outline classifier
 * finds locations only through these, so core code holds no vertical words.
 */
export interface LocationWords {
  /**
   * Words that mark a location of this type. After a marker comes its identifier ("Tower A", "Block 2", "Floor 3");
   * before it a level's word or number ("Ground floor", "3rd floor").
   */
  markers: string[];
  /**
   * Locations of this type known by name, in order from the bottom: the name shown, a short code, the words that name
   * it, and its number when it has one ("3rd floor" is the level numbered 3). Words of a level that is not
   * `standalone` name it only next to a marker ("First floor", never "First coat").
   */
  levels?: LocationLevelDef[];
}

export interface LocationLevelDef {
  name: string;
  code: string;
  words: string[];
  number?: number;
  standalone?: boolean;
}

const ORDINAL_UNITS = ["", "first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth"];
const ORDINAL_TEENS = ["tenth", "eleventh", "twelfth", "thirteenth", "fourteenth", "fifteenth", "sixteenth", "seventeenth", "eighteenth", "nineteenth"];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty"];
const TENS_ORDINAL = ["", "", "twentieth", "thirtieth", "fortieth", "fiftieth", "sixtieth"];
const ordinalWord = (n: number) => (n < 10 ? ORDINAL_UNITS[n]! : n < 20 ? ORDINAL_TEENS[n - 10]! : n % 10 === 0 ? TENS_ORDINAL[n / 10]! : `${TENS[Math.floor(n / 10)]}-${ORDINAL_UNITS[n % 10]}`);
const ordinalSuffix = (n: number) => (n % 100 >= 11 && n % 100 <= 13 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th"));

/** Floors of a building numbered 1 to 60: "First floor", known as "first" or "1st". */
const numberedFloors = (): LocationLevelDef[] =>
  Array.from({ length: 60 }, (_, i) => {
    const n = i + 1;
    const word = ordinalWord(n);
    return { name: `${word[0]!.toUpperCase()}${word.slice(1)} floor`, code: String(n), words: [word, `${n}${ordinalSuffix(n)}`], number: n };
  });

export interface StageDef {
  key: string;
  /** Share of the item's work this stage represents, 0-1. Stages of a list sum to 1. */
  weight: number;
}

export interface LayerDef {
  key: string;
  /** Typical compacted thickness in metres, used to suggest quantity from a chainage range. */
  thicknessM?: number;
}

export interface VerticalPack {
  key: VerticalKey;
  version: number;
  rootNodeType: string;
  nodeTypes: NodeTypeDef[];
  /** Stage lists by BOQ item category key. "default" applies when no category matches. */
  stages: Record<string, StageDef[]>;
  /** Pavement or other layers for linear work, in construction order. Empty for non-linear verticals. */
  layers: LayerDef[];
  /** Label overrides for this vertical, keyed by label key. */
  labels: Record<string, LabelForms>;
  /**
   * Spatial overview on the project dashboard (domain model 18).
   * stack: nodes of the level type drawn as a stack inside each node of the column type (floors in towers).
   * map: linear work drawn along the alignment, coloured per layer.
   */
  overview: { kind: "stack"; column: string; level: string } | { kind: "map" };
  /** How the 3D space draws this vertical (plan 3d-space-phase-a): a stack of levels in columns, or a road corridor. */
  space: SpacePackConfig;
  /** An invented project of this vertical, shown as the example in the new project form; never a real project or place. */
  exampleProject: { name: string; code: string };
}

export interface LabelForms {
  one: string;
  many: string;
  short?: string;
}

export const BUILDING_PACK: VerticalPack = {
  key: "building",
  version: 1,
  rootNodeType: "site",
  nodeTypes: [
    { key: "site", children: ["building"], codePrefix: "S" },
    { key: "building", children: ["tower", "floor"], codePrefix: "B" },
    { key: "tower", children: ["floor"], codePrefix: "T", words: { markers: ["tower", "block", "wing"] } },
    {
      key: "floor",
      children: ["unit", "zone"],
      codePrefix: "F",
      words: {
        markers: ["floor", "level"],
        levels: [
          { name: "Basement", code: "B", words: ["basement", "cellar"], standalone: true },
          { name: "Stilt", code: "S", words: ["stilt"], standalone: true },
          { name: "Ground floor", code: "G", words: ["ground", "gf"], number: 0 },
          ...numberedFloors(),
          { name: "Terrace", code: "T", words: ["terrace"], standalone: true },
          { name: "LMR", code: "LMR", words: ["lmr", "lift machine room"], standalone: true },
        ],
      },
    },
    { key: "unit", children: ["zone"], codePrefix: "U" },
    { key: "zone", children: [], codePrefix: "Z" },
  ],
  stages: {
    structure: [
      { key: "shuttering", weight: 0.2 },
      { key: "reinforcement", weight: 0.3 },
      { key: "slab_cast", weight: 0.4 },
      { key: "deshuttering", weight: 0.1 },
    ],
    masonry: [
      { key: "blockwork", weight: 0.6 },
      { key: "plaster", weight: 0.4 },
    ],
    finishes: [
      { key: "base_coat", weight: 0.4 },
      { key: "finish_coat", weight: 0.6 },
    ],
    default: [
      { key: "started", weight: 0.5 },
      { key: "completed", weight: 0.5 },
    ],
  },
  layers: [],
  labels: {},
  overview: { kind: "stack", column: "tower", level: "floor" },
  space: { kind: "stack", column: "tower", level: "floor", groundLevel: "Ground", regionTypes: ["unit", "zone"], roomType: "zone", outlineLayers: ["wall", "bld.?out", "out.?line", "balcony", "col.?hatch", "column"], roomLayers: ["wall", "col.?hatch", "column", "door", "window", "beam", "furn", "fixture", "plumb"], roomNames: ["living", "bed ?room", "m[.]? ?bed", "kitchen", "dining", "toilet", "bath", "utility", "lobby", "balcony", "study", "store", "foyer", "pooja", "puja", "office", "shop", "hall", "room", "lounge", "wc"] },
  exampleProject: { name: "Lakeview Residences", code: "LVR-01" },
};

export const ROAD_PACK: VerticalPack = {
  key: "road",
  version: 1,
  rootNodeType: "package",
  nodeTypes: [
    { key: "package", children: ["stretch", "structure"], chainage: "range", codePrefix: "P" },
    { key: "stretch", children: ["segment", "structure"], linear: true, codePrefix: "ST" },
    { key: "segment", children: [], linear: true, codePrefix: "SG" },
    { key: "structure", children: [], chainage: "point", codePrefix: "CS" },
  ],
  stages: {
    default: [
      { key: "started", weight: 0.5 },
      { key: "completed", weight: 0.5 },
    ],
  },
  layers: [
    { key: "subgrade", thicknessM: 0.5 },
    { key: "gsb", thicknessM: 0.2 },
    { key: "wmm", thicknessM: 0.25 },
    { key: "dbm", thicknessM: 0.05 },
    { key: "bc", thicknessM: 0.04 },
  ],
  labels: {
    site: { one: "Package", many: "Packages" },
    customer: { one: "Employer", many: "Employers" },
  },
  overview: { kind: "map" },
  space: { kind: "corridor" },
  exampleProject: { name: "Ring road widening, km 0 to 12", code: "RRW-01" },
};

export const VERTICAL_PACKS: Record<VerticalKey, VerticalPack> = {
  building: BUILDING_PACK,
  road: ROAD_PACK,
};

export function getPack(key: string): VerticalPack {
  const pack = VERTICAL_PACKS[key as VerticalKey];
  if (!pack) throw new Error(`Unknown vertical: ${key}`);
  return pack;
}

export function stagesFor(pack: VerticalPack, category: string | null | undefined): StageDef[] {
  return (category && pack.stages[category]) || pack.stages.default!;
}

/**
 * The item categories of a pack (domain model 9.2): the keys of its stage lists other than "default", in pack order.
 * A BOQ item's category is one of these or empty; empty items record progress by the default stage list.
 */
export function categoriesOf(pack: VerticalPack): string[] {
  return Object.keys(pack.stages).filter((k) => k !== "default");
}

/**
 * The category key a text names in this pack: its key or its label, ignoring case and outer spaces. Null when it
 * names none. Blank text is not a category either; callers treat it as "no category" before asking.
 */
export function matchCategory(pack: VerticalPack, text: string, label: (key: string) => string = (k) => k): string | null {
  const t = text.trim().toLowerCase();
  if (!t) return null;
  return categoriesOf(pack).find((k) => k === t || label(k).trim().toLowerCase() === t) ?? null;
}

/** Chainage in metres to the conventional "km+m" text, for example 12350 -> "12+350". */
export function formatChainage(metres: number): string {
  const km = Math.floor(metres / 1000);
  const m = Math.round(metres - km * 1000);
  return `${km}+${String(m).padStart(3, "0")}`;
}

/** A chainage range with its side when the work is on one side only: "1+000 to 1+500", or "1+000 to 1+500 LHS". */
export function formatChainageRange(from: number, to: number, side?: string | null): string {
  return `${formatChainage(from)} to ${formatChainage(to)}${side && side !== "both" ? ` ${side.toUpperCase()}` : ""}`;
}

/** Parses "12+350" or "12.350" (km) or a plain number of metres. Returns metres. */
export function parseChainage(text: string): number {
  const t = text.trim();
  const plus = /^(\d+)\+(\d{1,3})$/.exec(t);
  if (plus) return Number(plus[1]) * 1000 + Number(plus[2]);
  const km = /^(\d+)\.(\d+)$/.exec(t);
  if (km) return Math.round(Number(t) * 1000);
  const n = Number(t);
  if (Number.isFinite(n)) return n;
  throw new Error(`Invalid chainage: ${text}`);
}
