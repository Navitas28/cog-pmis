import { type INestApplication } from "@nestjs/common";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, loginAs, siteToday } from "./helpers";

type Agent = Awaited<ReturnType<typeof loginAs>>;

/** Two packages of one contract, each with its own chainage from 0+000 (domain model 8.2). */
describe("range progress where two packages use the same chainage", () => {
  let app: INestApplication;
  let pm: Agent;
  let projectId: string;
  let itemId: string;
  const places: Record<string, string> = {};
  const url = (p: string) => `/api/v1/projects/${projectId}${p}`;
  const send = (body: object) => pm.post(url("/progress-entries")).send({ mode: "range", workDate: siteToday(), boqItemId: itemId, layer: "wmm", side: "both", fromChainage: 0, toChainage: 500, ...body });
  const done = async () => {
    const rows = (await pm.get(url("/allocations")).expect(200)).body as { locationCode: string; doneQuantity: string }[];
    return Object.fromEntries(rows.map((a) => [a.locationCode, Number(a.doneQuantity)]));
  };

  beforeAll(async () => {
    app = await createTestApp();
    pm = await loginAs(app, "pm@navkar.demo");
    projectId = (await pm.post("/api/v1/projects").send({ code: "T-SCHN", name: "Two bypasses", vertical: "road" }).expect(201)).body.id;
    const place = async (code: string, nodeType: string, fromChainage: number, toChainage: number, parentId?: string) => {
      places[code] = (await pm.post(url("/locations")).send({ code, name: code, nodeType, fromChainage, toChainage, parentId }).expect(201)).body.id;
    };
    await place("NORTH", "package", 0, 1000);
    await place("SOUTH", "package", 0, 2000);
    await place("N1", "stretch", 0, 500, places.NORTH);
    await place("N2", "stretch", 500, 1000, places.NORTH);
    await place("S1", "stretch", 0, 500, places.SOUTH);
    itemId = (await pm.post(url("/boq/items")).send({ code: "1", name: "WMM", unit: "cum", quantity: 300, rate: 100 }).expect(201)).body.id;
    for (const code of ["N1", "N2", "S1"]) await pm.post(url("/allocations")).send({ boqItemId: itemId, locationNodeId: places[code], quantity: 100, layer: "wmm" }).expect(201);
  });

  afterAll(async () => {
    await app.close();
  });

  it("refuses a range that does not say which package, and records nothing", async () => {
    const res = await send({}).expect(409);
    expect(res.body.message).toContain("NORTH, SOUTH");
    expect(await done()).toEqual({ N1: 0, N2: 0, S1: 0 });
  });

  it("adds and removes only at the location given, over the stretches below it", async () => {
    expect((await send({ locationNodeId: places.NORTH, toChainage: 1000 }).expect(201)).body.entries).toHaveLength(2);
    expect(await done()).toEqual({ N1: 100, N2: 100, S1: 0 });
    await send({ locationNodeId: places.S1 }).expect(201);
    await send({ action: "remove", note: "Failed density test" }).expect(409);
    await send({ locationNodeId: places.NORTH, action: "remove", note: "Failed density test" }).expect(201);
    expect(await done()).toEqual({ N1: 0, N2: 100, S1: 100 });
  });

  it("needs no location where the chainage means one place", async () => {
    await send({ fromChainage: 500, toChainage: 1000, action: "remove", note: "Relaid" }).expect(201);
    expect(await done()).toEqual({ N1: 0, N2: 0, S1: 100 });
  });

  it("refuses a location that is not in the project", async () => {
    const other = (await pm.post("/api/v1/projects").send({ code: "T-SCHO", name: "Other road", vertical: "road", lengthM: 1000 }).expect(201)).body.id;
    const elsewhere = ((await pm.get(`/api/v1/projects/${other}/locations`).expect(200)).body as { id: string }[])[0]!.id;
    await send({ locationNodeId: elsewhere }).expect(404);
  });
});

/** Which place a range means, by the side asked for and by the chainage of the stretches in packages without their own. */
describe("range progress without a location", () => {
  let app: INestApplication;
  let pm: Agent;
  let n = 0;

  beforeAll(async () => {
    app = await createTestApp();
    pm = await loginAs(app, "pm@navkar.demo");
  });

  afterAll(async () => {
    await app.close();
  });

  type Range = { from: number; to: number; side?: "lhs" | "rhs" };
  /** A project with these packages and their stretches (named by package and order); the item is on the stretches given. */
  const road = async (packages: Record<string, { range?: Range; stretches: Range[] }>, workAt: string[]) => {
    const code = `T-SCHW${++n}`;
    const projectId = (await pm.post("/api/v1/projects").send({ code, name: code, vertical: "road" }).expect(201)).body.id as string;
    const url = (p: string) => `/api/v1/projects/${projectId}${p}`;
    const place = async (name: string, nodeType: string, r?: Range, parentId?: string) =>
      (await pm.post(url("/locations")).send({ code: name, name, nodeType, fromChainage: r?.from, toChainage: r?.to, side: r?.side, parentId }).expect(201)).body.id as string;
    const ids = new Map<string, string>();
    for (const [name, p] of Object.entries(packages)) {
      ids.set(name, await place(name, "package", p.range));
      for (const [i, r] of p.stretches.entries()) ids.set(`${name}${i + 1}`, await place(`${name}${i + 1}`, "stretch", r, ids.get(name)));
    }
    const boqItemId = (await pm.post(url("/boq/items")).send({ code: "1", name: "WMM", unit: "cum", quantity: 1000, rate: 100 }).expect(201)).body.id as string;
    for (const name of workAt) await pm.post(url("/allocations")).send({ boqItemId, locationNodeId: ids.get(name), quantity: 100, layer: "wmm" }).expect(201);
    const send = (body: object) => pm.post(url("/progress-entries")).send({ mode: "range", workDate: siteToday(), boqItemId, layer: "wmm", side: "both", fromChainage: 0, toChainage: 1000, ...body });
    const done = async () => {
      const rows = (await pm.get(url("/allocations")).expect(200)).body as { locationCode: string; doneQuantity: string }[];
      return Object.fromEntries(rows.map((a) => [a.locationCode, Number(a.doneQuantity)]));
    };
    return { ids, send, done };
  };
  const whole = { from: 0, to: 1000 };
  const halves = [{ from: 0, to: 500 }, { from: 500, to: 1000 }];

  it("accepts one side when only one package has work on that side", async () => {
    const { send, done } = await road({ N: { range: whole, stretches: [{ ...whole, side: "lhs" }] }, S: { range: whole, stretches: [{ ...whole, side: "rhs" }] } }, ["N1", "S1"]);
    expect((await send({}).expect(409)).body.message).toContain("N, S");
    await send({ side: "lhs" }).expect(201);
    expect(await done()).toEqual({ N1: 100, S1: 0 });
  });

  it("refuses packages without a chainage whose stretches share it, even where the item is on different stretches", async () => {
    const { ids, send, done } = await road({ N: { stretches: halves }, S: { stretches: halves } }, ["N1", "S2"]);
    expect((await send({}).expect(409)).body.message).toContain("N, S");
    expect(await done()).toEqual({ N1: 0, S2: 0 });
    await send({ locationNodeId: ids.get("N") }).expect(201);
    expect(await done()).toEqual({ N1: 100, S2: 0 });
  });

  it("refuses them too when only one of the packages has no chainage", async () => {
    const { send, done } = await road({ N: { stretches: halves }, S: { range: whole, stretches: halves } }, ["N1", "S2"]);
    expect((await send({}).expect(409)).body.message).toContain("N, S");
    expect(await done()).toEqual({ N1: 0, S2: 0 });
  });

  it("accepts packages without a chainage whose stretches follow each other", async () => {
    const { send, done } = await road({ N: { stretches: [halves[0]!] }, S: { stretches: [halves[1]!] } }, ["N1", "S1"]);
    await send({}).expect(201);
    expect(await done()).toEqual({ N1: 100, S1: 100 });
  });
});

/** A stretch reported in parts adds up to the allocated quantity, so all of it can be measured (domain model 13). */
describe("range progress reported in parts", () => {
  let app: INestApplication;
  let pm: Agent;

  beforeAll(async () => {
    app = await createTestApp();
    pm = await loginAs(app, "pm@navkar.demo");
  });

  afterAll(async () => {
    await app.close();
  });

  it("leaves no rounding behind when the whole stretch is covered", async () => {
    const projectId = (await pm.post("/api/v1/projects").send({ code: "T-SCHR", name: "Thirds", vertical: "road" }).expect(201)).body.id as string;
    const url = (p: string) => `/api/v1/projects/${projectId}${p}`;
    const parentId = (await pm.post(url("/locations")).send({ code: "P1", name: "P1", nodeType: "package", fromChainage: 0, toChainage: 300 }).expect(201)).body.id;
    const locationNodeId = (await pm.post(url("/locations")).send({ code: "S1", name: "S1", nodeType: "stretch", fromChainage: 0, toChainage: 300, parentId }).expect(201)).body.id;
    const boqItemId = (await pm.post(url("/boq/items")).send({ code: "1", name: "WMM", unit: "cum", quantity: 100, rate: 100 }).expect(201)).body.id;
    await pm.post(url("/allocations")).send({ boqItemId, locationNodeId, quantity: 100, layer: "wmm" }).expect(201);
    for (const from of [0, 100, 200]) {
      await pm.post(url("/progress-entries")).send({ mode: "range", workDate: siteToday(), boqItemId, layer: "wmm", side: "both", fromChainage: from, toChainage: from + 100 }).expect(201);
    }
    const [allocation] = (await pm.get(url("/allocations")).expect(200)).body as { doneQuantity: string }[];
    expect(Number(allocation!.doneQuantity)).toBe(100);
  });
});
