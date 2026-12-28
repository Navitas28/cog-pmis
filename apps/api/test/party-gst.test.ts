import ExcelJS from "exceljs";
import { Client } from "pg";
import { type INestApplication } from "@nestjs/common";
import { gstinCheckChar } from "@pmis/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { GstDetails } from "../src/gst/gst-details";
import { GstLookupError } from "../src/gst/gst-lookup.client";
import { createTestApp, loginAs } from "./helpers";

// These tests are about the import, and count what it asks the provider. No background worker runs, or its fetch of a party an
// earlier test left pending would be counted too (party-gst-fetch.test.ts covers the job).
process.env.JOBS_WORKERS = "false";

type Agent = Awaited<ReturnType<typeof loginAs>>;

async function xlsx(rows: (string | null)[][]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Sheet1");
  for (const r of rows) ws.addRow(r);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/** A GSTIN with a correct check character, for a state code and a serial (letters of the PAN part are fixed). */
const gstin = (state: string, serial: number) => {
  const first14 = `${state}AAPFU${String(serial).padStart(4, "0")}F1Z`;
  return first14 + gstinCheckChar(first14);
};

const unique = `G${Date.now().toString(36).toUpperCase()}`;
const serial = Number(Date.now().toString().slice(-4));
const ACME = gstin("27", serial);
const BETA = gstin("29", serial);
const CANCELLED = gstin("24", serial);
const MISSING = gstin("33", serial);
const FIXED = gstin("30", serial);
const G1 = gstin("32", serial);
const G2 = gstin("34", serial);
const G3 = gstin("35", serial);
const G4 = gstin("31", serial);
const LAPSED = gstin("36", serial);
const G5 = gstin("37", serial);
const G6 = gstin("38", serial);
const G7 = gstin("19", serial);
const G8 = gstin("20", serial);

const DETAILS: Record<string, GstDetails> = {
  [ACME]: { legalName: "ACME CEMENT PRIVATE LIMITED", tradeName: "Acme Cement", address: "12 MG Road, Pune", state: "Maharashtra", status: "Active" },
  [BETA]: { legalName: "BETA STEEL LLP", tradeName: null, address: "Ring Road, Bengaluru", state: "Karnataka", status: "Active" },
  [FIXED]: { legalName: "DELTA PROJECTS", tradeName: null, address: null, state: "Goa", status: "Active" },
  [G1]: { legalName: "ONE LTD", tradeName: null, address: "1 First Road", state: "Kerala", status: "Active" },
  [G2]: { legalName: "TWO LTD", tradeName: null, address: "2 Second Road", state: "Puducherry", status: "Active" },
  [G3]: { legalName: "THREE LTD", tradeName: null, address: null, state: "Andhra Pradesh", status: "Active" },
  [G4]: { legalName: "FOUR LTD", tradeName: null, address: null, state: "Lakshadweep", status: "Active" },
  [G5]: { legalName: "FIVE LTD", tradeName: null, address: "5 Fifth Road", state: "Andhra Pradesh", status: "Active" },
  [G6]: { legalName: "SIX LTD", tradeName: null, address: "6 Sixth Road", state: "Ladakh", status: "Active" },
  [G7]: { legalName: "SEVEN LTD", tradeName: null, address: null, state: "West Bengal", status: "Active" },
  [G8]: { legalName: "EIGHT LTD", tradeName: null, address: null, state: "Jharkhand", status: "Cancelled" },
  [LAPSED]: { legalName: "LAPSED TRADERS", tradeName: null, address: null, state: "Tamil Nadu", status: "Cancelled" },
  [CANCELLED]: { legalName: "GAMMA TRADERS", tradeName: null, address: null, state: "Gujarat", status: "Cancelled" },
};
/** GSTINs the fake provider knows for the big-file test. */
const bulk = new Set<string>();
const calls: string[] = [];
/** While true the provider does not answer in time. */
let down = false;
const gstLookup = {
  configured: true,
  async lookup(g: string) {
    calls.push(g);
    if (down) throw new GstLookupError("The GST lookup did not answer in time.");
    const d = DETAILS[g] ?? (bulk.has(g) ? { legalName: `BULK ${g}`, tradeName: null, address: null, state: "Bihar", status: "Active" } : undefined);
    if (!d) throw new GstLookupError("No registration was found for this GSTIN.", "about_gstin");
    return d;
  },
};

async function dryRun(agent: Agent, file: Buffer) {
  const up = await agent.post("/api/v1/imports/party").attach("file", file, "vendors.xlsx").expect(201);
  const res = await agent.post(`/api/v1/imports/batches/${up.body.batch.id}/dry-run`).send({ sheet: up.body.sheet, headerRow: up.body.headerRow, mapping: up.body.mapping }).expect(200);
  return { id: up.body.batch.id as string, batch: res.body };
}

/** Vendor import with a GSTIN column: details filled from the lookup, optional GSTIN, one party per GSTIN (ADR 0035). */
describe("party import with a GST lookup", () => {
  let app: INestApplication;
  let db: Client;
  let admin: Agent;

  beforeAll(async () => {
    app = await createTestApp({ gstLookup });
    db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    admin = await loginAs(app, "admin@navkar.demo");
  });

  afterAll(async () => {
    await db.query(`delete from parties where name like $1`, [`${unique}%`]);
    await db.end();
    await app.close();
  });

  it("fills the details of rows with a GSTIN, leaves the others as they are and keeps what the sheet gives", async () => {
    const file = await xlsx([
      ["Company name", "Roles", "GSTIN", "State"],
      [`${unique} Acme`, "Vendor", ` ${ACME.toLowerCase()} `, null],
      [`${unique} Beta`, "Vendor", BETA, "Karnataka (sheet)"],
      [`${unique} No number`, "Vendor", null, null],
      [`${unique} PAN only`, "Vendor", "AAPFU0939F", null],
    ]);
    const { id, batch } = await dryRun(admin, file);
    expect(batch.counts).toEqual({ create: 4, update: 0, skip: 0, error: 0 });
    await admin.post(`/api/v1/imports/batches/${id}/commit`).expect(200);

    const rows = (await db.query(`select name, tax_id, legal_name, trade_name, address, state, gst_status from parties where name like $1 order by name`, [`${unique}%`])).rows;
    expect(rows.find((r) => r.name === `${unique} Acme`)).toMatchObject({ tax_id: ACME, legal_name: "ACME CEMENT PRIVATE LIMITED", trade_name: "Acme Cement", address: "12 MG Road, Pune", state: "Maharashtra", gst_status: "Active" });
    // The sheet's own state wins over the lookup's.
    expect(rows.find((r) => r.name === `${unique} Beta`)).toMatchObject({ state: "Karnataka (sheet)", legal_name: "BETA STEEL LLP" });
    expect(rows.find((r) => r.name === `${unique} No number`)).toMatchObject({ tax_id: null, legal_name: null });
    expect(rows.find((r) => r.name === `${unique} PAN only`)).toMatchObject({ tax_id: "AAPFU0939F", legal_name: null });
    expect(calls).not.toContain("AAPFU0939F");
  });

  it("refuses a second party under an existing GSTIN, in the file or already saved", async () => {
    const file = await xlsx([
      ["Company name", "Roles", "GSTIN"],
      [`${unique} Acme Again`, "Vendor", ACME],
      [`${unique} Twin A`, "Vendor", CANCELLED],
      [`${unique} Twin B`, "Vendor", CANCELLED],
    ]);
    const { id, batch } = await dryRun(admin, file);
    expect(batch.counts).toMatchObject({ create: 1, error: 2 });
    const errors = (await admin.get(`/api/v1/imports/batches/${id}/rows?action=error`).expect(200)).body.rows;
    expect(errors.map((r: { issues: { message: string; level?: string }[] }) => r.issues.find((i) => !i.level)!.message)).toEqual([expect.stringContaining(`${ACME} already belongs to party ${unique} Acme`), expect.stringContaining(`${CANCELLED} already belongs to party ${unique} Twin A`)]);
  });

  it("warns, and still imports the row, for a failed lookup, a bad check digit and a registration that is not active", async () => {
    const wrongCheck = ACME.slice(0, 14) + (ACME[14] === "A" ? "B" : "A");
    const file = await xlsx([
      ["Company name", "Roles", "GSTIN"],
      [`${unique} Cancelled`, "Vendor", CANCELLED],
      [`${unique} Unknown`, "Vendor", MISSING],
      [`${unique} Typo`, "Vendor", wrongCheck],
    ]);
    const { id, batch } = await dryRun(admin, file);
    expect(batch.counts).toMatchObject({ create: 3, error: 0 });
    const rows = (await admin.get(`/api/v1/imports/batches/${id}/rows`).expect(200)).body.rows as { issues: { message: string; level?: string }[] }[];
    expect(rows.map((r) => r.issues[0]).map((i) => i?.level)).toEqual(["warning", "warning", "warning"]);
    expect(rows[0]!.issues[0]!.message).toContain("cancelled");
    expect(rows[1]!.issues[0]!.message).toContain("No registration was found");
    expect(rows[2]!.issues[0]!.message).toContain("check digit");
  });

  it("asks the provider once for a GSTIN used twice in a file", async () => {
    calls.length = 0;
    const file = await xlsx([
      ["Company name", "Roles", "GSTIN"],
      [`${unique} Beta`, "Vendor", BETA],
      [`${unique} Beta Two`, "Vendor", BETA],
    ]);
    await dryRun(admin, file);
    expect(calls.filter((c) => c === BETA)).toHaveLength(1);
  });
});

describe("party GST problems and removal", () => {
  let app: INestApplication;
  let db: Client;
  let admin: Agent;
  let pm: Agent;
  const name = (s: string) => `${unique} ${s}`;

  beforeAll(async () => {
    app = await createTestApp({ gstLookup });
    db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    [admin, pm] = await Promise.all(["admin@navkar.demo", "pm@navkar.demo"].map((e) => loginAs(app, e)));
  });

  afterAll(async () => {
    await db.query(`delete from parties where name like $1`, [`${unique}%`]);
    await db.end();
    await app.close();
  });

  const list = async () => (await admin.get("/api/v1/parties").expect(200)).body as { id: string; name: string; gstProblem: string | null }[];
  const importRows = async (rows: (string | null)[][]) => {
    const { id } = await dryRun(admin, await xlsx([["Company name", "Roles", "GSTIN"], ...rows]));
    await admin.post(`/api/v1/imports/batches/${id}/commit`).expect(200);
    return id;
  };
  const partyRow = async (n: string) => (await db.query(`select tax_id, legal_name, address, gst_problem from parties where name = $1`, [name(n)])).rows[0];

  it("keeps what is wrong with a GSTIN on the party, and clears it when a re-import fixes it", async () => {
    const wrongCheck = ACME.slice(0, 14) + (ACME[14] === "A" ? "B" : "A");
    await importRows([
      [name("Good"), "Vendor", BETA],
      [name("Unknown"), "Vendor", MISSING],
      [name("Cancelled"), "Vendor", CANCELLED],
      [name("Typo"), "Vendor", wrongCheck],
      [name("PAN"), "Vendor", "ABCDE1234F"],
    ]);
    const by = Object.fromEntries((await list()).map((p) => [p.name, p.gstProblem]));
    expect(by[name("Good")]).toBeNull();
    expect(by[name("Unknown")]).toBe("No registration was found for this GSTIN.");
    expect(by[name("Cancelled")]).toBe("The GST registration is cancelled, not active.");
    expect(by[name("Typo")]).toContain("check digit");
    expect(by[name("PAN")]).toContain("not a GSTIN");

    // The same party with a GSTIN that is on the register: the problem goes, and the details come.
    await importRows([[name("Unknown"), "Vendor", FIXED]]);
    expect((await list()).find((p) => p.name === name("Unknown"))!.gstProblem).toBeNull();
  });

  it("keeps a stored problem when a later lookup fails for another reason", async () => {
    await importRows([[name("Lapsed"), "Vendor", LAPSED]]);
    expect((await partyRow("Lapsed")).gst_problem).toContain("cancelled");
    down = true;
    try {
      await importRows([[name("Lapsed"), "Vendor", LAPSED]]);
    } finally {
      down = false;
    }
    expect((await partyRow("Lapsed")).gst_problem).toContain("cancelled");
    expect((await list()).find((p) => p.name === name("Lapsed"))!.gstProblem).toContain("cancelled");
  });

  it("empties what was saved from the old GSTIN when the GSTIN changes, even if the lookup then fails", async () => {
    await importRows([[name("Mover"), "Vendor", G1]]);
    expect(await partyRow("Mover")).toMatchObject({ tax_id: G1, legal_name: "ONE LTD", address: "1 First Road" });
    down = true;
    try {
      await importRows([[name("Mover"), "Vendor", G2]]);
    } finally {
      down = false;
    }
    expect(await partyRow("Mover")).toMatchObject({ tax_id: G2, legal_name: null, address: null, gst_problem: null });
    await importRows([[name("Mover"), "Vendor", G2]]);
    expect(await partyRow("Mover")).toMatchObject({ legal_name: "TWO LTD", address: "2 Second Road" });
  });

  it("refuses to revert an import when another party now holds the GSTIN it would put back", async () => {
    await importRows([[name("Holder"), "Vendor", G3]]);
    const moved = await importRows([[name("Holder"), "Vendor", G4]]);
    await importRows([[name("Taker"), "Vendor", G3]]);
    const res = await admin.post(`/api/v1/imports/batches/${moved}/revert`);
    expect(res.status).toBe(409);
    expect(res.body.message).toContain(`GSTIN ${G3} is now held by party ${name("Taker")}`);
    expect((await partyRow("Holder")).tax_id).toBe(G4);
  });

  it("does not carry old details over when an export is edited to another GSTIN and imported again", async () => {
    await importRows([[name("Exported"), "Vendor", G5]]);
    expect(await partyRow("Exported")).toMatchObject({ legal_name: "FIVE LTD", address: "5 Fifth Road" });
    // The export lists the details; one GSTIN is edited and the file imported again, the provider not answering.
    const edited = await xlsx([
      ["Name", "Roles", "GSTIN", "Legal name", "Address", "State"],
      [name("Exported"), "Vendor", G6, "FIVE LTD", "5 Fifth Road", "Andhra Pradesh"],
    ]);
    down = true;
    try {
      const { id } = await dryRun(admin, edited);
      await admin.post(`/api/v1/imports/batches/${id}/commit`).expect(200);
    } finally {
      down = false;
    }
    expect(await partyRow("Exported")).toMatchObject({ tax_id: G6, legal_name: null, address: null });
  });

  it("never reads the GST problem from a file", async () => {
    await importRows([[name("Lapsed two"), "Vendor", G8]]);
    const problem = (await partyRow("Lapsed two")).gst_problem;
    expect(problem).toBeTruthy();
    const { id } = await dryRun(admin, await xlsx([["Name", "Roles", "GST problem"], [name("Lapsed two"), "Vendor", null], [name("Typed problem"), "Vendor", "Made up"]]));
    await admin.post(`/api/v1/imports/batches/${id}/commit`).expect(200);
    expect((await partyRow("Lapsed two")).gst_problem).toBe(problem);
    expect((await partyRow("Typed problem")).gst_problem).toBeNull();
  });

  it("saves in the commit what the check showed, without asking the provider again", async () => {
    const { id } = await dryRun(admin, await xlsx([["Name", "Roles", "GSTIN"], [name("Once"), "Vendor", G7]]));
    const asked = calls.length;
    // The provider stops answering after the check: the commit still saves the details the check showed.
    down = true;
    try {
      await admin.post(`/api/v1/imports/batches/${id}/commit`).expect(200);
    } finally {
      down = false;
    }
    expect(calls.length).toBe(asked);
    expect(await partyRow("Once")).toMatchObject({ tax_id: G7, legal_name: "SEVEN LTD" });
  });

  it("keeps the details of a party whose tax id is not a GSTIN when it is imported again unchanged", async () => {
    await importRows([[name("Pan holder"), "Vendor", "ABCDE1234F"]]);
    await db.query(`update parties set legal_name = 'PAN HOLDER LTD', address = '9 Ninth Road', state = 'Goa', gst_status = 'Active' where name = $1`, [name("Pan holder")]);
    await importRows([[name("Pan holder"), "Vendor", "ABCDE1234F"]]);
    expect(await partyRow("Pan holder")).toMatchObject({ tax_id: "ABCDE1234F", legal_name: "PAN HOLDER LTD", address: "9 Ninth Road" });
  });

  it("never calls the provider in the commit: GSTINs past the limit import without details, wait for the background fetch and say so", async () => {
    const ids = Array.from({ length: 205 }, (_, i) => gstin("10", 5000 + i));
    for (const g of ids) bulk.add(g);
    const rows = ids.map((g, i) => [name(`Bulk ${i}`), "Vendor", g]);
    calls.length = 0;
    const { id, batch } = await dryRun(admin, await xlsx([["Name", "Roles", "GSTIN"], ...rows]));
    expect(calls.length).toBe(200);
    expect(batch.warnings.join(" ")).toContain("5 GSTINs will be fetched after the import");
    await admin.post(`/api/v1/imports/batches/${id}/commit`).expect(200);
    expect(calls.length).toBe(200);
    const left = (await db.query(`select count(*)::int as n from parties where name like $1 and legal_name is null`, [`${unique} Bulk %`])).rows[0].n;
    expect(left).toBe(5);
  });

  it("shows a check digit problem for a party that was saved before the lookup existed", async () => {
    const bad = FIXED.slice(0, 14) + (FIXED[14] === "A" ? "B" : "A");
    await db.query(`insert into parties (id, tenant_id, name, roles, tax_id) select gen_random_uuid(), id, $1, '{vendor}', $2 from tenants where code = 'navkar'`, [name("Old"), bad]);
    expect((await list()).find((p) => p.name === name("Old"))!.gstProblem).toContain("check digit");
  });

  it("lets an admin remove a party nobody uses, and records it", async () => {
    const victim = (await list()).find((p) => p.name === name("Old"))!;
    await admin.delete(`/api/v1/parties/${victim.id}`).expect(204);
    expect((await list()).some((p) => p.id === victim.id)).toBe(false);
    const audit = (await db.query(`select action from audit_log where entity_id = $1`, [victim.id])).rows;
    expect(audit.map((r) => r.action)).toContain("delete_party");
    await admin.delete(`/api/v1/parties/${victim.id}`).expect(404);
  });

  it("refuses to remove a party that is used, and the company's own, saying why", async () => {
    const all = (await admin.get("/api/v1/parties").expect(200)).body as { id: string; name: string; roles: string[] }[];
    const own = all.find((p) => p.roles.includes("own"))!;
    expect((await admin.delete(`/api/v1/parties/${own.id}`).expect(409)).body.message).toContain("your own company");
    const customer = all.find((p) => p.name === "Skyline Developers Pvt Ltd" || p.roles.includes("customer"))!;
    const used = (await admin.delete(`/api/v1/parties/${customer.id}`).expect(409)).body.message as string;
    expect(used).toContain(`${customer.name} is in use (`);
    expect(used).toContain("cannot be removed");
  });

  it("is for people who may change company settings only", async () => {
    const p = (await list())[0]!;
    await pm.delete(`/api/v1/parties/${p.id}`).expect(403);
  });
});

describe("party import without a GST lookup", () => {
  it("imports a GSTIN as it is and says the details were not filled", async () => {
    const app = await createTestApp();
    const admin = await loginAs(app, "admin@navkar.demo");
    const { batch, id } = await dryRun(admin, await xlsx([["Company name", "Roles", "GSTIN"], [`${unique} Plain`, "Vendor", gstin("19", serial)]]));
    expect(batch.counts).toMatchObject({ create: 1, error: 0 });
    expect(batch.warnings ?? (await admin.get(`/api/v1/imports/batches/${id}`).expect(200)).body.warnings).toEqual([expect.stringContaining("GST lookup is not set up")]);
    await app.close();
  });
});
