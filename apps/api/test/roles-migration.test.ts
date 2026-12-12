import { readFileSync } from "node:fs";
import path from "node:path";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { systemRoleRows } from "../src/roles/access";
import { testDatabaseName } from "./test-database.mts";

/**
 * The roles migration (backlog E2, ADR 0019) on data from before it: every existing tenant gets the three system roles
 * exactly as the code defines them, memberships and approval steps then refer to roles, and running bill approval
 * titles lose their amounts. Runs the real migration files on a scratch database; the system roles are compared after
 * the later migrations that grant them new actions.
 */
const DRIZZLE = path.join(__dirname, "../drizzle");
const journal = JSON.parse(readFileSync(path.join(DRIZZLE, "meta/_journal.json"), "utf8")) as { entries: { tag: string }[] };
const rolesAt = journal.entries.findIndex((e) => e.tag.endsWith("_roles"));
const name = `${testDatabaseName()}_roles_migration`;
const url = (db: string) => `postgres://pmis:pmis@localhost:5440/${db}`;

async function run(db: Client, tags: string[]) {
  for (const tag of tags) {
    for (const stmt of readFileSync(path.join(DRIZZLE, `${tag}.sql`), "utf8").split("--> statement-breakpoint")) {
      if (stmt.trim()) await db.query(stmt);
    }
  }
}

describe("roles migration", () => {
  let db: Client;
  const ids = {
    tenantA: "00000000-0000-4000-8000-000000000001",
    tenantB: "00000000-0000-4000-8000-000000000002",
    person: "00000000-0000-4000-8000-000000000011",
    project: "00000000-0000-4000-8000-000000000021",
    request: "00000000-0000-4000-8000-000000000031",
  };

  beforeAll(async () => {
    expect(rolesAt).toBeGreaterThan(0);
    const admin = new Client({ connectionString: url("pmis") });
    await admin.connect();
    await admin.query(`drop database if exists "${name}" with (force)`);
    await admin.query(`create database "${name}"`);
    await admin.end();
    db = new Client({ connectionString: url(name) });
    await db.connect();
    await db.query(`create schema if not exists extensions; create extension if not exists postgis with schema extensions; create extension if not exists ltree with schema extensions; set search_path to "$user", public, extensions`);
    await run(db, journal.entries.slice(0, rolesAt).map((e) => e.tag));

    await db.query(`insert into tenants (id, code, name) values ($1, 'a', 'A'), ($2, 'b', 'B')`, [ids.tenantA, ids.tenantB]);
    await db.query(`insert into identities (id, home_tenant_id, email, name) values ($1, $2, 'pm@a', 'PM')`, [ids.person, ids.tenantA]);
    await db.query(`insert into memberships (tenant_id, identity_id, role) values ($1, $2, 'project_manager')`, [ids.tenantA, ids.person]);
    await db.query(`insert into projects (id, tenant_id, code, name, vertical) values ($1, $2, 'P', 'P', 'building')`, [ids.project, ids.tenantA]);
    await db.query(
      `insert into approval_requests (id, tenant_id, project_id, record_type, record_id, title, amount, status, submitted_by) values ($1, $2, $3, 'running_bill', $3, 'Running bill 2: claim of 1250000.50', 1250000.50, 'pending', $4)`,
      [ids.request, ids.tenantA, ids.project, ids.person],
    );
    await db.query(`insert into approval_steps (tenant_id, request_id, position, name, approver_role, status) values ($1, $2, 1, 'Project manager', 'project_manager', 'pending')`, [ids.tenantA, ids.request]);
    await db.query(`insert into tasks (tenant_id, project_id, title, assignee_id, entity_type, entity_id) values ($1, $2, 'Approve: Running bill 2: claim of 1250000.50 - step 1 of 2, PM', $3, 'approval_request', $4)`, [
      ids.tenantA,
      ids.project,
      ids.person,
      ids.request,
    ]);
    // The roles migration and every one after it, so later grants to system roles (0029 export actions) count too.
    await run(db, journal.entries.slice(rolesAt).map((e) => e.tag));
  });

  afterAll(async () => {
    await db.end();
    const admin = new Client({ connectionString: url("pmis") });
    await admin.connect();
    await admin.query(`drop database if exists "${name}" with (force)`);
    await admin.end();
  });

  it("gives every existing tenant the three system roles as the code defines them", async () => {
    for (const tenant of [ids.tenantA, ids.tenantB]) {
      const rows = (await db.query(`select key, system, all_projects, permissions, fields, name from roles where tenant_id = $1 order by key`, [tenant])).rows;
      const expected = systemRoleRows(tenant)
        .map((r) => ({ key: r.key, system: true, all_projects: r.allProjects, permissions: r.permissions, fields: r.fields, name: null }))
        .sort((x, y) => x.key.localeCompare(y.key));
      expect(rows).toEqual(expected);
    }
  });

  it("makes memberships and approval steps refer to a role of their own tenant", async () => {
    await expect(db.query(`update memberships set role = 'nobody' where identity_id = $1`, [ids.person])).rejects.toThrow(/memberships_role_fk/);
    await expect(db.query(`update approval_steps set approver_role = 'nobody' where request_id = $1`, [ids.request])).rejects.toThrow(/approval_steps_role_fk/);
  });

  it("takes amounts out of running bill approval titles and their tasks", async () => {
    expect((await db.query(`select title from approval_requests where id = $1`, [ids.request])).rows[0].title).toBe("Running bill 2");
    expect((await db.query(`select title from tasks where entity_id = $1`, [ids.request])).rows[0].title).toBe("Approve: Running bill 2 - step 1 of 2, PM");
  });
});
