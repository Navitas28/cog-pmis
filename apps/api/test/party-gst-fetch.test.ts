import ExcelJS from "exceljs";
import { Client } from "pg";
import { type INestApplication } from "@nestjs/common";
import { gstinCheckChar } from "@pmis/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PartyGstFetch } from "../src/gst/gst-fetch.job";
import type { GstDetails } from "../src/gst/gst-details";
import { GstLookupError } from "../src/gst/gst-lookup.client";
import { DB, type Db } from "../src/common/db.module";
import { newId } from "../src/common/tree";
import { PartyImportAdapter } from "../src/projects/party-import.adapter";
import { createTestApp, drainJobs, loginAs } from "./helpers";

// Jobs run only when a test drains them: a worker that polls by itself could take a job between a commit and the check that it waits.
process.env.JOBS_POLL_SECONDS = "3600";

type Agent = Awaited<ReturnType<typeof loginAs>>;

async function xlsx(rows: (string | null)[][]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Sheet1");
  for (const r of rows) ws.addRow(r);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/** A GSTIN with a correct check character, for a state code and a serial. */
const gstin = (state: string, serial: number) => {
  const first14 = `${state}AAPFU${String(serial).padStart(4, "0")}F1Z`;
  return first14 + gstinCheckChar(first14);
};

const unique = `F${Date.now().toString(36).toUpperCase()}`;
const base = Number(Date.now().toString().slice(-4)) % 4000;
const name = (s: string) => `${unique} ${s}`;

/** The fake provider: which GSTINs it knows, how many answers the plan still allows, and what it does while answering. */
const known = new Set<string>();
const inactive = new Set<string>();
const calls: string[] = [];
let allowed = Infinity;
let timeouts = false;
const during = new Map<string, () => Promise<void>>();
const gstLookup = {
  configured: true,
  async lookup(g: string): Promise<GstDetails> {
    calls.push(g);
    await during.get(g)?.();
    if (calls.length > allowed) throw new GstLookupError("The GST lookup limit for this plan is used up.", "quota");
    if (timeouts) throw new GstLookupError("The GST lookup did not answer in time.");
    if (!known.has(g)) throw new GstLookupError("No registration was found for this GSTIN.", "about_gstin");
    return { legalName: `LEGAL ${g}`, tradeName: null, address: "1 Main Road", state: "Bihar", status: inactive.has(g) ? "Cancelled" : "Active" };
  },
};

/** Background fetch of GST details after a party import (ADR 0035, issue 19). */
describe("background GST fetch for party imports", () => {
  let app: INestApplication;
  let db: Client;
  let admin: Agent;
  let fetcher: PartyGstFetch;
  let tenantId: string;
  let serial = base;

  /** `n` known GSTINs, none used before in this run. */
  const gstins = (n: number, state = "11") => {
    const out = Array.from({ length: n }, () => gstin(state, serial++));
    for (const g of out) known.add(g);
    return out;
  };

  beforeAll(async () => {
    app = await createTestApp({ gstLookup });
    fetcher = app.get(PartyGstFetch);
    db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    admin = await loginAs(app, "admin@navkar.demo");
    tenantId = (await db.query(`select id from tenants where code = 'navkar'`)).rows[0].id;
  });

  beforeEach(async () => {
    calls.length = 0;
    allowed = Infinity;
    timeouts = false;
    during.clear();
    // No cooldown and no delayed retry left by an earlier test.
    await db.query("update gst_fetch_cooldown set paused_until = null where id = 1");
    await db.query(`delete from pgboss.job where name = 'parties.gst_fetch'`);
  });

  afterAll(async () => {
    await db.query(`delete from parties where name like $1`, [`${unique}%`]);
    await db.end();
    await app.close();
  });

  const dryRun = async (rows: (string | null)[][]) => {
    const file = await xlsx([["Company name", "Roles", "GSTIN"], ...rows]);
    const up = await admin.post("/api/v1/imports/party").attach("file", file, "vendors.xlsx").expect(201);
    const res = await admin.post(`/api/v1/imports/batches/${up.body.batch.id}/dry-run`).send({ sheet: up.body.sheet, headerRow: up.body.headerRow, mapping: up.body.mapping }).expect(200);
    return { id: up.body.batch.id as string, batch: res.body };
  };
  const commit = async (id: string) => (await admin.post(`/api/v1/imports/batches/${id}/commit`).expect(200)).body;
  const importRows = async (rows: (string | null)[][]) => {
    const { id, batch } = await dryRun(rows);
    await commit(id);
    return { id, batch };
  };
  const states = async (prefix: string) =>
    Object.fromEntries((await db.query(`select name, legal_name, gst_lookup_state as state, gst_problem from parties where tenant_id = $1 and name like $2`, [tenantId, `${unique} ${prefix}%`])).rows.map((r) => [r.name, r]));
  const count = async (prefix: string, where: string) => (await db.query(`select count(*)::int as n from parties where tenant_id = $1 and name like $2 and ${where}`, [tenantId, `${unique} ${prefix}%`])).rows[0].n as number;
  const told = async (batchId: string) => (await db.query(`select title, body from notifications where tenant_id = $1 and kind = 'gst_lookup_done' and entity_id = $2`, [tenantId, batchId])).rows;

  it("imports 250 GSTINs in one go: the check asks 200, the commit asks none, the job fetches the rest and the importer is told once", async () => {
    const ids = gstins(250);
    const rows = ids.map((g, i) => [name(`Big ${i}`), "Vendor", g]);
    const { id, batch } = await dryRun(rows);
    expect(calls.length).toBe(200);
    expect(batch.warnings.join(" ")).toContain("50 GSTINs will be fetched after the import");
    calls.length = 0;
    await commit(id);
    // The commit makes no provider call, and marks the 50 without an answer as pending.
    expect(calls.length).toBe(0);
    expect(await count("Big", "gst_lookup_state = 'pending'")).toBe(50);
    expect(await count("Big", "legal_name is not null")).toBe(200);
    const listed = (await admin.get("/api/v1/parties").expect(200)).body as { name: string; gstLookupState: string | null }[];
    expect(listed.filter((p) => p.name.startsWith(name("Big")) && p.gstLookupState === "pending")).toHaveLength(50);

    await drainJobs(app);
    expect(await count("Big", "legal_name is not null")).toBe(250);
    expect(await count("Big", "gst_lookup_state = 'pending'")).toBe(0);
    expect(await count("Big", "gst_lookup_state = 'done'")).toBe(250);
    // Only the 50 are fetched by the job: the first 200 are not asked again.
    expect(calls.length).toBe(50);
    const notes = await told(id);
    expect(notes).toHaveLength(1);
    expect(notes[0].title).toBe("GST details fetched for 50 parties");

    // Running the job again, or the sweep, tells nobody twice and fetches nothing more.
    expect(await fetcher.notifyFinished(tenantId)).toBe(0);
    await fetcher.handle({});
    await drainJobs(app);
    expect(await told(id)).toHaveLength(1);
    expect(calls.length).toBe(50);
  });

  it("keeps the rest pending when the plan is used up in the check, and fetches them on a later run", async () => {
    const ids = gstins(30);
    allowed = 10;
    const { id, batch } = await dryRun(ids.map((g, i) => [name(`Quota ${i}`), "Vendor", g]));
    // Once a call is refused nothing more is asked in this check (the calls in flight finish).
    expect(calls.length).toBeLessThan(16);
    expect(batch.warnings.join(" ")).toMatch(/limit for this plan is used up\. \d+ GSTINs will be fetched after the import/);
    calls.length = 0;
    await commit(id);
    expect(calls.length).toBe(0);
    const pending = await count("Quota", "gst_lookup_state = 'pending'");
    expect(pending).toBeGreaterThanOrEqual(14);

    // The plan is still used up: the job stops after one refused call and leaves everything pending.
    allowed = 0;
    calls.length = 0;
    await drainJobs(app);
    expect(calls.length).toBeLessThanOrEqual(4);
    expect(await count("Quota", "gst_lookup_state = 'pending'")).toBe(pending);
    expect(await fetcher.isPaused()).toBe(true);
    expect(await told(id)).toHaveLength(0);
    // While paused the provider is left alone, also by the sweep.
    calls.length = 0;
    await fetcher.handle({});
    await drainJobs(app);
    expect(calls.length).toBe(0);

    // A later run, once the plan allows: everything is fetched and the importer is told.
    allowed = Infinity;
    await db.query("update gst_fetch_cooldown set paused_until = null where id = 1");
    await fetcher.handle({});
    await drainJobs(app);
    expect(await count("Quota", "gst_lookup_state = 'pending'")).toBe(0);
    expect(await count("Quota", "legal_name is not null")).toBe(30);
    expect(await told(id)).toHaveLength(1);
  });

  it("picks the work up again from the database: a sweep finishes pending parties whose job is gone", async () => {
    const ids = gstins(5);
    allowed = 0;
    const { id } = await dryRun(ids.map((g, i) => [name(`Restart ${i}`), "Vendor", g]));
    allowed = Infinity;
    await commit(id);
    // The process died: the job it had queued is lost, and so is what it remembered.
    await db.query(`delete from pgboss.job where name = 'parties.gst_fetch'`);
    expect(await count("Restart", "gst_lookup_state = 'pending'")).toBe(5);
    await fetcher.handle({});
    await drainJobs(app);
    expect(await count("Restart", "legal_name is not null")).toBe(5);
    expect(await told(id)).toHaveLength(1);
  });

  it("does not take a party another run holds", async () => {
    const [g] = gstins(1);
    allowed = 0;
    const { id } = await dryRun([[name("Held"), "Vendor", g]]);
    allowed = Infinity;
    await commit(id);
    await db.query(`update parties set gst_lookup_lease_until = now() + interval '5 minutes' where tenant_id = $1 and name = $2`, [tenantId, name("Held")]);
    calls.length = 0;
    await fetcher.runTenant(tenantId);
    expect(calls).toEqual([]);
    // The lease of a run that died runs out, and the party is taken.
    await db.query(`update parties set gst_lookup_lease_until = now() - interval '1 minute' where tenant_id = $1 and name = $2`, [tenantId, name("Held")]);
    await fetcher.runTenant(tenantId);
    expect(calls).toEqual([g]);
    expect((await states("Held"))[name("Held")]).toMatchObject({ state: "done", legal_name: `LEGAL ${g}` });
  });

  it("gives a party that changed its GSTIN meanwhile none of the old number's details, and does not leave it pending", async () => {
    const [oldG, newG, otherG] = gstins(3);
    allowed = 0;
    const { id } = await dryRun([[name("Moved"), "Vendor", oldG], [name("Cleared"), "Vendor", otherG]]);
    allowed = Infinity;
    await commit(id);
    // While the job asks about the old number, an import gives the party another GSTIN (and so queues it again); while it asks about another party, that party loses its GSTIN.
    during.set(oldG, async () => {
      await db.query(`update parties set tax_id = $3, gst_lookup_gstin = $3 where tenant_id = $1 and name = $2`, [tenantId, name("Moved"), newG]);
    });
    during.set(otherG, async () => {
      await db.query(`update parties set tax_id = null where tenant_id = $1 and name = $2`, [tenantId, name("Cleared")]);
    });
    await drainJobs(app);
    const after = await states("Moved");
    // The old number's details were not written; the party waited for its new number and has the new number's details.
    expect(after[name("Moved")]).toMatchObject({ legal_name: `LEGAL ${newG}`, state: "done" });
    expect(calls).toContain(newG);
    // A party that no longer has the GSTIN it waited for does not wait any more.
    expect((await states("Cleared"))[name("Cleared")]).toMatchObject({ state: null, legal_name: null });
  });

  it("fills blanks only and keeps what the sheet gave", async () => {
    const [g] = gstins(1);
    allowed = 0;
    const file = await xlsx([["Company name", "Roles", "GSTIN", "State"], [name("Kept"), "Vendor", g, "Goa (sheet)"]]);
    const up = await admin.post("/api/v1/imports/party").attach("file", file, "v.xlsx").expect(201);
    await admin.post(`/api/v1/imports/batches/${up.body.batch.id}/dry-run`).send({ sheet: up.body.sheet, headerRow: up.body.headerRow, mapping: up.body.mapping }).expect(200);
    allowed = Infinity;
    await commit(up.body.batch.id);
    await drainJobs(app);
    const row = (await db.query(`select state, legal_name, address from parties where tenant_id = $1 and name = $2`, [tenantId, name("Kept")])).rows[0];
    expect(row).toMatchObject({ state: "Goa (sheet)", legal_name: `LEGAL ${g}`, address: "1 Main Road" });
  });

  it("can revert an import whose details the job filled, and still refuses once someone changed a party", async () => {
    const ids = gstins(4);
    allowed = 0;
    const { id: clean } = await dryRun(ids.slice(0, 2).map((g, i) => [name(`Revert ${i}`), "Vendor", g]));
    allowed = Infinity;
    await commit(clean);
    await drainJobs(app);
    expect(await count("Revert", "legal_name is not null")).toBe(2);
    expect([200, 201]).toContain((await admin.post(`/api/v1/imports/batches/${clean}/revert`)).status);
    expect(await count("Revert", "true")).toBe(0);

    // A person changed a party after the job: the revert is refused, as for any import.
    allowed = 0;
    const { id: edited } = await dryRun(ids.slice(2).map((g, i) => [name(`Edited ${i}`), "Vendor", g]));
    allowed = Infinity;
    await commit(edited);
    await drainJobs(app);
    await db.query(`update parties set legal_name = 'Renamed by a person' where tenant_id = $1 and name = $2`, [tenantId, name("Edited 0")]);
    const refused = await admin.post(`/api/v1/imports/batches/${edited}/revert`);
    expect(refused.status).toBe(409);
    expect(refused.body.message).toContain("was changed");
  });

  it("reverts an update that the job filled, leaving no details of the new GSTIN behind", async () => {
    const [g] = gstins(1);
    await importRows([[name("Upd"), "Vendor", null]]);
    allowed = 0;
    const { id } = await dryRun([[name("Upd"), "Vendor", g]]);
    allowed = Infinity;
    await commit(id);
    await drainJobs(app);
    expect((await states("Upd"))[name("Upd")]).toMatchObject({ legal_name: `LEGAL ${g}`, state: "done" });
    const res = await admin.post(`/api/v1/imports/batches/${id}/revert`);
    expect([200, 201]).toContain(res.status);
    expect((await states("Upd"))[name("Upd")]).toMatchObject({ legal_name: null, state: null });
    expect((await db.query(`select tax_id from parties where tenant_id = $1 and name = $2`, [tenantId, name("Upd")])).rows[0].tax_id).toBeNull();
  });

  it("marks a party failed after three tries that said nothing about its GSTIN, and tells the importer so", async () => {
    const [g] = gstins(1);
    allowed = 0;
    const { id } = await dryRun([[name("Flaky"), "Vendor", g]]);
    allowed = Infinity;
    timeouts = true;
    await commit(id);
    for (let i = 0; i < 3; i++) {
      await db.query(`update parties set gst_lookup_lease_until = null where tenant_id = $1 and name = $2`, [tenantId, name("Flaky")]);
      await fetcher.runTenant(tenantId);
    }
    expect((await states("Flaky"))[name("Flaky")]).toMatchObject({ state: "failed", legal_name: null });
    const notes = await told(id);
    expect(notes).toHaveLength(1);
    expect(notes[0].body).toContain("could not be fetched");
    expect(notes[0].body).toContain(g);
  });

  it("lists unknown and inactive GSTINs in the notification", async () => {
    const [ok, cancelled] = gstins(2);
    const unknown = gstin("12", serial++);
    inactive.add(cancelled);
    allowed = 0;
    const { id } = await dryRun([[name("Ok"), "Vendor", ok], [name("Cancelled"), "Vendor", cancelled], [name("Unknown"), "Vendor", unknown]]);
    allowed = Infinity;
    await commit(id);
    await drainJobs(app);
    const [note] = await told(id);
    expect(note.title).toBe("GST details fetched for 3 parties");
    expect(note.body).toContain(`${cancelled} (${name("Cancelled")}): The GST registration is cancelled, not active.`);
    expect(note.body).toContain(`${unknown} (${name("Unknown")}): No registration was found for this GSTIN.`);
    expect(note.body).not.toContain(ok);
    // The notification reaches the importer's inbox.
    const inbox = (await admin.get("/api/v1/notifications?limit=100").expect(200)).body.items as { kind: string; title: string }[];
    expect(inbox.some((n) => n.kind === "gst_lookup_done" && n.title === "GST details fetched for 3 parties")).toBe(true);
  });

  it("works on one company only", async () => {
    const other = (await db.query(`select id from tenants where id <> $1 limit 1`, [tenantId])).rows[0]?.id as string | undefined;
    if (!other) return;
    const [g] = gstins(1);
    await db.query(`insert into parties (id, tenant_id, name, roles, tax_id, gst_lookup_state, gst_lookup_gstin) values (gen_random_uuid(), $1, $2, '{vendor}', $3, 'pending', $3)`, [other, name("Elsewhere"), g]);
    try {
      await fetcher.runTenant(tenantId);
      expect(calls).not.toContain(g);
      expect((await db.query(`select gst_lookup_state as state, legal_name from parties where tenant_id = $1 and name = $2`, [other, name("Elsewhere")])).rows[0]).toMatchObject({ state: "pending", legal_name: null });
      await fetcher.runTenant(other);
      expect((await db.query(`select gst_lookup_state as state, legal_name from parties where tenant_id = $1 and name = $2`, [other, name("Elsewhere")])).rows[0]).toMatchObject({ state: "done", legal_name: `LEGAL ${g}` });
    } finally {
      await db.query(`delete from parties where tenant_id = $1 and name = $2`, [other, name("Elsewhere")]);
    }
  });

  it("queues the job in the commit's transaction: not visible before the commit, gone with a rollback", async () => {
    const [g] = gstins(1);
    const adapter = app.get(PartyImportAdapter);
    const appDb = app.get<Db>(DB);
    const jobs = async () => Number((await db.query(`select count(*)::int as n from pgboss.job where name = 'parties.gst_fetch' and data->>'tenantId' = $1 and state = 'created'`, [tenantId])).rows[0].n);
    const apply = (tx: Parameters<Parameters<Db["transaction"]>[0]>[0], who: string) =>
      adapter.apply(
        { ctx: { tenantId }, batchId: newId() } as never,
        tx,
        [{ rowNumber: 2, action: "create", businessKey: who, matchKey: who.toLowerCase(), values: { name: who, taxId: g }, row: { name: who, taxId: g }, recordId: null, before: null, existing: null, issues: [] }],
      );
    await db.query(`delete from pgboss.job where name = 'parties.gst_fetch'`);

    // Rolled back: neither the party nor the job exists afterwards, and while the transaction is open another connection sees neither.
    await expect(
      appDb.transaction(async (tx) => {
        await apply(tx, name("Rolled back"));
        expect(await jobs()).toBe(0);
        expect(await count("Rolled back", "true")).toBe(0);
        throw new Error("the commit fails after the adapter wrote");
      }),
    ).rejects.toThrow("the commit fails");
    expect(await jobs()).toBe(0);
    expect(await count("Rolled back", "true")).toBe(0);

    // Committed: both appear together, the party pending.
    await appDb.transaction(async (tx) => {
      await apply(tx, name("Committed"));
      expect(await jobs()).toBe(0);
    });
    expect(await jobs()).toBe(1);
    expect(await count("Committed", "gst_lookup_state = 'pending'")).toBe(1);
    await drainJobs(app);
    expect(await count("Committed", "legal_name is not null")).toBe(1);
  });

  it("carries on after the application restarts: pending parties are fetched by the new process's start-up sweep", async () => {
    const ids = gstins(6);
    allowed = 0;
    const { id } = await dryRun(ids.map((g, i) => [name(`Reboot ${i}`), "Vendor", g]));
    allowed = Infinity;
    await commit(id);
    expect(await count("Reboot", "gst_lookup_state = 'pending'")).toBe(6);
    // The process stops and another starts on the same database. Any job it had left is gone, so only the new process's own
    // start-up sweep can find the parties.
    await db.query(`delete from pgboss.job where name = 'parties.gst_fetch'`);
    await app.close();
    calls.length = 0;
    app = await createTestApp({ gstLookup });
    fetcher = app.get(PartyGstFetch);
    admin = await loginAs(app, "admin@navkar.demo");
    await drainJobs(app);
    expect(await count("Reboot", "legal_name is not null")).toBe(6);
    expect(await count("Reboot", "gst_lookup_state = 'pending'")).toBe(0);
    expect(await told(id)).toHaveLength(1);
    expect(calls.length).toBe(6);
  });

  /** The rows of the one delayed retry a cooldown queues: waiting, with the time they start. */
  const delayed = async () => (await db.query(`select id, state, start_after, data from pgboss.job where name = 'parties.gst_fetch' and start_after > now() + interval '1 hour' order by created_on`)).rows;
  /** The hours left are counted by the database's clock, which sets the cooldown and can differ from this machine's. */
  const cooldown = async () =>
    (await db.query(`select paused_until, reason, (extract(epoch from paused_until - now()) / 3600)::float8 as hours from gst_fetch_cooldown where id = 1`)).rows[0] as
      | { paused_until: Date | null; reason: string; hours: number | null }
      | undefined;
  /** Lets the cooldown and its delayed job run out, as six hours would. */
  const letSixHoursPass = async () => {
    await db.query(`update gst_fetch_cooldown set paused_until = now() - interval '1 second' where id = 1`);
    await db.query(`update pgboss.job set start_after = now() where name = 'parties.gst_fetch' and start_after > now()`);
  };

  it("a used-up plan starts a durable cooldown and queues one job that starts six hours later", async () => {
    const ids = gstins(25);
    allowed = 0;
    const { id } = await dryRun(ids.map((g, i) => [name(`Cool ${i}`), "Vendor", g]));
    await commit(id);
    await db.query(`delete from pgboss.job where name = 'parties.gst_fetch'`);
    await fetcher.handle({ tenantId });

    const row = await cooldown();
    expect(row!.hours).toBeGreaterThan(5.9);
    expect(row!.hours).toBeLessThanOrEqual(6);
    expect(row!.reason).toContain("limit for this plan is used up");
    // Exactly one delayed job, starting when the cooldown ends, and nothing else queued.
    const jobs = await delayed();
    expect(jobs).toHaveLength(1);
    expect(jobs[0].state).toBe("created");
    expect(Math.abs(new Date(jobs[0].start_after).getTime() - row!.paused_until!.getTime())).toBeLessThan(1000);
    expect(jobs[0].data).toEqual({});
    expect(await count("Cool", "gst_lookup_state = 'pending'")).toBe(25);
  });

  it("the delayed job does not run early, and when it runs it fetches what waits and the next refusal starts the next cooldown", async () => {
    const ids = gstins(8);
    allowed = 0;
    const { id } = await dryRun(ids.map((g, i) => [name(`Later ${i}`), "Vendor", g]));
    await commit(id);
    await drainJobs(app);
    expect(await delayed()).toHaveLength(1);
    // Draining now runs what is ready, and the delayed job is not: nothing is asked.
    calls.length = 0;
    await drainJobs(app);
    expect(calls.length).toBe(0);
    expect(await count("Later", "gst_lookup_state = 'pending'")).toBe(8);

    // Six hours later the plan is still used up: the job runs, the first call is refused, and the next cooldown and job follow.
    await letSixHoursPass();
    calls.length = 0;
    await drainJobs(app);
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.length).toBeLessThanOrEqual(4);
    expect(await count("Later", "gst_lookup_state = 'pending'")).toBe(8);
    expect(await delayed()).toHaveLength(1);
    expect((await cooldown())!.paused_until!.getTime()).toBeGreaterThan(Date.now() + 5.9 * 3_600_000);

    // Six hours after that the plan has renewed: the job fetches everything and the importer is told.
    await letSixHoursPass();
    allowed = Infinity;
    await drainJobs(app);
    expect(await count("Later", "legal_name is not null")).toBe(8);
    expect(await count("Later", "gst_lookup_state = 'pending'")).toBe(0);
    expect(await told(id)).toHaveLength(1);
    expect(await delayed()).toHaveLength(0);
  });

  it("the cooldown survives an application restart: the new process leaves the provider alone, keeps the one delayed job and the job still ends it", async () => {
    const ids = gstins(6);
    allowed = 0;
    const { id } = await dryRun(ids.map((g, i) => [name(`Frozen ${i}`), "Vendor", g]));
    await commit(id);
    await drainJobs(app);
    const before = await cooldown();
    const job = await delayed();
    expect(job).toHaveLength(1);

    await app.close();
    allowed = Infinity;
    calls.length = 0;
    app = await createTestApp({ gstLookup });
    fetcher = app.get(PartyGstFetch);
    admin = await loginAs(app, "admin@navkar.demo");
    expect(await fetcher.isPaused()).toBe(true);
    // The new process queued its start-up sweep and drains it: the plan would answer now, but the cooldown is not over.
    await drainJobs(app);
    await fetcher.handle({});
    await drainJobs(app);
    expect(calls.length).toBe(0);
    expect(await count("Frozen", "gst_lookup_state = 'pending'")).toBe(6);
    // Same cooldown, same single delayed job, no duplicate.
    expect((await cooldown())!.paused_until!.getTime()).toBe(before!.paused_until!.getTime());
    expect((await delayed()).map((j) => j.id)).toEqual(job.map((j) => j.id));

    // When the time is up, that job carries on in the new process.
    await letSixHoursPass();
    await drainJobs(app);
    expect(await count("Frozen", "legal_name is not null")).toBe(6);
    expect(await told(id)).toHaveLength(1);
  });

  it("if the delayed job is lost, the sweep after the cooldown still finds the work, and not before", async () => {
    const ids = gstins(4);
    allowed = 0;
    const { id } = await dryRun(ids.map((g, i) => [name(`Lost ${i}`), "Vendor", g]));
    await commit(id);
    await drainJobs(app);
    await db.query(`delete from pgboss.job where name = 'parties.gst_fetch'`);
    allowed = Infinity;
    calls.length = 0;
    await fetcher.handle({});
    await drainJobs(app);
    expect(calls.length).toBe(0);
    await db.query(`update gst_fetch_cooldown set paused_until = now() - interval '1 second' where id = 1`);
    await fetcher.handle({});
    await drainJobs(app);
    expect(await count("Lost", "legal_name is not null")).toBe(4);
    expect(await told(id)).toHaveLength(1);
  });

  it("many workers that find the plan used up at once start one cooldown and queue one delayed job", async () => {
    const ids = gstins(60);
    allowed = 0;
    const { id } = await dryRun(ids.map((g, i) => [name(`Crowd ${i}`), "Vendor", g]));
    await commit(id);
    await db.query(`delete from pgboss.job where name = 'parties.gst_fetch'`);
    // Three API instances on the one database run at the same time, each with its own claims on the parties.
    const second = await createTestApp({ gstLookup });
    const third = await createTestApp({ gstLookup });
    try {
      const workers = [fetcher, second.get(PartyGstFetch), third.get(PartyGstFetch)];
      await db.query(`delete from pgboss.job where name = 'parties.gst_fetch'`);
      await Promise.all(workers.map((w) => w.runTenant(tenantId)));
      expect(await delayed()).toHaveLength(1);
      expect((await cooldown())!.paused_until).not.toBeNull();
      // Every one of them sees the cooldown the one set.
      expect(await Promise.all(workers.map((w) => w.isPaused()))).toEqual([true, true, true]);
      // The parties were left pending, none lost or held.
      expect(await count("Crowd", "gst_lookup_state = 'pending'")).toBe(60);
      expect(await count("Crowd", "gst_lookup_lease_until is not null and gst_lookup_lease_until > now()")).toBe(0);

      // The cooldown over, the instances share the work: each party is looked up once, and the importer is told once.
      await db.query(`update gst_fetch_cooldown set paused_until = now() - interval '1 second' where id = 1`);
      allowed = Infinity;
      calls.length = 0;
      await Promise.all(workers.map((w) => w.runTenant(tenantId)));
      expect(await count("Crowd", "legal_name is not null")).toBe(60);
      expect(calls.length).toBe(60);
      expect(await told(id)).toHaveLength(1);
    } finally {
      await second.close();
      await third.close();
    }
  });

  describe("review of the first version", () => {
    it("reverting a later import does not undo the details an earlier import's job filled", async () => {
      const [g] = gstins(1);
      allowed = 0;
      const first = await dryRun([[name("Two"), "Vendor", g]]);
      allowed = Infinity;
      await commit(first.id);
      await drainJobs(app);
      expect((await states("Two"))[name("Two")]).toMatchObject({ legal_name: `LEGAL ${g}`, state: "done" });
      // A later import changes the roles only; reverting it must leave the earlier import's details and state alone.
      const second = await importRows([[name("Two"), "Vendor, Subcontractor", g]]);
      const res = await admin.post(`/api/v1/imports/batches/${second.id}/revert`);
      expect([200, 201]).toContain(res.status);
      expect((await states("Two"))[name("Two")]).toMatchObject({ legal_name: `LEGAL ${g}`, state: "done" });
    });

    it("keeps an earlier import's fetch waiting when a later import's revert comes", async () => {
      const [g] = gstins(1);
      allowed = 0;
      const first = await dryRun([[name("Waits"), "Vendor", g]]);
      await commit(first.id);
      expect((await states("Waits"))[name("Waits")]).toMatchObject({ state: "pending" });
      const second = await dryRun([[name("Waits"), "Vendor, Subcontractor", g]]);
      await commit(second.id);
      // The party still waits for the first import's job, which is the one that tells that importer.
      expect((await db.query(`select gst_lookup_batch_id from parties where tenant_id = $1 and name = $2`, [tenantId, name("Waits")])).rows[0].gst_lookup_batch_id).toBe(first.id);
      expect([200, 201]).toContain((await admin.post(`/api/v1/imports/batches/${second.id}/revert`)).status);
      expect((await states("Waits"))[name("Waits")]).toMatchObject({ state: "pending" });
      allowed = Infinity;
      await drainJobs(app);
      expect((await states("Waits"))[name("Waits")]).toMatchObject({ state: "done", legal_name: `LEGAL ${g}` });
      expect(await told(first.id)).toHaveLength(1);
      expect(await told(second.id)).toHaveLength(0);
    });

    it("queues a row whose sheet gives a legal name when its GSTIN was not checked, and fills only what is blank", async () => {
      const [g] = gstins(1);
      allowed = 0;
      const file = await xlsx([["Company name", "Roles", "GSTIN", "Legal name"], [name("Named"), "Vendor", g, "Sheet Legal Ltd"]]);
      const up = await admin.post("/api/v1/imports/party").attach("file", file, "v.xlsx").expect(201);
      const dry = await admin.post(`/api/v1/imports/batches/${up.body.batch.id}/dry-run`).send({ sheet: up.body.sheet, headerRow: up.body.headerRow, mapping: up.body.mapping }).expect(200);
      expect(dry.body.warnings.join(" ")).toContain("1 GSTIN will be fetched after the import");
      allowed = Infinity;
      await commit(up.body.batch.id);
      expect((await states("Named"))[name("Named")]).toMatchObject({ state: "pending", legal_name: "Sheet Legal Ltd" });
      await drainJobs(app);
      const row = (await db.query(`select legal_name, address, gst_lookup_state from parties where tenant_id = $1 and name = $2`, [tenantId, name("Named")])).rows[0];
      expect(row).toMatchObject({ legal_name: "Sheet Legal Ltd", address: "1 Main Road", gst_lookup_state: "done" });
    });

    it("marks a cancelled registration of a row that had a legal name", async () => {
      const [g] = gstins(1);
      inactive.add(g);
      allowed = 0;
      const file = await xlsx([["Company name", "Roles", "GSTIN", "Legal name"], [name("Gone"), "Vendor", g, "Sheet Legal Ltd"]]);
      const up = await admin.post("/api/v1/imports/party").attach("file", file, "v.xlsx").expect(201);
      await admin.post(`/api/v1/imports/batches/${up.body.batch.id}/dry-run`).send({ sheet: up.body.sheet, headerRow: up.body.headerRow, mapping: up.body.mapping }).expect(200);
      allowed = Infinity;
      await commit(up.body.batch.id);
      await drainJobs(app);
      expect((await states("Gone"))[name("Gone")].gst_problem).toContain("cancelled");
      inactive.delete(g);
    });

    it("shows a party the check settled as done, and a failed party that a new import settles as done", async () => {
      const [a, b] = gstins(2);
      await importRows([[name("Settled"), "Vendor", a]]);
      expect((await states("Settled"))[name("Settled")]).toMatchObject({ state: "done", legal_name: `LEGAL ${a}` });
      // A party whose fetch failed, imported again while the provider answers.
      allowed = 0;
      const first = await dryRun([[name("Retried"), "Vendor", b]]);
      allowed = Infinity;
      await commit(first.id);
      await db.query(`update parties set gst_lookup_state = 'failed' where tenant_id = $1 and name = $2`, [tenantId, name("Retried")]);
      await importRows([[name("Retried"), "Vendor, Subcontractor", b]]);
      expect((await states("Retried"))[name("Retried")]).toMatchObject({ state: "done", legal_name: `LEGAL ${b}` });
    });

    it("gives the new GSTIN's details, not the old one's, after an import changes a GSTIN the job had filled", async () => {
      const [oldG, newG] = gstins(2);
      allowed = 0;
      const first = await dryRun([[name("Swapped"), "Vendor", oldG]]);
      allowed = Infinity;
      await commit(first.id);
      await drainJobs(app);
      expect((await states("Swapped"))[name("Swapped")].legal_name).toBe(`LEGAL ${oldG}`);
      allowed = 0;
      const second = await dryRun([[name("Swapped"), "Vendor", newG]]);
      allowed = Infinity;
      await commit(second.id);
      expect((await states("Swapped"))[name("Swapped")]).toMatchObject({ legal_name: null, state: "pending" });
      await drainJobs(app);
      expect((await states("Swapped"))[name("Swapped")]).toMatchObject({ legal_name: `LEGAL ${newG}`, state: "done" });
    });

    it("does not promise a fetch for a row that changes nothing and is skipped", async () => {
      const [g] = gstins(1);
      await importRows([[name("Same"), "Vendor", g]]);
      await db.query(`update parties set gst_lookup_state = null, gst_lookup_gstin = null where tenant_id = $1 and name = $2`, [tenantId, name("Same")]);
      allowed = 0;
      const { batch } = await dryRun([[name("Same"), "Vendor", g]]);
      expect(batch.warnings.join(" ")).not.toContain("will be fetched");
    });

    it("names ten of many problems in the notification and sends the person to the list for the rest", async () => {
      const ids = gstins(13);
      for (const g of ids) inactive.add(g);
      allowed = 0;
      const { id } = await dryRun(ids.map((g, i) => [name(`Many ${i}`), "Vendor", g]));
      allowed = Infinity;
      await commit(id);
      await drainJobs(app);
      const [note] = await told(id);
      expect(note.body).toContain("and 3 more");
      expect(note.body).toContain("list");
      for (const g of ids) inactive.delete(g);
    });
  });

  describe("second review", () => {
    const revert = async (id: string) => expect([200, 201]).toContain((await admin.post(`/api/v1/imports/batches/${id}/revert`)).status);
    const party = async (who: string) =>
      (await db.query(`select tax_id, legal_name, address, gst_lookup_state as state, gst_lookup_gstin as gstin, gst_lookup_batch_id as batch from parties where tenant_id = $1 and name = $2`, [tenantId, name(who)])).rows[0];
    const warningsOf = async (id: string) =>
      ((await admin.get(`/api/v1/imports/batches/${id}/rows`).expect(200)).body.rows as { issues: { message: string }[] }[]).flatMap((r) => r.issues.map((i) => i.message)).join(" ");

    it("leaves no state when an import that added a GSTIN the check settled is reverted", async () => {
      const [g] = gstins(1);
      await importRows([[name("Added"), "Vendor", null]]);
      const { id } = await importRows([[name("Added"), "Vendor", g]]);
      expect(await party("Added")).toMatchObject({ tax_id: g, state: "done", legal_name: `LEGAL ${g}` });
      await revert(id);
      expect(await party("Added")).toMatchObject({ tax_id: null, state: null, gstin: null, legal_name: null });
    });

    it("makes a pending party wait again for its old GSTIN when the import that changed and settled it is reverted", async () => {
      const [oldG, newG] = gstins(2);
      allowed = 0;
      const first = await dryRun([[name("Back"), "Vendor", oldG]]);
      await commit(first.id);
      allowed = Infinity;
      const second = await importRows([[name("Back"), "Vendor", newG]]);
      expect(await party("Back")).toMatchObject({ tax_id: newG, state: "done", legal_name: `LEGAL ${newG}` });
      // No job is left from the first import: the revert queues its own.
      await db.query(`delete from pgboss.job where name = 'parties.gst_fetch'`);
      await revert(second.id);
      expect(await party("Back")).toMatchObject({ tax_id: oldG, state: "pending", gstin: oldG, batch: first.id, legal_name: null });
      await drainJobs(app);
      expect(await party("Back")).toMatchObject({ tax_id: oldG, state: "done", legal_name: `LEGAL ${oldG}` });
    });

    it("puts back a done party's details and state, so the import that filled them can still be reverted", async () => {
      const [oldG, newG] = gstins(2);
      await importRows([[name("Chain"), "Vendor", null]]);
      allowed = 0;
      const first = await dryRun([[name("Chain"), "Vendor", oldG]]);
      await commit(first.id);
      allowed = Infinity;
      await drainJobs(app);
      const second = await importRows([[name("Chain"), "Vendor", newG]]);
      await revert(second.id);
      expect(await party("Chain")).toMatchObject({ tax_id: oldG, state: "done", batch: first.id, legal_name: `LEGAL ${oldG}` });
      await revert(first.id);
      expect(await party("Chain")).toMatchObject({ tax_id: null, state: null, legal_name: null });
    });

    it("keeps none of the old GSTIN's details when the job saves them between the commit's read and its write", async () => {
      const [oldG, newG] = gstins(2);
      allowed = 0;
      const first = await dryRun([[name("Window"), "Vendor", oldG]]);
      await commit(first.id);
      const second = await dryRun([[name("Window"), "Vendor", newG]]);
      allowed = Infinity;
      // apply runs after the commit has read the parties and before it writes them.
      const adapter = app.get(PartyImportAdapter);
      const apply = adapter.apply.bind(adapter);
      const saved: unknown[] = [];
      const spy = vi.spyOn(adapter, "apply").mockImplementationOnce(async (...args) => {
        await fetcher.runTenant(tenantId);
        saved.push(await party("Window"));
        return apply(...args);
      });
      try {
        await commit(second.id);
      } finally {
        spy.mockRestore();
      }
      expect(saved).toEqual([expect.objectContaining({ state: "done", legal_name: `LEGAL ${oldG}` })]);
      expect(await party("Window")).toMatchObject({ tax_id: newG, state: "pending", legal_name: null, address: null });
      await drainJobs(app);
      expect(await party("Window")).toMatchObject({ tax_id: newG, state: "done", legal_name: `LEGAL ${newG}` });
    });

    it("keeps none of the new GSTIN's details when the job answers while the revert runs", async () => {
      const [g] = gstins(1);
      await importRows([[name("Undo"), "Vendor", null]]);
      allowed = 0;
      const { id } = await dryRun([[name("Undo"), "Vendor", g]]);
      await commit(id);
      allowed = Infinity;
      // The job holds the party and waits for the provider, which answers only once the revert has read the party.
      let answer!: () => void;
      const answered = new Promise<void>((r) => (answer = r));
      let asked!: () => void;
      const asking = new Promise<void>((r) => (asked = r));
      during.set(g, async () => {
        asked();
        await answered;
      });
      const job = fetcher.runTenant(tenantId);
      await asking;
      const adapter = app.get(PartyImportAdapter);
      const original = adapter.revert.bind(adapter);
      let writes = 0;
      const spy = vi.spyOn(adapter, "revert").mockImplementationOnce((scope, tx, records) => {
        const slow = new Proxy(tx, {
          get(target, key) {
            const value = Reflect.get(target, key) as unknown;
            if (key !== "update") return typeof value === "function" ? (value as (...a: unknown[]) => unknown).bind(target) : value;
            // The revert's write: the job's answer comes first and has time to be saved, if nothing holds it back.
            return (table: Parameters<typeof tx.update>[0]) => ({
              set: (values: never) => ({
                where: async (where: never) => {
                  writes++;
                  answer();
                  await new Promise((r) => setTimeout(r, 500));
                  return target.update(table).set(values).where(where);
                },
              }),
            });
          },
        });
        return original(scope, slow, records);
      });
      try {
        await revert(id);
      } finally {
        answer();
        spy.mockRestore();
        await job;
      }
      expect(writes).toBe(1);
      expect(await party("Undo")).toMatchObject({ tax_id: null, state: null, legal_name: null, address: null });
    });

    it("keeps the details of a party whose tax id differs only in case or spacing", async () => {
      await importRows([[name("Pan"), "Vendor", "aapfu 0939f"]]);
      await db.query(`update parties set legal_name = 'Typed Legal Ltd' where tenant_id = $1 and name = $2`, [tenantId, name("Pan")]);
      const { id } = await importRows([[name("Pan"), "Vendor", "AAPFU0939F"]]);
      expect(await party("Pan")).toMatchObject({ tax_id: "AAPFU0939F", legal_name: "Typed Legal Ltd" });
      await revert(id);
      expect(await party("Pan")).toMatchObject({ tax_id: "aapfu 0939f", legal_name: "Typed Legal Ltd" });
    });

    it("promises a fetch on a row only when this import queues one", async () => {
      const [done, waiting, fresh] = gstins(3);
      await importRows([[name("Told done"), "Vendor", done]]);
      allowed = 0;
      await commit((await dryRun([[name("Told waiting"), "Vendor", waiting]])).id);
      // Both parties change (their roles), and neither is queued by this import.
      const none = await dryRun([[name("Told done"), "Vendor, Subcontractor", done], [name("Told waiting"), "Vendor, Subcontractor", waiting]]);
      const said = await warningsOf(none.id);
      expect(said).not.toContain("after the import");
      expect(said).toContain("already waiting to be fetched for an earlier import");
      // A row that changes nothing is skipped, so it is promised nothing either.
      await db.query(`update parties set gst_lookup_state = null where tenant_id = $1 and name = $2`, [tenantId, name("Told done")]);
      expect(await warningsOf((await dryRun([[name("Told done"), "Vendor", done]])).id)).not.toContain("after the import");
      expect(await warningsOf((await dryRun([[name("Told fresh"), "Vendor", fresh]])).id)).toContain("They will be tried again after the import");
    });
  });
});
