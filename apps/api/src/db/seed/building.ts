import { BUILDING_PACK, stagesFor } from "@pmis/shared";
import { sql } from "drizzle-orm";
import { childPath, newId } from "../../common/tree";
import * as s from "../schema";
import { seedBoq } from "./boq";
import { addDays, iso, type SeedCtx, todayUtc, type Tx } from "./helpers";
import { type ActivitySeed, type AllocSeed, seedObservations, seedProgress, seedSchedule } from "./history";

const FLOORS = 12;
const TOWERS = 2;
/** About 170 m by 120 m in Whitefield, Bengaluru. */
const SITE_BOUNDARY = {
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

export async function seedBuilding(tx: Tx, ctx: SeedCtx) {
  const start = addDays(todayUtc(), -250);
  const projectId = newId();
  await tx.insert(s.projects).values({
    id: projectId,
    tenantId: ctx.tenantId,
    code: "WFR-01",
    name: "Whitefield Residences",
    customerPartyId: ctx.customerId,
    portfolioGroupId: ctx.groupId,
    vertical: "building",
    city: "Bangalore",
    // Site boundary in Whitefield, Bengaluru.
    geom: sql`ST_SetSRID(ST_GeomFromGeoJSON(${JSON.stringify(SITE_BOUNDARY)}), 4326)` as unknown as string,
    startDate: iso(start),
    endDate: iso(addDays(start, 560)),
  });
  await tx.insert(s.projectMembers).values([...ctx.members, ...(ctx.extraMembers ?? [])].map((m) => ({ projectId, membershipId: m, tenantId: ctx.tenantId })));

  // Locations: Site > Building 1 > Tower 1..2 > Floor 1..12
  const loc: (typeof s.locationNodes.$inferInsert)[] = [];
  const add = (parent: { id: string; path: string } | null, nodeType: string, code: string, name: string, sort: number) => {
    const id = newId();
    const path = childPath(parent?.path, id);
    loc.push({ id, tenantId: ctx.tenantId, projectId, parentId: parent?.id ?? null, nodeType, code, name, path, sort });
    return { id, path };
  };
  const site = add(null, "site", "S1", "Whitefield Site", 0);
  const bldg = add(site, "building", "B1", "Building 1", 0);
  const towers: { id: string; path: string; floors: { id: string; path: string }[] }[] = [];
  for (let t = 1; t <= TOWERS; t++) {
    const tower = add(bldg, "tower", `B1-T${t}`, `Tower ${t}`, t);
    const floors = [];
    for (let f = 1; f <= FLOORS; f++) floors.push(add(tower, "floor", `B1-T${t}-F${String(f).padStart(2, "0")}`, `Floor ${f}`, f));
    towers.push({ ...tower, floors });
  }
  await tx.insert(s.locationNodes).values(loc);

  // Contract and BOQ
  const contractId = newId();
  await tx.insert(s.contracts).values({
    id: contractId,
    tenantId: ctx.tenantId,
    projectId,
    partyId: ctx.customerId,
    direction: "upstream",
    contractType: "item_rate",
    code: "WFR-MAIN",
    name: "Main civil and finishing works",
    paymentTerms: {
      // The customer certifies about ten days after a claim (seeded bills in billing.ts).
      certificationDays: 10,
      creditDays: 30,
      retentionPercent: "5",
      retentionRelease: [
        { percent: "50", event: "completion" },
        { percent: "50", event: "defect_liability_end" },
      ],
      defectLiabilityMonths: 12,
      advanceAmount: "0",
      advanceRecoveryPercent: "0",
    },
  });
  const n = TOWERS * FLOORS;
  const per = { slab: 118, column: 34, steel: 17.5, block: 165, plaster: 1450, paint: 1450 };
  const items = await seedBoq(tx, ctx, projectId, contractId, [
    { code: "1", name: "Earthwork" },
    { code: "1.1", name: "Excavation for foundations" },
    { code: "1.1.1", name: "Excavation in ordinary soil", unit: "m3", quantity: 9200, rate: 285 },
    { code: "1.1.2", name: "Excavation in hard rock", unit: "m3", quantity: 2400, rate: 1150 },
    { code: "1.2", name: "Backfilling with excavated earth", unit: "m3", quantity: 3800, rate: 190 },
    { code: "2", name: "Concrete works", category: "structure" },
    { code: "2.1", name: "PCC M10 below foundations", unit: "m3", category: "structure", quantity: 520, rate: 5600 },
    { code: "2.2", name: "RCC M30 raft and footings", unit: "m3", category: "structure", quantity: 3100, rate: 7900 },
    { code: "2.3", name: "RCC M30 columns and shear walls", unit: "m3", category: "structure", quantity: per.column * n, rate: 8600 },
    { code: "2.4", name: "RCC M25 slabs and beams", unit: "m3", category: "structure", quantity: per.slab * n, rate: 7700 },
    { code: "3", name: "Reinforcement steel Fe500D", unit: "MT", category: "structure", quantity: per.steel * n, rate: 72000 },
    { code: "4", name: "Masonry", category: "masonry" },
    { code: "4.1", name: "200 mm AAC blockwork", unit: "m3", category: "masonry", quantity: per.block * n, rate: 6100 },
    { code: "5", name: "Finishes", category: "finishes" },
    { code: "5.1", name: "Internal plaster 12 mm", unit: "m2", category: "finishes", quantity: per.plaster * n, rate: 380 },
    { code: "5.2", name: "Internal emulsion painting", unit: "m2", category: "finishes", quantity: per.paint * n, rate: 165 },
    // Agreed late with the customer and not yet confirmed: the BOQ submission in the demo (ADR 0011).
    { code: "6", name: "External development", status: "draft" },
    { code: "6.1", name: "80 mm interlocking paver blocks", unit: "m2", category: "finishes", quantity: 4200, rate: 1150, status: "draft" },
    { code: "6.2", name: "RCC storm water drain", unit: "m", category: "structure", quantity: 640, rate: 4800, status: "draft" },
  ]);
  const rate = (code: string) => ({ "1.1.1": 285, "1.1.2": 1150, "1.2": 190, "2.1": 5600, "2.2": 7900, "2.3": 8600, "2.4": 7700, "3": 72000, "4.1": 6100, "5.1": 380, "5.2": 165 })[code]!;
  // Earthwork has no category: its progress is recorded as started and completed.
  const category = (code: string) => (code.startsWith("4") ? "masonry" : code.startsWith("5") ? "finishes" : code.startsWith("1") ? null : "structure");

  const allocRows: (typeof s.allocations.$inferInsert)[] = [];
  const alloc = (code: string, nodeId: string, quantity: number): AllocSeed => {
    const id = newId();
    allocRows.push({ id, tenantId: ctx.tenantId, projectId, boqItemId: items.get(code)!, locationNodeId: nodeId, quantity: String(quantity) });
    return { id, quantity, rate: rate(code), stages: stagesFor(BUILDING_PACK, category(code)) };
  };

  // Foundation items at site and tower level
  const siteAllocs = [alloc("1.1.1", site.id, 9200), alloc("1.1.2", site.id, 2400), alloc("1.2", site.id, 3800)];
  const foundation = towers.map((t) => [alloc("2.1", t.id, 260), alloc("2.2", t.id, 1550)]);

  // Schedule: site works, then per tower a 14-day floor cycle; masonry, plaster, paint follow.
  const acts: ActivitySeed[] = [
    { wbs: "1", name: "Site works and foundations" },
    { wbs: "1.1", name: "Excavation", parentWbs: "1", start: start, finish: addDays(start, 45), allocs: siteAllocs, delayDays: 4, owner: "Ravi Kumar" },
  ];
  towers.forEach((t, ti) => {
    acts.push({
      wbs: `1.${ti + 2}`,
      name: `Tower ${ti + 1} raft and footings`,
      parentWbs: "1",
      start: addDays(start, 35 + ti * 20),
      finish: addDays(start, 75 + ti * 20),
      allocs: foundation[ti],
      after: [{ wbs: "1.1", kind: "ss" }],
      delayDays: 6 + ti * 4,
      owner: "Ravi Kumar",
    });
  });
  towers.forEach((t, ti) => {
    const w = `${ti + 2}`;
    const towerStart = addDays(start, 80 + ti * 25);
    acts.push({ wbs: w, name: `Tower ${ti + 1}` });
    const phases = [
      { key: "structure", name: "Structure", codes: ["2.3", "2.4", "3"], offset: 0, dur: 14, cycle: 14 },
      { key: "masonry", name: "Blockwork", codes: ["4.1"], offset: 42, dur: 18, cycle: 14 },
      { key: "plaster", name: "Plaster", codes: ["5.1"], offset: 90, dur: 20, cycle: 14 },
      { key: "paint", name: "Painting", codes: ["5.2"], offset: 150, dur: 16, cycle: 14 },
    ];
    phases.forEach((ph, pi) => {
      const pw = `${w}.${pi + 1}`;
      acts.push({ wbs: pw, name: `Tower ${ti + 1} ${ph.name}`, parentWbs: w });
      t.floors.forEach((f, fi) => {
        const s0 = addDays(towerStart, ph.offset + fi * ph.cycle);
        const qtyFor = (code: string) => ({ "2.3": per.column, "2.4": per.slab, "3": per.steel, "4.1": per.block, "5.1": per.plaster, "5.2": per.paint })[code]!;
        acts.push({
          wbs: `${pw}.${fi + 1}`,
          name: `Tower ${ti + 1} Floor ${fi + 1} ${ph.name.toLowerCase()}`,
          parentWbs: pw,
          start: s0,
          finish: addDays(s0, ph.dur),
          allocs: ph.codes.map((c) => alloc(c, f.id, qtyFor(c))),
          // Each floor's structure follows the floor below; each finishing trade follows the previous one on its floor.
          after: [pi > 0 ? `${w}.${pi}.${fi + 1}` : fi > 0 ? `${pw}.${fi}` : `1.${ti + 2}`].map((wbs) => ({ wbs })),
          // Tower 2 slips more and blockwork runs slower, so the demo shows variance.
          delayDays: (ti === 0 ? 6 : 15) + fi * (ti === 0 ? 0.6 : 1.4) + (ph.key === "masonry" ? 5 : 0),
          paceFactor: ph.key === "masonry" ? 1.25 : 1,
          owner: ti === 0 ? "Ravi Kumar" : "Suresh Naik",
        });
      });
    });
  });

  // Milestones: zero-length activities with no linked work (domain model 19). Foundations were reached late, after
  // the second raft; topping out and handover are still ahead.
  acts.push({ wbs: "1.4", name: "Foundations complete", parentWbs: "1", start: addDays(start, 95), finish: addDays(start, 95), after: [{ wbs: "1.2" }, { wbs: "1.3" }], reached: addDays(start, 107), owner: "Ravi Kumar" });
  towers.forEach((_, ti) => {
    const toppedOut = addDays(start, 80 + ti * 25 + (FLOORS - 1) * 14 + 14);
    acts.push({ wbs: `${ti + 2}.5`, name: `Tower ${ti + 1} structure topped out`, parentWbs: `${ti + 2}`, start: toppedOut, finish: toppedOut, after: [{ wbs: `${ti + 2}.1.${FLOORS}` }], owner: ti === 0 ? "Ravi Kumar" : "Suresh Naik" });
  });
  const handover = addDays(start, 80 + (TOWERS - 1) * 25 + 150 + (FLOORS - 1) * 14 + 16 + 5);
  acts.push({ wbs: `${TOWERS + 2}`, name: "Handover to the customer", start: handover, finish: handover, after: towers.map((_, ti) => ({ wbs: `${ti + 2}.4.${FLOORS}` })) });

  await tx.insert(s.allocations).values(allocRows);
  const ids = await seedSchedule(tx, ctx, projectId, acts);
  // Cost loading curves (C6) wait for the next baseline: the contract baseline above was frozen linear, so freezing a
  // revised baseline in the demo shows excavation front-loaded and finishes back-loaded, while the contract stays.
  await tx.update(s.projects).set({ settings: { costCurvesByCategory: { finishes: "back_loaded" } } }).where(sql`${s.projects.id} = ${projectId}`);
  await tx.update(s.activities).set({ costCurve: "front_loaded" }).where(sql`${s.activities.id} = ${ids.get("1.1")!}`);
  await seedProgress(tx, ctx, projectId, acts, 42);
  await seedObservations(tx, ctx, projectId, "building", 11);
  return projectId;
}

/** Period history (seedPeriods), seeded after the measurement book so the closed period freezes measured quantities. */
export const BUILDING_REVIEWS = [
  { reason: "material", action: "Tie up a second supplier so material for this work is on site a week ahead" },
  { reason: "labour", action: "Add a second gang on this work from Monday" },
  { reason: "design", action: "Get the pending drawings for this work released by the architect" },
  { reason: "hindrance", action: "Get the tower crane back in service after the breakdown" },
];
