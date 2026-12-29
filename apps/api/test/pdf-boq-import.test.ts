import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { type INestApplication } from "@nestjs/common";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, drainJobs, loginAs } from "./helpers";

/** A BOQ from a PDF (ADR 0044) through the import engine, against a stub PDF converter. */
describe("BOQ import from a PDF", () => {
  let app: INestApplication;
  let pm: Awaited<ReturnType<typeof loginAs>>;
  let projectId: string;
  let server: Server;
  let reply: { status: number; body: unknown };
  const previous = process.env.PDF_CONVERTER_URL;
  const unique = Date.now().toString(36).toUpperCase();
  let files = 0;
  const pdf = () => Buffer.from(`%PDF-1.7 ${++files}`);
  const url = (p: string) => `/api/v1/projects/${projectId}${p}`;
  const upload = async () => {
    const up = await pm.post(url("/imports/boq_item")).attach("file", pdf(), "boq.pdf").expect(201);
    expect(up.body.batch).toMatchObject({ status: "uploaded", reading: true });
    await drainJobs(app);
    return (await pm.get(`/api/v1/imports/batches/${up.body.batch.id}`).expect(200)).body;
  };

  beforeAll(async () => {
    server = createServer((req, res) => {
      req.resume();
      req.on("end", () => {
        res.writeHead(reply.status, { "content-type": "application/json" });
        res.end(JSON.stringify(reply.body));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    process.env.PDF_CONVERTER_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    app = await createTestApp();
    pm = await loginAs(app, "pm@navkar.demo");
    projectId = (await pm.post("/api/v1/projects").send({ code: `PDF-${unique}`, name: "PDF BOQ", vertical: "building", startDate: "2027-01-01", endDate: "2027-12-31" }).expect(201)).body.id;
  });

  afterAll(async () => {
    await app?.close();
    server.close();
    if (previous === undefined) delete process.env.PDF_CONVERTER_URL;
    else process.env.PDF_CONVERTER_URL = previous;
  });

  it("matches the columns, checks and saves the rows the converter read", async () => {
    const rows = [
      ["Item No.", "Description", "Unit", "Quantity", "Rate", "Amount"],
      ["1", "Earthwork", null, null, null, null],
      ["1.10", "Excavation in all soils", "Cum", "100", "250.50", "25,050.00"],
      [null, "including disposal", null, null, null, null],
    ];
    reply = { status: 200, body: { tables: [{ name: "BOQ", rows, warnings: ["Row 3: doubtful number. Compare it with the scan."] }] } };
    const batch = await upload();
    expect(batch).toMatchObject({ status: "uploaded", reading: false, error: null });
    const a = (await pm.get(`/api/v1/imports/batches/${batch.id}/analysis`).expect(200)).body;
    expect(a).toMatchObject({ reader: "pdf", sheet: "BOQ", headerRow: 0 });
    const dry = (await pm.post(`/api/v1/imports/batches/${batch.id}/dry-run`).send({ sheet: a.sheet, headerRow: a.headerRow, mapping: a.mapping }).expect(200)).body;
    expect(dry.counts).toMatchObject({ create: 2, error: 0 });
    expect(dry.warnings).toContain("Row 3: doubtful number. Compare it with the scan.");
    await pm.post(`/api/v1/imports/batches/${batch.id}/commit`).expect(200);
    const boq = (await pm.get(url("/boq")).expect(200)).body as { code: string; quantity: string | null }[];
    expect(boq.map((i) => i.code).sort()).toEqual(["1", "1.10"]);
  });

  it("fails with the converter's reason when it refuses the file", async () => {
    reply = { status: 422, body: { error: "no_table", message: "No BoQ table with border lines was found." } };
    expect(await upload()).toMatchObject({ status: "failed", sheet: null, error: "No BoQ table with border lines was found." });
  });
});
