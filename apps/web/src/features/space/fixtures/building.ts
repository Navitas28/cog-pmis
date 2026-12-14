import { BUILDING_PACK, type NodeSummary, type SpaceModel, type SpaceNode, type SpacePolygon, type SpaceTimeline } from "@pmis/shared";
import { FIXTURE_TODAY, fid, monthEnds, monthsSince, pct } from "./common";

/**
 * A building as GET /projects/:id/space would give it once the questions are answered: the seeded Whitefield site,
 * one tower of a basement, a ground floor and floors 1 to 9, with generated shapes (basement 3.3 m, ground 3.6 m,
 * typical 3.0 m).
 */

const PROJECT_ID = fid(1000);
const SITE_ID = fid(1001);
const BUILDING_ID = fid(1002);
const TOWER_ID = fid(1003);

/** The seeded site boundary in Whitefield, Bengaluru (apps/api/src/db/seed/building.ts). */
const SITE: SpacePolygon = {
  type: "Polygon",
  coordinates: [
    [
      [77.74732, 12.97081],
      [77.74888, 12.97105],
      [77.74906, 12.96997],
      [77.7475, 12.96973],
      [77.74732, 12.97081],
    ],
  ],
};

/** About 40 m east-west by 18 m north-south, centred on the site. */
const TOWER_FOOTPRINT: SpacePolygon = {
  type: "Polygon",
  coordinates: [
    [
      [77.748006, 12.970309],
      [77.748374, 12.970309],
      [77.748374, 12.970471],
      [77.748006, 12.970471],
      [77.748006, 12.970309],
    ],
  ],
};

const BASEMENT_M = 3.3;
const GROUND_M = 3.6;
const TYPICAL_M = 3.0;

/** The tower's levels bottom up: code suffix, name, base elevation and height in metres. */
export const BUILDING_LEVELS = [
  { suffix: "B", name: "Basement", base: -BASEMENT_M, height: BASEMENT_M },
  { suffix: "G", name: "Ground floor", base: 0, height: GROUND_M },
  ...Array.from({ length: 9 }, (_, i) => ({
    suffix: `F${String(i + 1).padStart(2, "0")}`,
    name: `Floor ${i + 1}`,
    base: Math.round((GROUND_M + i * TYPICAL_M) * 1000) / 1000,
    height: TYPICAL_M,
  })),
].map((l, i) => ({ ...l, id: fid(1010 + i), sort: i }));

const node = (n: Omit<SpaceNode, "fromChainage" | "toChainage" | "side">): SpaceNode => ({ ...n, fromChainage: null, toChainage: null, side: null });

export const buildingModel: SpaceModel = {
  projectId: PROJECT_ID,
  vertical: "building",
  space: BUILDING_PACK.space,
  origin: { lon: 77.74819, lat: 12.97039 },
  site: SITE,
  bounds: [77.74732, 12.96973, 77.74906, 12.97105],
  nodes: [
    node({ id: SITE_ID, parentId: null, nodeType: "site", code: "S1", name: "Whitefield Site", depth: 0, sort: 0, shape: null, resolvedFootprint: null }),
    node({ id: BUILDING_ID, parentId: SITE_ID, nodeType: "building", code: "B1", name: "Building 1", depth: 1, sort: 0, shape: null, resolvedFootprint: null }),
    node({
      id: TOWER_ID,
      parentId: BUILDING_ID,
      nodeType: "tower",
      code: "B1-T1",
      name: "Tower 1",
      depth: 2,
      sort: 1,
      shape: { source: "generated", footprint: TOWER_FOOTPRINT, baseElevationM: null, heightM: null },
      resolvedFootprint: TOWER_FOOTPRINT,
    }),
    ...BUILDING_LEVELS.map((l) =>
      node({
        id: l.id,
        parentId: TOWER_ID,
        nodeType: "floor",
        code: `B1-T1-${l.suffix}`,
        name: l.name,
        depth: 3,
        sort: l.sort,
        shape: { source: "generated", footprint: null, baseElevationM: l.base, heightM: l.height },
        resolvedFootprint: TOWER_FOOTPRINT,
      }),
    ),
  ],
  alignment: null,
  crossSection: null,
};

// ---------- Timeline ----------

const FIRST_MONTH = "2026-01";
/** Each level starts 1.5 months after the one below and takes 2.5 months; the top floor finishes in June 2027. */
const START_STEP = 1.5;
const DURATION = 2.5;
/** Months each level runs late: the lower floors a little, floors 4 and up badly (the crane breakdown). */
const lagOf = (level: number) => (level >= 6 ? 1.2 : 0.3);

const asOfMonths = (date: string) => Math.min(monthsSince(FIRST_MONTH, date), monthsSince(FIRST_MONTH, FIXTURE_TODAY));
const plannedShare = (level: number, date: string) => (monthsSince(FIRST_MONTH, date) - START_STEP * level) / DURATION;
/** Achieved stops at today: nothing is recorded in the future. */
const achievedShare = (level: number, date: string) => (asOfMonths(date) - START_STEP * level - lagOf(level)) / DURATION;
const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;

function buildingFrame(date: string) {
  const levels = BUILDING_LEVELS.map((l, i) => ({ id: l.id, percent: pct(achievedShare(i, date)), plannedPercent: pct(plannedShare(i, date)) }));
  // Every level carries the same value, so the roll-up is the mean.
  const rollup = { percent: Math.round(mean(levels.map((l) => l.percent)) * 10) / 10, plannedPercent: Math.round(mean(levels.map((l) => l.plannedPercent)) * 10) / 10 };
  return { date, nodes: [{ id: SITE_ID, ...rollup }, { id: BUILDING_ID, ...rollup }, { id: TOWER_ID, ...rollup }, ...levels], lanes: [] };
}

export const buildingTimeline: SpaceTimeline = {
  today: FIXTURE_TODAY,
  hasPlan: true,
  frames: monthEnds(FIRST_MONTH, 18, FIXTURE_TODAY).map(buildingFrame),
  ai: [
    // Over the work the AI has an estimate for: Floor 3 agrees, Floor 4 reads behind what was reported, Floor 5's
    // blockwork reads started though nothing is reported yet. Variance is reported minus AI, as the API gives it.
    { id: BUILDING_LEVELS[4]!.id, percent: 100, reportedPercent: 100, variance: 0 },
    { id: BUILDING_LEVELS[5]!.id, percent: 88, reportedPercent: 100, variance: 12 },
    { id: BUILDING_LEVELS[6]!.id, percent: 8, reportedPercent: 0, variance: -8 },
  ],
};

// ---------- Node summary of Floor 5 ----------

/** Floor 5: structure done, masonry not started, well behind plan; the AI sees the first blockwork. */
const FLOOR_5 = BUILDING_LEVELS[6]!;
const floor5Today = buildingTimeline.frames.find((f) => f.date === FIXTURE_TODAY)!.nodes.find((n) => n.id === FLOOR_5.id)!;
const FLOOR_5_VALUE = 4854800;
const share = (p: number | null) => (((p ?? 0) / 100) * FLOOR_5_VALUE).toFixed(2);

export const buildingNodeSummary: NodeSummary = {
  node: {
    id: FLOOR_5.id,
    nodeType: "floor",
    code: `B1-T1-${FLOOR_5.suffix}`,
    name: FLOOR_5.name,
    path: [
      { id: SITE_ID, name: "Whitefield Site", nodeType: "site" },
      { id: BUILDING_ID, name: "Building 1", nodeType: "building" },
      { id: TOWER_ID, name: "Tower 1", nodeType: "tower" },
    ],
  },
  progress: {
    percent: floor5Today.percent,
    plannedPercent: floor5Today.plannedPercent,
    ai: { value: "595200.00", percent: 8, reportedPercent: 0, variance: -8 },
    value: FLOOR_5_VALUE.toFixed(2),
    achievedValue: share(floor5Today.percent),
    plannedValue: share(floor5Today.plannedPercent),
  },
  allocations: [
    {
      id: fid(1101),
      boqItemId: fid(1201),
      itemCode: "2.1",
      itemName: "RCC M25 in slabs and beams",
      unit: "cum",
      locationId: FLOOR_5.id,
      locationName: FLOOR_5.name,
      layer: null,
      fromChainage: null,
      toChainage: null,
      side: null,
      allocatedQuantity: "142.0000",
      doneQuantity: "142.0000",
      leftQuantity: "0.0000",
      percent: 100,
      rate: "7800.00",
      amount: "1107600.00",
    },
    {
      id: fid(1102),
      boqItemId: fid(1202),
      itemCode: "2.2",
      itemName: "Reinforcement steel Fe 500D",
      unit: "MT",
      locationId: FLOOR_5.id,
      locationName: FLOOR_5.name,
      layer: null,
      fromChainage: null,
      toChainage: null,
      side: null,
      allocatedQuantity: "18.5000",
      doneQuantity: "18.5000",
      leftQuantity: "0.0000",
      percent: 100,
      rate: "72000.00",
      amount: "1332000.00",
    },
    {
      id: fid(1103),
      boqItemId: fid(1203),
      itemCode: "3.1",
      itemName: "AAC blockwork 200 mm",
      unit: "cum",
      locationId: FLOOR_5.id,
      locationName: FLOOR_5.name,
      layer: null,
      fromChainage: null,
      toChainage: null,
      side: null,
      allocatedQuantity: "96.0000",
      doneQuantity: "0.0000",
      leftQuantity: "96.0000",
      percent: 0,
      rate: "6200.00",
      amount: "595200.00",
    },
    {
      id: fid(1104),
      boqItemId: fid(1204),
      itemCode: "4.1",
      itemName: "Internal plaster 12 mm",
      unit: "sqm",
      locationId: FLOOR_5.id,
      locationName: FLOOR_5.name,
      layer: null,
      fromChainage: null,
      toChainage: null,
      side: null,
      allocatedQuantity: "2600.0000",
      doneQuantity: "0.0000",
      leftQuantity: "2600.0000",
      percent: 0,
      rate: "700.00",
      amount: "1820000.00",
    },
  ],
  activities: [
    {
      id: fid(1301),
      code: "3.7",
      name: "Floor 5 structure",
      status: "done",
      plannedStart: "2026-10-01",
      plannedFinish: "2026-11-10",
      actualStart: "2026-11-06",
      actualFinish: "2026-12-10",
      projectedFinish: "2026-12-10",
      slackDays: null,
      delayDays: 30,
      critical: false,
    },
    {
      id: fid(1302),
      code: "4.7",
      name: "Floor 5 masonry",
      status: "not_started",
      plannedStart: "2026-11-11",
      plannedFinish: "2026-12-20",
      actualStart: null,
      actualFinish: null,
      projectedFinish: "2027-01-28",
      slackDays: 0,
      delayDays: 39,
      critical: true,
    },
    {
      id: fid(1303),
      code: "5.7",
      name: "Floor 5 plaster",
      status: "not_started",
      plannedStart: "2026-12-21",
      plannedFinish: "2027-01-31",
      actualStart: null,
      actualFinish: null,
      projectedFinish: "2027-03-10",
      slackDays: 0,
      delayDays: 38,
      critical: true,
    },
  ],
  observations: {
    open: 2,
    latest: [
      {
        id: fid(1401),
        capturedAt: "2026-12-12T10:24:00+05:30",
        status: "open",
        workName: "3.1 AAC blockwork 200 mm",
        estimatedPercent: 8,
        confidence: 0.86,
        note: null,
      },
      {
        id: fid(1402),
        capturedAt: "2026-12-05T16:02:00+05:30",
        status: "open",
        workName: "3.1 AAC blockwork 200 mm",
        estimatedPercent: 4,
        confidence: 0.79,
        note: "East wing hidden by scaffolding",
      },
    ],
  },
  hindrances: [
    {
      id: fid(1501),
      title: "Get the tower crane back in service after the breakdown",
      since: "2026-11-01",
      dueDate: "2026-12-20",
      overdue: false,
      allocationId: fid(1103),
      itemCode: "3.1",
      itemName: "AAC blockwork 200 mm",
    },
  ],
  counts: { openTasks: 3, comments: 5 },
};
