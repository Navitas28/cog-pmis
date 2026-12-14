import { ROAD_PACK, type NodeSummary, type SpaceLane, type SpaceModel, type SpaceNode, type SpaceRange, type SpaceTimeline, type TimelineLane } from "@pmis/shared";
import { FIXTURE_TODAY, clamp01, fid, monthEnds, monthsSince, pct } from "./common";
import { ROAD_ALIGNMENT_COORDINATES, ROAD_BOUNDS, ROAD_ORIGIN } from "./road-alignment";

/**
 * A road as GET /projects/:id/space would give it: the first 5 km of the seeded SH-17 alignment, one package of two
 * stretches with two segments each and a box culvert, and a four-lane cross-section (7.0 m carriageway each way, 1.5 m
 * median, 1.5 m shoulders) with the pack's layer thicknesses.
 */

const PROJECT_ID = fid(2000);
const ALIGNMENT_ID = fid(2001);
const PACKAGE_ID = fid(2002);
const LENGTH_M = 5000;

const linear = (n: Omit<SpaceNode, "side" | "shape" | "resolvedFootprint">): SpaceNode => ({ ...n, side: "both", shape: null, resolvedFootprint: null });

const STRETCHES = [0, 1].map((k) => ({ id: fid(2010 + k), code: `P1-ST${k + 1}`, from: k * 2500, to: (k + 1) * 2500, sort: k }));
const SEGMENTS = STRETCHES.flatMap((st, k) =>
  [0, 1].map((j) => ({ id: fid(2020 + k * 2 + j), parentId: st.id, code: `${st.code}-SG${j + 1}`, from: st.from + j * 1250, to: st.from + (j + 1) * 1250, sort: j })),
);
const CULVERT = { id: fid(2030), code: "P1-CV1", at: 1850 };

const km = (m: number) => `${Math.floor(m / 1000)}+${String(m % 1000).padStart(3, "0")}`;

export const roadModel: SpaceModel = {
  projectId: PROJECT_ID,
  vertical: "road",
  space: ROAD_PACK.space,
  origin: ROAD_ORIGIN,
  site: null,
  bounds: ROAD_BOUNDS,
  nodes: [
    linear({ id: PACKAGE_ID, parentId: null, nodeType: "package", code: "P1", name: "Package 1", depth: 0, sort: 0, fromChainage: 0, toChainage: LENGTH_M }),
    ...STRETCHES.flatMap((st) => [
      linear({ id: st.id, parentId: PACKAGE_ID, nodeType: "stretch", code: st.code, name: `Stretch ${km(st.from)} to ${km(st.to)}`, depth: 1, sort: st.sort, fromChainage: st.from, toChainage: st.to }),
      ...SEGMENTS.filter((sg) => sg.parentId === st.id).map((sg) =>
        linear({ id: sg.id, parentId: st.id, nodeType: "segment", code: sg.code, name: `Segment ${km(sg.from)} to ${km(sg.to)}`, depth: 2, sort: sg.sort, fromChainage: sg.from, toChainage: sg.to }),
      ),
    ]),
    linear({ id: CULVERT.id, parentId: PACKAGE_ID, nodeType: "structure", code: CULVERT.code, name: `Box culvert at ${km(CULVERT.at)}`, depth: 1, sort: 10, fromChainage: CULVERT.at, toChainage: CULVERT.at }),
  ],
  alignment: { id: ALIGNMENT_ID, name: "SH-17 centreline", startChainage: 0, endChainage: LENGTH_M, lengthM: LENGTH_M, geometry: { type: "LineString", coordinates: ROAD_ALIGNMENT_COORDINATES } },
  crossSection: {
    carriagewayWidthM: 7,
    medianWidthM: 1.5,
    shoulderWidthM: 1.5,
    layers: ROAD_PACK.layers.map((l) => ({ layer: l.key, thicknessM: l.thicknessM! })),
  },
};

// ---------- Timeline ----------

const FIRST_MONTH = "2026-03";
/** Months after the start each layer is planned to begin, bottom up; every layer advances about 1.1 km a month. */
const LAYER_START: Record<string, number> = { subgrade: 0, gsb: 2, wmm: 3.5, dbm: 6, bc: 7.5 };
const METRES_PER_MONTH = 1111;
/** The left lane runs half a month behind plan, the right lane a month. */
const LANE_LAG: Record<SpaceLane, number> = { lhs: 0.5, rhs: 1 };
/**
 * A soft spot found in the left lane's subgrade at the end of June: a range correction took 1+800 to 2+100 out again,
 * and the layers above skip it, so the gap shows in every left lane layer from then on.
 */
const CORRECTION = { lane: "lhs" as SpaceLane, from: 1800, to: 2100, date: "2026-06-30" };

const reachAt = (layer: string, months: number) => Math.min(LENGTH_M, Math.max(0, (months - LAYER_START[layer]!) * METRES_PER_MONTH));
const asOfMonths = (date: string) => Math.min(monthsSince(FIRST_MONTH, date), monthsSince(FIRST_MONTH, FIXTURE_TODAY));

function coveredAt(layer: string, lane: SpaceLane, date: string): SpaceRange[] {
  const reach = Math.round(reachAt(layer, asOfMonths(date) - LANE_LAG[lane]));
  if (reach <= 0) return [];
  if (lane !== CORRECTION.lane || date < CORRECTION.date || reach <= CORRECTION.from) return [[0, reach]];
  return reach > CORRECTION.to ? [[0, CORRECTION.from], [CORRECTION.to, reach]] : [[0, CORRECTION.from]];
}

function plannedAt(layer: string, date: string): SpaceRange[] {
  const reach = Math.round(reachAt(layer, monthsSince(FIRST_MONTH, date)));
  return reach > 0 ? [[0, reach]] : [];
}

const LAYERS = ROAD_PACK.layers.map((l) => l.key);
const LANES: SpaceLane[] = ["lhs", "rhs"];

/** Length of `ranges` inside [from, to). */
const within = (ranges: SpaceRange[], from: number, to: number) => ranges.reduce((s, [a, b]) => s + Math.max(0, Math.min(b, to) - Math.max(a, from)), 0);

/** Rates per cubic metre, so each layer's work weighs by its value as the roll-up does. */
const RATE: Record<string, number> = { subgrade: 450, gsb: 1650, wmm: 1900, dbm: 9500, bc: 11500 };
/** Paved width of one lane side: carriageway and shoulder. */
const SIDE_WIDTH_M = 7 + 1.5;
const thickness = (layer: string) => ROAD_PACK.layers.find((l) => l.key === layer)!.thicknessM!;
const quantity = (layer: string, metres: number) => metres * SIDE_WIDTH_M * thickness(layer);

/** Done share of a stretch, weighted by each layer's value: the same figure the roll-up gives. */
function shareOf(lanes: TimelineLane[], pick: "covered" | "planned", from: number, to: number) {
  let done = 0;
  let total = 0;
  for (const l of lanes) {
    const w = thickness(l.layer) * RATE[l.layer]!;
    done += w * within(l[pick], from, to);
    total += w * (to - from);
  }
  return total ? done / total : 0;
}

const CULVERT_PLANNED_DONE = 4;
const CULVERT_DONE = 5.2;

function roadFrame(date: string) {
  const lanes: TimelineLane[] = LAYERS.flatMap((layer) => LANES.map((lane) => ({ layer, lane, covered: coveredAt(layer, lane, date), planned: plannedAt(layer, date) })));
  const ranged = [{ id: PACKAGE_ID, from: 0, to: LENGTH_M }, ...STRETCHES, ...SEGMENTS].map((n) => ({
    id: n.id,
    percent: pct(shareOf(lanes, "covered", n.from, n.to)),
    plannedPercent: pct(shareOf(lanes, "planned", n.from, n.to)),
  }));
  const culvert = { id: CULVERT.id, percent: pct(clamp01(asOfMonths(date) / CULVERT_DONE)), plannedPercent: pct(clamp01(monthsSince(FIRST_MONTH, date) / CULVERT_PLANNED_DONE)) };
  return { date, nodes: [...ranged, culvert], lanes };
}

export const roadTimeline: SpaceTimeline = {
  today: FIXTURE_TODAY,
  hasPlan: true,
  frames: monthEnds(FIRST_MONTH, 12, FIXTURE_TODAY).map(roadFrame),
  ai: [
    // Over the DBM the drone passes estimate: Photon reads a little less laid than was reported.
    { id: STRETCHES[0]!.id, percent: 88, reportedPercent: 94, variance: -6 },
    { id: SEGMENTS[1]!.id, percent: 82, reportedPercent: 88, variance: -6 },
  ],
};

// ---------- Node summary of Stretch 1 ----------

const STRETCH_1 = STRETCHES[0]!;
const todayFrame = roadTimeline.frames.find((f) => f.date === FIXTURE_TODAY)!;
const stretchLength = STRETCH_1.to - STRETCH_1.from;
const q = (n: number) => n.toFixed(4);
const money = (n: number) => n.toFixed(2);

const allocations = LAYERS.map((layer, i) => {
  const allocated = quantity(layer, stretchLength * 2);
  const doneMetres = todayFrame.lanes.filter((l) => l.layer === layer).reduce((s, l) => s + within(l.covered, STRETCH_1.from, STRETCH_1.to), 0);
  const done = quantity(layer, doneMetres);
  return {
    id: fid(2101 + i),
    boqItemId: fid(2201 + i),
    itemCode: `3.${i + 1}`,
    itemName: { subgrade: "Subgrade with selected earth", gsb: "Granular sub-base", wmm: "Wet mix macadam", dbm: "Dense bituminous macadam", bc: "Bituminous concrete" }[layer]!,
    unit: "cum",
    locationId: STRETCH_1.id,
    locationName: `Stretch ${km(STRETCH_1.from)} to ${km(STRETCH_1.to)}`,
    layer,
    fromChainage: STRETCH_1.from,
    toChainage: STRETCH_1.to,
    side: "both" as const,
    allocatedQuantity: q(allocated),
    doneQuantity: q(done),
    leftQuantity: q(allocated - done),
    percent: pct(done / allocated),
    rate: money(RATE[layer]!),
    amount: money(allocated * RATE[layer]!),
    doneValue: done * RATE[layer]!,
  };
});
const stretchValue = allocations.reduce((s, a) => s + Number(a.amount), 0);
const stretchToday = todayFrame.nodes.find((n) => n.id === STRETCH_1.id)!;

export const roadNodeSummary: NodeSummary = {
  node: { id: STRETCH_1.id, nodeType: "stretch", code: STRETCH_1.code, name: `Stretch ${km(STRETCH_1.from)} to ${km(STRETCH_1.to)}`, path: [{ id: PACKAGE_ID, name: "Package 1", nodeType: "package" }] },
  progress: {
    percent: stretchToday.percent,
    plannedPercent: stretchToday.plannedPercent,
    ai: { value: allocations.find((a) => a.layer === "dbm")!.amount, percent: 88, reportedPercent: 94, variance: -6 },
    value: money(stretchValue),
    achievedValue: money(allocations.reduce((s, a) => s + a.doneValue, 0)),
    plannedValue: money(((stretchToday.plannedPercent ?? 0) / 100) * stretchValue),
  },
  allocations: allocations.map(({ doneValue: _, ...a }) => a),
  activities: LAYERS.map((layer, i) => {
    const start = new Date(Date.UTC(2026, 2, 1 + Math.round(LAYER_START[layer]! * 30.4)));
    const finish = new Date(start.getTime() + Math.round((stretchLength / METRES_PER_MONTH) * 30.4) * 86_400_000);
    const day = (d: Date) => d.toISOString().slice(0, 10);
    const a = allocations[i]!;
    const done = a.percent === 100;
    const started = Number(a.doneQuantity) > 0;
    return {
      id: fid(2301 + i),
      code: `${i + 1}.1`,
      name: `${a.itemName} ${km(STRETCH_1.from)} to ${km(STRETCH_1.to)}`,
      status: done ? ("done" as const) : started ? ("in_progress" as const) : ("not_started" as const),
      plannedStart: day(start),
      plannedFinish: day(finish),
      actualStart: started ? day(new Date(start.getTime() + 15 * 86_400_000)) : null,
      actualFinish: done ? day(new Date(finish.getTime() + 30 * 86_400_000)) : null,
      projectedFinish: day(new Date(finish.getTime() + 30 * 86_400_000)),
      slackDays: done ? null : layer === "bc" ? 0 : 12,
      delayDays: 30,
      critical: layer === "bc",
    };
  }),
  observations: {
    open: 1,
    latest: [
      {
        id: fid(2401),
        capturedAt: "2026-12-11T09:40:00+05:30",
        status: "open",
        workName: "3.4 Dense bituminous macadam",
        estimatedPercent: 100,
        confidence: 0.91,
        note: "Drone pass over 0+900 to 1+300 LHS",
      },
    ],
  },
  hindrances: [
    {
      id: fid(2501),
      title: "Clear the utility shifting on this stretch with the electricity board",
      since: "2026-10-01",
      dueDate: "2026-12-10",
      overdue: true,
      allocationId: fid(2104),
      itemCode: "3.4",
      itemName: "Dense bituminous macadam",
    },
  ],
  counts: { openTasks: 2, comments: 4 },
};
