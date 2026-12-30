import { type INestApplication } from "@nestjs/common";
import { ADMIN_ROLE } from "@pmis/shared";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AuditService } from "../src/common/audit.service";
import { DB, type Db } from "../src/common/db.module";
import { type RequestContext, systemAccess } from "../src/common/request-context";
import { ProjectAccessService } from "../src/projects/project-access.service";
import { ProjectDeletionService } from "../src/projects/project-deletion.service";
import { StorageService } from "../src/storage/storage.service";
import { createTestApp, loginAs } from "./helpers";

type Agent = Awaited<ReturnType<typeof loginAs>>;

/** Deleting a project (ADR 0049): any project, for good, by an admin only. */
describe("deleting a project", () => {
  let app: INestApplication;
  let admin: Agent;
  let pm: Agent;
  let site: Agent;
  let other: Agent;
  let db: Client;
  const unique = Date.now().toString(36).toUpperCase();
  let n = 0;

  const newProject = async (agent: Agent = admin) => (await agent.post("/api/v1/projects").send({ code: `DEL-${unique}-${++n}`, name: `Delete ${n}`, vertical: "building" }).expect(201)).body as { id: string; code: string; tenantId: string };
  const exists = async (id: string) => (await db.query(`select 1 from projects where id = $1`, [id])).rowCount === 1;

  beforeAll(async () => {
    app = await createTestApp();
    admin = await loginAs(app, "admin@navkar.demo");
    pm = await loginAs(app, "pm@navkar.demo");
    site = await loginAs(app, "site@navkar.demo");
    other = await loginAs(app, "owner@otherco.demo");
    db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
  });
  afterAll(async () => {
    await db.query(`delete from projects where code like $1`, [`DEL-${unique}-%`]);
    await db.end();
    await app.close();
  });

  it("lets an admin delete it: gone from the list and its link, its files removed, audited, its code free again", async () => {
    const p = await newProject();
    await db.query(`insert into location_nodes (tenant_id, project_id, node_type, code, name, path) values ($1, $2, 'site', 'S1', 'Main site', 's1')`, [p.tenantId, p.id]);
    const storage = app.get(StorageService);
    const key = `${p.tenantId}/${p.id}/media/x/file.txt`;
    await storage.put(key, Buffer.from("x"), "text/plain");

    expect((await admin.get(`/api/v1/projects/${p.id}/deletion`).expect(200)).body).toEqual({ holds: ["1 location"] });
    await admin.delete(`/api/v1/projects/${p.id}`).expect(204);

    expect((await admin.get("/api/v1/projects").expect(200)).body.map((x: { id: string }) => x.id)).not.toContain(p.id);
    await admin.get(`/api/v1/projects/${p.id}`).expect(404);
    await admin.delete(`/api/v1/projects/${p.id}`).expect(404);
    expect(await storage.deletePrefix(`${p.tenantId}/${p.id}/`)).toBe(0);
    const audit = (await db.query(`select entity_type, actor_id, before from audit_log where entity_id = $1 and action = 'delete'`, [p.id])).rows;
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ entity_type: "project", before: { code: p.code, holds: ["1 location"] } });
    expect(audit[0].actor_id).toBeTruthy();
    await admin.post("/api/v1/projects").send({ code: p.code, name: "Again", vertical: "building" }).expect(201);
  });

  it("refuses everyone who is not an admin with a 403, a custom role with every settings right included", async () => {
    const p = await newProject(pm);
    for (const agent of [pm, site]) {
      await agent.delete(`/api/v1/projects/${p.id}`).expect(403);
      await agent.get(`/api/v1/projects/${p.id}/deletion`).expect(403);
    }
    const role = `del_${unique.toLowerCase()}`;
    const { rows } = await db.query(`select m.id, m.role from memberships m join identities i on i.id = m.identity_id where i.email = 'pm@navkar.demo'`);
    await db.query(`insert into roles (tenant_id, key, name, system, all_projects, permissions, fields) values ($1, $2, 'Almost admin', false, true, $3, '[]')`, [p.tenantId, role, JSON.stringify(systemAccess(ADMIN_ROLE).permissions)]);
    try {
      await db.query(`update memberships set role = $1 where id = $2`, [role, rows[0].id]);
      await pm.delete(`/api/v1/projects/${p.id}`).expect(403);
      await pm.get(`/api/v1/projects/${p.id}/deletion`).expect(403);
    } finally {
      await db.query(`update memberships set role = $1 where id = $2`, [rows[0].role, rows[0].id]);
      await db.query(`delete from roles where tenant_id = $1 and key = $2`, [p.tenantId, role]);
    }
    expect(await exists(p.id)).toBe(true);
  });

  it("never finds a project of another company", async () => {
    const p = await newProject();
    await other.delete(`/api/v1/projects/${p.id}`).expect(404);
    await other.get(`/api/v1/projects/${p.id}/deletion`).expect(404);
    expect(await exists(p.id)).toBe(true);
  });

  it("deletes an archived project, which refuses every other change", async () => {
    const p = await newProject();
    await db.query(`update projects set status = 'archived' where id = $1`, [p.id]);
    await admin.put(`/api/v1/projects/${p.id}/customer`).send({ newCustomerName: "Nobody" }).expect(409);
    await admin.delete(`/api/v1/projects/${p.id}`).expect(204);
    expect(await exists(p.id)).toBe(false);
  });

  it("refuses a project whose import is still being saved", async () => {
    const p = await newProject();
    await db.query(
      `insert into project_imports (tenant_id, project_id, status, created_by, membership_id, source_file_key, source_file_name, source_file_size, source_reader, project_input)
       select $1, $2, 'committing', m.identity_id, m.id, 'k', 'f.xml', 1, 'msproject', '{"code":"X","name":"X","vertical":"building"}' from memberships m where m.tenant_id = $1 limit 1`,
      [p.tenantId, p.id],
    );
    expect((await admin.delete(`/api/v1/projects/${p.id}`).expect(409)).body.message).toContain("still being imported");
    expect(await exists(p.id)).toBe(true);
  });

  it("refuses a project that has an import of its own still being saved", async () => {
    const p = await newProject();
    await db.query(
      `insert into import_batches (tenant_id, project_id, entity, status, file_key, file_name, file_size, identity_id, membership_id, reader)
       select $1, $2, 'activity', 'committing', 'k', 'f.xlsx', 1, m.identity_id, m.id, 'xlsx' from memberships m where m.tenant_id = $1 limit 1`,
      [p.tenantId, p.id],
    );
    expect((await admin.delete(`/api/v1/projects/${p.id}`).expect(409)).body.message).toContain("still being imported");
    expect(await exists(p.id)).toBe(true);
  });

  // The demo projects hold every kind of record (bills, orders, payments, closed periods, designs). They are deleted
  // inside a transaction that is rolled back, so later test files still find them.
  it.each(["WFR-01", "SH17-W"])("deletes the demo project %s with all its bills, orders, payments and progress, and nothing of other projects", async (code) => {
    const project = (await db.query(`select id, tenant_id from projects where code = $1`, [code])).rows[0] as { id: string; tenant_id: string };
    const actor = (await db.query(`select m.id, m.identity_id from memberships m where m.tenant_id = $1 and m.role = 'admin' limit 1`, [project.tenant_id])).rows[0] as { id: string; identity_id: string };
    const ctx: RequestContext = { tenantId: project.tenant_id, identityId: actor.identity_id, membershipId: actor.id, role: ADMIN_ROLE, source: "ui", access: systemAccess(ADMIN_ROLE) };
    const tables = (await db.query(`select table_name as t from information_schema.columns where table_schema = 'public' and column_name = 'project_id' order by 1`)).rows.map((r) => r.t as string);
    const removed: string[] = [];
    const storage = { deletePrefix: async (p: string) => (removed.push(p), 0) } as unknown as StorageService;
    const rollback = new Error("rollback");

    await expect(
      app.get<Db>(DB).transaction(async (tx) => {
        const t = tx as unknown as Db;
        const count = async (where: string) => Object.fromEntries(await Promise.all(tables.map(async (name) => [name, Number(((await t.execute(`select count(*)::int as n from "${name}" where project_id ${where} '${project.id}'`)).rows[0] as { n: number }).n)] as const)));
        const mine = await count("=");
        for (const name of ["running_bills", "progress_entries", "measurements", "periods", "cash_transactions"]) expect(mine[name], name).toBeGreaterThan(0);
        const others = await count("<>");
        await new ProjectDeletionService(t, new AuditService(t), new ProjectAccessService(t), storage).remove(ctx, project.id);
        expect(Object.entries(await count("=")).filter(([, left]) => left > 0)).toEqual([]);
        expect(await count("<>")).toEqual(others);
        throw rollback;
      }),
    ).rejects.toBe(rollback);

    expect(removed).toContain(`${project.tenant_id}/${project.id}/`);
    expect(await exists(project.id)).toBe(true);
  });
});
