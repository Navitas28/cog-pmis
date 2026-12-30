import { execSync } from "node:child_process";
import { Client } from "pg";
import { PgBoss } from "pg-boss";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb } from "../src/db/client";
import { deleteTenant, tenantDeleteInput, tenantSummary, tenantTablesInDeleteOrder } from "../src/db/offboarding";
import { StorageService } from "../src/storage/storage.service";
import { testDatabaseName } from "./test-database.mts";

/**
 * `npm run tenant:delete`, run through the function the script calls on a freshly seeded database of its own, so the
 * demo company the other tests use stays in place.
 */
describe("deleting a company from the command line", () => {
  const name = `${testDatabaseName()}_offboard`;
  const url = `postgres://pmis:pmis@localhost:5440/${name}`;
  const { db, pool } = createDb(url);
  const storage = new StorageService();
  const rows = async <T>(text: string, params: unknown[] = []) => (await pool.query(text, params)).rows as T[];
  const tenantOf = async (code: string) => (await rows<{ id: string }>(`select id from tenants where code = $1`, [code]))[0]!.id;
  /** Rows per company table for one company, tables with none left out. */
  const holdings = async (tenantId: string) => {
    const counts: Record<string, number> = {};
    for (const { table, column } of await tenantTablesInDeleteOrder(db)) {
      const [{ n }] = await rows<{ n: number }>(`select count(*)::int as n from "${table}" where "${column}" = $1`, [tenantId]);
      if (n) counts[table] = n;
    }
    return counts;
  };
  let navkar: string;
  let otherco: string;

  beforeAll(async () => {
    const admin = new Client({ connectionString: "postgres://pmis:pmis@localhost:5440/pmis" });
    await admin.connect();
    await admin.query(`drop database if exists "${name}" with (force)`);
    await admin.query(`create database "${name}"`);
    await admin.end();
    execSync("npx tsx src/db/migrate.ts && npx tsx src/db/seed/index.ts", { cwd: `${__dirname}/..`, env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
    navkar = await tenantOf("navkar");
    otherco = await tenantOf("otherco");
  });

  afterAll(async () => {
    await pool.end();
    const admin = new Client({ connectionString: "postgres://pmis:pmis@localhost:5440/pmis" });
    await admin.connect();
    await admin.query(`drop database if exists "${name}" with (force)`);
    await admin.end();
  });

  it("reads --code and --yes", () => {
    expect(tenantDeleteInput(["--code", " Navkar "])).toEqual({ code: "navkar", yes: false });
    expect(tenantDeleteInput(["--code", "navkar", "--yes"])).toEqual({ code: "navkar", yes: true });
    expect(() => tenantDeleteInput([])).toThrow("Usage: npm run tenant:delete");
  });

  it("refuses a code that is no company", async () => {
    await expect(tenantSummary(db, "nobody")).rejects.toThrow('there is no company with code "nobody"');
  });

  it("orders every table that holds company rows so each comes before the tables it references", async () => {
    const order = (await tenantTablesInDeleteOrder(db)).map((t) => t.table);
    expect(order).toContain("identities");
    expect(order).toContain("projects");
    expect(order).not.toContain("tenants");
    expect(order.indexOf("memberships")).toBeLessThan(order.indexOf("identities"));
    expect(order.indexOf("progress_entries")).toBeLessThan(order.indexOf("projects"));
    expect(order.indexOf("projects")).toBeLessThan(order.indexOf("parties"));
  });

  it("deletes the company's rows, people, sign-in records, jobs and files, and nothing of another company", async () => {
    const summary = await tenantSummary(db, "navkar");
    expect(summary).toMatchObject({ id: navkar, name: "Navkar Infra Builders", projects: 2 });
    expect(summary.people).toBeGreaterThan(3);
    const before = await holdings(navkar);
    // The seed stores sample design files and statutory approval documents too (ADR 0046); they are the company's files
    // like the two put below.
    const [{ n: seededFiles }] = await rows<{ n: string }>(
      `select (select count(*) from design_versions where tenant_id = $1 and ready) + (select count(*) from statutory_documents where tenant_id = $1) as n`,
      [navkar],
    );
    // The demo company fills most tables, so the deletion is tried on real data rather than an empty company.
    expect(Object.keys(before).length).toBeGreaterThan(30);
    const othercoBefore = await holdings(otherco);

    const [person] = await rows<{ phone: string; email: string }>(`select phone, email from identities where home_tenant_id = $1 and phone is not null order by email limit 1`, [navkar]);
    // Another person's phone, which keeps its sign-in records.
    const otherPerson = { phone: "+919800000999" };
    const [challenge] = await rows<{ id: string }>(
      `insert into otp_challenges (phone, ip, code_hash, sent, expires_at) values ($1, '127.0.0.1', 'x', true, now() + interval '5 minutes') returning id`,
      [person!.phone],
    );
    await pool.query(`insert into otp_challenges (phone, ip, code_hash, sent, expires_at) values ($1, '127.0.0.1', 'x', true, now() + interval '5 minutes')`, [otherPerson.phone]);
    await pool.query(`insert into login_failures (method, subject, ip) values ('password', $1, '127.0.0.1'), ('password', 'someone@else.test', '127.0.0.1')`, [person!.email]);

    const boss = new PgBoss({ connectionString: url });
    await boss.start();
    await boss.createQueue("offboarding-test");
    await boss.send("offboarding-test", { tenantId: navkar, batchId: "b1" });
    await boss.send("offboarding-test", { challengeId: challenge!.id, sealedCode: "x" });
    await boss.send("offboarding-test", { tenantId: otherco, batchId: "b2" });
    await boss.stop({ graceful: false });

    await storage.put(`${navkar}/project-a/media/m1/original.jpg`, Buffer.from("a"), "image/jpeg");
    await storage.put(`${navkar}/tenant/imports/b1/source.xlsx`, Buffer.from("b"), "application/octet-stream");
    await storage.put(`${otherco}/project-b/media/m2/original.jpg`, Buffer.from("c"), "image/jpeg");

    const done = await deleteTenant(db, "navkar", storage);

    expect(done.rows.tenants).toBe(1);
    expect(done.rows.identities).toBe(summary.people);
    expect(done.rows.projects).toBe(2);
    expect(done.rows.otp_challenges).toBe(1);
    expect(done.rows.login_failures).toBe(1);
    expect(done.jobs).toBe(2);
    expect(done.files).toBe(2 + Number(seededFiles));

    expect(await holdings(navkar)).toEqual({});
    expect(await rows(`select id from tenants where id = $1`, [navkar])).toEqual([]);
    expect(await rows(`select id from otp_challenges where phone = $1`, [person!.phone])).toEqual([]);
    expect(await rows(`select subject from login_failures order by subject`)).toEqual([{ subject: "someone@else.test" }]);
    expect((await rows<{ data: { tenantId: string } }>(`select data from pgboss.job where name = 'offboarding-test'`)).map((j) => j.data.tenantId)).toEqual([otherco]);
    expect(await storage.head(`${navkar}/project-a/media/m1/original.jpg`)).toBeNull();
    expect(await storage.head(`${navkar}/tenant/imports/b1/source.xlsx`)).toBeNull();

    expect(await holdings(otherco)).toEqual(othercoBefore);
    expect(await rows(`select count(*)::int as n from otp_challenges where phone = $1`, [otherPerson.phone])).toEqual([{ n: 1 }]);
    expect(await storage.head(`${otherco}/project-b/media/m2/original.jpg`)).not.toBeNull();
    await storage.deletePrefix(`${otherco}/`);
  });
});
