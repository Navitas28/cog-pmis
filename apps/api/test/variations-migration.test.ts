import { readFileSync } from "node:fs";
import path from "node:path";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testDatabaseName } from "./test-database.mts";

/**
 * The variations migration (backlog C2, ADR 0012) on data from before it: existing values become original values, and
 * items that were edited after confirmation (status change_requested) get their confirmed values back, with the edits
 * kept as a draft variation. Runs the real migration files on a scratch database.
 */
const DRIZZLE = path.join(__dirname, "../drizzle");
const journal = JSON.parse(readFileSync(path.join(DRIZZLE, "meta/_journal.json"), "utf8")) as { entries: { tag: string }[] };
const firstVariations = journal.entries.findIndex((e) => e.tag.endsWith("_variations"));
const name = `${testDatabaseName()}_migration`;
const url = (db: string) => `postgres://pmis:pmis@localhost:5440/${db}`;

async function run(db: Client, tags: string[]) {
  for (const tag of tags) {
    for (const stmt of readFileSync(path.join(DRIZZLE, `${tag}.sql`), "utf8").split("--> statement-breakpoint")) {
      if (stmt.trim()) await db.query(stmt);
    }
  }
}

describe("variations migration", () => {
  let db: Client;
  const ids = {
    tenant: "00000000-0000-4000-8000-000000000001",
    project: "00000000-0000-4000-8000-000000000002",
    contract: "00000000-0000-4000-8000-000000000003",
    confirmed: "00000000-0000-4000-8000-000000000011",
    changed: "00000000-0000-4000-8000-000000000012",
    draft: "00000000-0000-4000-8000-000000000013",
    noHistory: "00000000-0000-4000-8000-000000000014",
    actor: "00000000-0000-4000-8000-000000000021",
  };

  beforeAll(async () => {
    expect(firstVariations).toBeGreaterThan(0);
    const admin = new Client({ connectionString: url("pmis") });
    await admin.connect();
    await admin.query(`drop database if exists "${name}" with (force)`);
    await admin.query(`create database "${name}"`);
    await admin.end();
    db = new Client({ connectionString: url(name) });
    await db.connect();
    await db.query(`create schema if not exists extensions; create extension if not exists postgis with schema extensions; create extension if not exists ltree with schema extensions; set search_path to "$user", public, extensions`);
    await run(db, journal.entries.slice(0, firstVariations).map((e) => e.tag));

    await db.query(`insert into tenants (id, code, name) values ($1, 't', 'T')`, [ids.tenant]);
    await db.query(`insert into identities (id, home_tenant_id, email, name, password_hash) values ($1, $2, 'qs@t', 'QS', 'x')`, [ids.actor, ids.tenant]);
    await db.query(`insert into projects (id, tenant_id, code, name, vertical) values ($1, $2, 'P', 'P', 'building')`, [ids.project, ids.tenant]);
    await db.query(`insert into contracts (id, tenant_id, project_id, direction, code, name) values ($1, $2, $3, 'upstream', 'MAIN', 'Main')`, [ids.contract, ids.tenant, ids.project]);
    const item = (id: string, code: string, status: string, quantity: string, rate: string, sort: number) =>
      db.query(`insert into boq_items (id, tenant_id, project_id, contract_id, path, code, name, unit, quantity, rate, status, sort) values ($1, $2, $3, $4, $5, $6, $6, 'm3', $7, $8, $9, $10)`, [
        id,
        ids.tenant,
        ids.project,
        ids.contract,
        id.replace(/-/g, ""),
        code,
        quantity,
        rate,
        status,
        sort,
      ]);
    await item(ids.confirmed, "1", "confirmed", "100", "1000", 1);
    // Confirmed at 200 @ 500; edited to 260 @ 550 in two edits, which set change_requested.
    await item(ids.changed, "2", "change_requested", "260", "550", 2);
    await item(ids.draft, "3", "draft", "50", "70", 3);
    // change_requested with no audit trail (set by hand): its values stay.
    await item(ids.noHistory, "4", "change_requested", "10", "10", 4);
    const audit = (before: object, after: object, at: string) =>
      db.query(`insert into audit_log (tenant_id, actor_id, action, entity_type, entity_id, before, after, source, at) values ($1, $2, 'update', 'boq_item', $3, $4, $5, 'ui', $6)`, [
        ids.tenant,
        ids.actor,
        ids.changed,
        JSON.stringify(before),
        JSON.stringify(after),
        at,
      ]);
    await audit({ status: "confirmed", quantity: "200.0000", rate: "500.00" }, { status: "change_requested", quantity: "260.0000", rate: "500.00" }, "2026-10-01T10:00:00Z");
    await audit({ status: "change_requested", quantity: "260.0000", rate: "500.00" }, { status: "change_requested", quantity: "260.0000", rate: "550.00" }, "2026-10-02T10:00:00Z");

    await run(db, journal.entries.slice(firstVariations).map((e) => e.tag));
  });

  afterAll(async () => {
    await db?.end();
    const admin = new Client({ connectionString: url("pmis") });
    await admin.connect();
    await admin.query(`drop database if exists "${name}" with (force)`);
    await admin.end();
  });

  const itemRow = async (id: string) =>
    (await db.query(`select status, quantity::float8 as q, rate::float8 as r, original_quantity::float8 as oq, original_rate::float8 as orate from boq_items where id = $1`, [id])).rows[0];

  it("makes each confirmed item's quantity and rate its original values; draft items have none yet", async () => {
    expect(await itemRow(ids.confirmed)).toEqual({ status: "confirmed", q: 100, r: 1000, oq: 100, orate: 1000 });
    expect(await itemRow(ids.draft)).toEqual({ status: "draft", q: 50, r: 70, oq: null, orate: null });
  });

  it("restores a change-requested item to its confirmed values from the audit log", async () => {
    expect(await itemRow(ids.changed)).toEqual({ status: "confirmed", q: 200, r: 500, oq: 200, orate: 500 });
    expect(await itemRow(ids.noHistory)).toEqual({ status: "confirmed", q: 10, r: 10, oq: 10, orate: 10 });
  });

  it("keeps the overwritten edits as a draft variation, never applied", async () => {
    const v = (await db.query(`select id, number, status, source, created_by from variations where contract_id = $1`, [ids.contract])).rows;
    expect(v).toEqual([{ id: expect.any(String), number: 1, status: "draft", source: "migration", created_by: ids.actor }]);
    const lines = (
      await db.query(`select kind, boq_item_id, proposed_quantity::float8 as q, proposed_rate::float8 as r, status from variation_lines where variation_id = $1 order by sort`, [v[0].id])
    ).rows;
    expect(lines).toEqual([
      { kind: "quantity", boq_item_id: ids.changed, q: 60, r: null, status: "proposed" },
      { kind: "rate", boq_item_id: ids.changed, q: null, r: 550, status: "proposed" },
    ]);
  });
});
