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
