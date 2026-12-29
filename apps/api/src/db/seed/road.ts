import { formatChainage, ROAD_PACK, stagesFor } from "@pmis/shared";
import { sql } from "drizzle-orm";
import { childPath, newId } from "../../common/tree";
import * as s from "../schema";
import sh17 from "./sh17-alignment.json";
import { seedBoq } from "./boq";
import { addDays, iso, q, type SeedCtx, todayUtc, type Tx } from "./helpers";
import { type ActivitySeed, type AllocSeed, seedObservations, seedProgress, seedRangeObservations, seedSchedule } from "./history";

const LENGTH_M = 24_000;
const STRETCH_M = 4_000;

/**
 * Sample alignment: the first 24 km of the road from Mysuru towards Srirangapatna, following the real carriageway.
 * Geometry derived from OpenStreetMap data (ODbL, © OpenStreetMap contributors), routed with OSRM.
 */
function alignmentGeoJson() {
  return sh17;
}

export async function seedRoad(tx: Tx, ctx: SeedCtx) {
  const start = addDays(todayUtc(), -260);
  const projectId = newId();
  await tx.insert(s.projects).values({
    id: projectId,
    tenantId: ctx.tenantId,
    code: "SH17-W",
    name: "SH-17 Widening, km 0 to 24",
    customerPartyId: ctx.customerId,
    portfolioGroupId: ctx.groupId,
    vertical: "road",
    city: "Mysuru",
    startDate: iso(start),
    endDate: iso(addDays(start, 640)),
  });
  await tx.insert(s.projectMembers).values([...ctx.members, ...(ctx.extraMembers ?? [])].map((m) => ({ projectId, membershipId: m, tenantId: ctx.tenantId })));

  const alignmentId = newId();
  await tx.insert(s.alignments).values({
    id: alignmentId,
    tenantId: ctx.tenantId,
    projectId,
    name: "SH-17 centreline",
    startChainage: "0",
    endChainage: String(LENGTH_M),
    geom: sql`ST_SetSRID(ST_GeomFromGeoJSON(${JSON.stringify(alignmentGeoJson())}), 4326)` as unknown as string,
  });
  // The 3D space out of the box (plan 3d-space-phase-a, seed): a four-lane divided road, 7 m of carriageway per side, a
  // 1.5 m median and 1.5 m paved shoulders, with the pack's pavement layers bottom up at their usual thicknesses.
  await tx.insert(s.crossSections).values({
    tenantId: ctx.tenantId,
    projectId,
    alignmentId,
    carriagewayWidthM: "7",
    medianWidthM: "1.5",
    shoulderWidthM: "1.5",
    layers: ROAD_PACK.layers.map((l) => ({ layer: l.key, thicknessM: l.thicknessM! })),
  });

  // Locations: Package 1 (km 0-12) and Package 2 (km 12-24), 3 stretches of 4 km each, culverts as point structures.
  const loc: (typeof s.locationNodes.$inferInsert)[] = [];
  const add = (parent: { id: string; path: string } | null, nodeType: string, code: string, name: string, sort: number, from?: number, to?: number) => {
    const id = newId();
    const path = childPath(parent?.path, id);
    loc.push({
      id,
      tenantId: ctx.tenantId,
      projectId,
      parentId: parent?.id ?? null,
      nodeType,
      code,
      name,
      path,
      sort,
      alignmentId: from !== undefined ? alignmentId : null,
      fromChainage: from !== undefined ? String(from) : null,
      toChainage: to !== undefined ? String(to) : null,
      side: from !== undefined ? "both" : null,
    });
    return { id, path };
  };
  const stretches: { id: string; from: number; to: number }[] = [];
  const culverts: { id: string; at: number }[] = [];
  for (let p = 0; p < 2; p++) {
    const pFrom = p * 12_000;
    const pkg = add(null, "package", `P${p + 1}`, `Package ${p + 1}`, p, pFrom, pFrom + 12_000);
    for (let k = 0; k < 3; k++) {
      const from = pFrom + k * STRETCH_M;
      const st = add(pkg, "stretch", `P${p + 1}-ST${k + 1}`, `Stretch ${formatChainage(from)} to ${formatChainage(from + STRETCH_M)}`, k, from, from + STRETCH_M);
      stretches.push({ id: st.id, from, to: from + STRETCH_M });
      const at = from + 1_850 + k * 150;
      const c = add(pkg, "structure", `P${p + 1}-CV${k + 1}`, `Box culvert at ${formatChainage(at)}`, 10 + k, at, at);
      culverts.push({ id: c.id, at });
    }
  }
  await tx.insert(s.locationNodes).values(loc);

  const contractId = newId();
  await tx.insert(s.contracts).values({
    id: contractId,
    tenantId: ctx.tenantId,
    projectId,
    partyId: ctx.customerId,
    direction: "upstream",
    contractType: "item_rate",
    code: "SH17-EPC",
    name: "Widening to 4 lanes with paved shoulders",
    // Mobilisation advance of 5 crore, recovered at 10% of each bill (seeded receipt in billing.ts).
    paymentTerms: {
      // The customer certifies about ten days after a claim (seeded bills in billing.ts).
      certificationDays: 10,
      creditDays: 45,
      retentionPercent: "5",
      retentionRelease: [
        { percent: "50", event: "completion" },
        { percent: "50", event: "defect_liability_end" },
      ],
      defectLiabilityMonths: 24,
      advanceAmount: "50000000",
      advanceRecoveryPercent: "10",
    },
  });

  const perStretch = { subgrade: 32_000, gsb: 12_400, wmm: 15_000, dbm: 6_960, bc: 5_376 };
  const rates = { subgrade: 420, gsb: 1_650, wmm: 1_950, dbm: 7_800, bc: 8_900, culvert: 1_850_000 };
  const items = await seedBoq(tx, ctx, projectId, contractId, [
    { code: "1", name: "Earthwork" },
    { code: "1.1", name: "Subgrade with approved borrow material, 97% MDD", unit: "m3", quantity: perStretch.subgrade * 6, rate: rates.subgrade },
    { code: "2", name: "Granular courses" },
    { code: "2.1", name: "Granular sub-base (GSB), grading III", unit: "m3", quantity: perStretch.gsb * 6, rate: rates.gsb },
    { code: "2.2", name: "Wet mix macadam (WMM)", unit: "m3", quantity: perStretch.wmm * 6, rate: rates.wmm },
    { code: "3", name: "Bituminous courses" },
    { code: "3.1", name: "Dense bituminous macadam (DBM), 50 mm", unit: "MT", quantity: perStretch.dbm * 6, rate: rates.dbm },
    { code: "3.2", name: "Bituminous concrete (BC), 40 mm", unit: "MT", quantity: perStretch.bc * 6, rate: rates.bc },
    { code: "4", name: "Cross drainage" },
    { code: "4.1", name: "RCC box culvert 2 m x 2 m, complete", unit: "No", quantity: 6, rate: rates.culvert },
  ]);

  const layerItem: Record<string, string> = { subgrade: "1.1", gsb: "2.1", wmm: "2.2", dbm: "3.1", bc: "3.2" };
  const allocRows: (typeof s.allocations.$inferInsert)[] = [];
  const acts: ActivitySeed[] = [];
  const layerPlan = [
    { layer: "subgrade", offset: 0, dur: 75 },
    { layer: "gsb", offset: 40, dur: 60 },
    { layer: "wmm", offset: 75, dur: 60 },
    { layer: "dbm", offset: 120, dur: 50 },
    { layer: "bc", offset: 160, dur: 45 },
  ] as const;

  stretches.forEach((st, k) => {
    const w = `${k + 1}`;
    const stStart = addDays(start, 20 + k * 38);
    acts.push({ wbs: w, name: `Stretch ${formatChainage(st.from)} to ${formatChainage(st.to)}` });
    layerPlan.forEach((lp, li) => {
      const id = newId();
      const quantity = perStretch[lp.layer];
      allocRows.push({
        id,
        tenantId: ctx.tenantId,
        projectId,
        boqItemId: items.get(layerItem[lp.layer]!)!,
        locationNodeId: st.id,
        quantity: String(quantity),
        fromChainage: String(st.from),
        toChainage: String(st.to),
        side: "both",
        layer: lp.layer,
      });
      const allocSeed: AllocSeed = { id, quantity, rate: rates[lp.layer], fromChainage: st.from, toChainage: st.to, side: "both" };
      const s0 = addDays(stStart, lp.offset);
      acts.push({
        wbs: `${w}.${li + 1}`,
        name: `${lp.layer.toUpperCase()} ${formatChainage(st.from)} to ${formatChainage(st.to)}`,
        parentWbs: w,
        start: s0,
        finish: addDays(s0, lp.dur),
        allocs: [allocSeed],
        // Each layer starts once the layer below is under way on the stretch.
        after: li > 0 ? [{ wbs: `${w}.${li}`, kind: "ss", lag: 10 }] : undefined,
        // Stretch 3 is held up by utility shifting, so the demo shows a clear gap on the map.
        delayDays: k === 2 ? 48 : 5 + k * 2 + li,
        paceFactor: k === 2 ? 1.2 : 1,
        owner: k < 3 ? "Ravi Kumar" : "Mahesh Gowda",
      });
    });
  });

  acts.push({ wbs: "7", name: "Cross drainage structures" });
  culverts.forEach((c, i) => {
    const id = newId();
    allocRows.push({
      id,
      tenantId: ctx.tenantId,
      projectId,
      boqItemId: items.get("4.1")!,
      locationNodeId: c.id,
      quantity: "1",
      fromChainage: String(c.at),
      toChainage: String(c.at),
    });
    const s0 = addDays(start, 10 + i * 35);
    acts.push({
      wbs: `7.${i + 1}`,
      name: `Box culvert at ${formatChainage(c.at)}`,
      parentWbs: "7",
      start: s0,
      finish: addDays(s0, 70),
      allocs: [{ id, quantity: 1, rate: rates.culvert, stages: stagesFor(ROAD_PACK, null) }],
      delayDays: 8 + i * 3,
      owner: "Mahesh Gowda",
    });
  });

  // Milestones: zero-length activities with no linked work (domain model 19). Utility shifting on stretch 3 was cleared
  // weeks late; the subgrade and opening to traffic are still ahead.
  const last = stretches.length - 1;
  const held = stretches[2]!;
  acts.push({ wbs: "8", name: "Milestones" });
  const cleared = addDays(start, 20 + 2 * 38);
  acts.push({ wbs: "8.1", name: `Utility shifting cleared, ${formatChainage(held.from)} to ${formatChainage(held.to)}`, parentWbs: "8", start: cleared, finish: cleared, reached: addDays(cleared, 46), owner: "Ravi Kumar" });
  const subgradeDone = addDays(start, 20 + last * 38 + 75);
  acts.push({ wbs: "8.2", name: "Subgrade complete on every stretch", parentWbs: "8", start: subgradeDone, finish: subgradeDone, after: stretches.map((_, k) => ({ wbs: `${k + 1}.1` })), owner: "Mahesh Gowda" });
  const open = addDays(start, 20 + last * 38 + 160 + 45 + 5);
  acts.push({ wbs: "8.3", name: "Open to traffic", parentWbs: "8", start: open, finish: open, after: stretches.map((_, k) => ({ wbs: `${k + 1}.5` })), owner: "Mahesh Gowda" });

  await tx.insert(s.allocations).values(allocRows);
  await seedSchedule(tx, ctx, projectId, acts);
  // Costs run above the budget here (budget rates are 85% of contract rates), so the director sees a cost overrun.
  await seedProgress(tx, ctx, projectId, acts, 7, 1.02);
  await seedObservations(tx, ctx, projectId, "road", 13);
  await seedRangeObservations(tx, ctx, projectId);
  return projectId;
}

/**
 * Length of the reworked stretch in the range correction, and how far behind the layer's front it lies. Together they
 * must fit what a layer had laid by late last month: at the end of a month (seeded on the 29th to 31st) that is only
 * its first week's work, about 300 m.
 */
const REWORK_M = 200;
const REWORK_BEHIND_FRONT_M = 50;

/**
 * One range correction (domain model 8.2), so the time slider shows coverage taken back: late last month a compaction
 * test failed over 200 m of a layer that was being laid, the stretch was taken out of the covered work, and it was
 * relaid today. Current progress is unchanged (the removal and the relay are the same quantity); only last month's
 * coverage shows the gap. The stretch ends 50 m behind the layer's front as it stood then, on the lowest layer (then
 * the first in chainage order) that is still being laid and has nothing laid on it yet. Seeded after the measurement
 * book and the period history, which stay as the reported work left them: last month was measured before the rework.
 */
export async function seedRangeCorrection(tx: Tx, ctx: SeedCtx, projectId: string) {
  const today = todayUtc();
  const removedOn = addDays(new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1)), -5);
  const order = ROAD_PACK.layers.map((l) => l.key);
  const rows = (
    await tx.execute(sql`
      select a.id, a.layer, a.boq_item_id, a.quantity::float8 as quantity, a.from_chainage::float8 as "from", a.to_chainage::float8 as "to",
             coalesce(sum(pe.quantity), 0)::float8 as done,
             max(pe.to_chainage) filter (where pe.work_date <= ${iso(removedOn)})::float8 as "reachThen",
             max(pe.to_chainage)::float8 as "reachNow"
      from allocations a
      left join progress_entries pe on pe.allocation_id = a.id and pe.tenant_id = a.tenant_id
      where a.project_id = ${projectId} and a.tenant_id = ${ctx.tenantId} and a.layer is not null and a.side = 'both'
      group by a.id
    `)
  ).rows as { id: string; layer: string; quantity: number; from: number; to: number; done: number; reachThen: number | null; reachNow: number | null }[];
  type Laid = (typeof rows)[number];
  const layerAbove = (alloc: Laid) => rows.find((x) => x.from === alloc.from && order.indexOf(x.layer) === order.indexOf(alloc.layer) + 1);
  const rework = rows
    .filter((alloc) => alloc.done > 0 && alloc.done < alloc.quantity && alloc.reachThen !== null)
    .map((alloc) => {
      const to = Math.floor((alloc.reachThen! - REWORK_BEHIND_FRONT_M) / 10) * 10;
      return { alloc, from: to - REWORK_M, to };
    })
    .filter(({ alloc, from }) => from >= alloc.from && (layerAbove(alloc)?.reachNow ?? alloc.from) <= from)
    .sort((x, y) => order.indexOf(x.alloc.layer) - order.indexOf(y.alloc.layer) || x.alloc.from - y.alloc.from)[0];
  if (!rework) {
    console.warn("Seed: no road layer was far enough along for the range correction; the timeline shows none.");
    return;
  }
  const quantity = q((REWORK_M / (rework.alloc.to - rework.alloc.from)) * rework.alloc.quantity);
  const entry = { tenantId: ctx.tenantId, projectId, allocationId: rework.alloc.id, fromChainage: String(rework.from), toChainage: String(rework.to), side: "both", source: "manual", createdBy: ctx.actorId };
  // Two inserts, so the relay is recorded after the removal (coverage applies range entries in seq order, ADR 0018).
  await tx.insert(s.progressEntries).values({ ...entry, quantity: `-${quantity}`, removesRange: true, workDate: iso(removedOn), note: "Compaction test failed over this stretch: taken out for rework" });
  await tx.insert(s.progressEntries).values({ ...entry, quantity, workDate: iso(today), note: "Relaid after the failed compaction test" });
}

/** Period history (seedPeriods), seeded after the measurement book so the closed period freezes measured quantities. */
export const ROAD_REVIEWS = [
  { reason: "hindrance", action: "Clear the utility shifting on this stretch with the electricity board" },
  { reason: "material", action: "Secure aggregate supply for this layer from the second quarry" },
  { reason: "customer_hold", action: "Get the customer's approval for the revised alignment on this stretch" },
];
