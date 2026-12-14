import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addSystemRoles } from "./helpers";

/**
 * Schema of project imports (plan C2): a project import is tenant data, starts with no project, and owns the child
 * import batches it runs. Its child batches keep it from being deleted, and deleting the project removes both.
 */
describe("project imports schema", () => {
  let db: Client;
  const tenant = randomUUID();
  const identity = randomUUID();
  const membership = randomUUID();
  const project = randomUUID();

  const newImport = async (values: Record<string, unknown> = {}) => {
    const row = {
      tenant_id: tenant,
      membership_id: membership,
      created_by: identity,
      source_file_key: "imports/project.mpp",
      source_file_name: "project.mpp",
      source_file_size: 1024,
      source_reader: "converted_schedule",
      project_input: JSON.stringify({ code: "P1", name: "Tower block", vertical: "building" }),
      ...values,
    };
    const cols = Object.keys(row);
    const { rows } = await db.query(
      `insert into project_imports (${cols.join(", ")}) values (${cols.map((_, i) => `$${i + 1}`).join(", ")}) returning *`,
      Object.values(row),
    );
    return rows[0];
  };

  const newBatch = async (parentImportId: string) => {
    const { rows } = await db.query(
      `insert into import_batches (tenant_id, project_id, entity, identity_id, membership_id, file_name, file_key, file_size, reader, parent_import_id)
       values ($1, $2, 'location_node', $3, $4, 'locations.json', 'imports/locations.json', 10, 'table_json', $5) returning *`,
      [tenant, project, identity, membership, parentImportId],
    );
    return rows[0];
  };

  beforeAll(async () => {
    db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    await db.query(`insert into tenants (id, code, name) values ($1, $2, 'Import Co')`, [tenant, `imp-${tenant.slice(0, 8)}`]);
    await addSystemRoles(db, tenant);
    await db.query(`insert into identities (id, home_tenant_id, email, name) values ($1, $2, $3, 'Planner')`, [identity, tenant, `planner-${tenant}@t.test`]);
    await db.query(`insert into memberships (id, tenant_id, identity_id, role) values ($1, $2, $3, 'admin')`, [membership, tenant, identity]);
    await db.query(`insert into projects (id, tenant_id, code, name, vertical) values ($1, $2, 'P1', 'Tower block', 'building')`, [project, tenant]);
  });

  afterAll(async () => {
    await db?.end();
  });

  it("starts as uploaded, with no project yet and empty results", async () => {
    const row = await newImport();
    expect(row.status).toBe("uploaded");
    expect(row.project_id).toBeNull();
    expect(row.converted_file_key).toBeNull();
    expect(row.schedule_project_key).toBeNull();
    expect(row.outline_roles).toEqual({});
    expect(row.calendar).toBeNull();
    expect(row.summary).toEqual({});
    expect(row.error).toBeNull();
    expect(row.project_input).toEqual({ code: "P1", name: "Tower block", vertical: "building" });
    expect(row.created_at).toBeInstanceOf(Date);
    expect(row.updated_at).toBeInstanceOf(Date);
    expect(row.committed_at).toBeNull();
    expect(row.reverted_at).toBeNull();
  });

  it("accepts only the known statuses", async () => {
    for (const status of ["uploaded", "previewed", "committing", "committed", "reverted", "failed"]) {
      expect((await newImport({ status })).status).toBe(status);
    }
    await expect(newImport({ status: "validated" })).rejects.toThrow(/project_imports_status/);
  });

  it("belongs to a tenant", async () => {
    await expect(newImport({ tenant_id: null })).rejects.toThrow(/null value in column "tenant_id"/);
    await expect(newImport({ tenant_id: randomUUID() })).rejects.toThrow(/project_imports_tenant_id_tenants_id_fk/);
  });

  it("links child import batches, which keep the project import from being deleted", async () => {
    const imp = await newImport({ project_id: project, status: "committed" });
    const batch = await newBatch(imp.id);
    expect(batch.parent_import_id).toBe(imp.id);
    await expect(db.query(`delete from project_imports where id = $1`, [imp.id])).rejects.toThrow(/import_batches_parent_import_id_project_imports_id_fk/);
    await expect(newBatch(randomUUID())).rejects.toThrow(/import_batches_parent_import_id_project_imports_id_fk/);
  });

  it("keeps a schedule file's Activity ID, unique in the project, and its activity codes and UDFs on each activity", async () => {
    const activity = (wbs: string, values: Record<string, unknown> = {}) => {
      const row = { tenant_id: tenant, project_id: project, wbs, name: wbs, ...values };
      const cols = Object.keys(row);
      return db
        .query(`insert into activities (${cols.join(", ")}) values (${cols.map((_, i) => `$${i + 1}`).join(", ")}) returning *`, Object.values(row))
        .then((r) => r.rows[0]);
    };
    const plain = await activity("X.1");
    expect(plain.source_activity_id).toBeNull();
    expect(plain.source_fields).toBeNull();

    const fields = { codes: { Tower: "A", Trade: "Civil" }, udfs: { "Pour no": 3, Remarks: "night pour" } };
    const p6 = await activity("1.2", { source_activity_id: "A1010", source_fields: JSON.stringify(fields) });
    expect(p6.source_activity_id).toBe("A1010");
    expect(p6.source_fields).toEqual(fields);

    // Many P6 activities share their WBS node's code; the Activity ID tells them apart, once per project.
    await activity("1.2.1", { source_activity_id: "A1020" });
    await activity("1.2.2");
    await activity("1.2.3");
    await expect(activity("1.2.4", { source_activity_id: "A1010" })).rejects.toThrow(/activities_project_source_activity_id/);
  });

  it("goes away with its project, together with its child batches", async () => {
    const imp = await newImport({ project_id: project, status: "committed" });
    const batch = await newBatch(imp.id);
    await db.query(`delete from projects where id = $1`, [project]);
    expect((await db.query(`select 1 from project_imports where id = $1`, [imp.id])).rowCount).toBe(0);
    expect((await db.query(`select 1 from import_batches where id = $1`, [batch.id])).rowCount).toBe(0);
    // Imports that never reached a project stay.
    expect((await db.query(`select 1 from project_imports where tenant_id = $1 and project_id is null`, [tenant])).rowCount).toBeGreaterThan(0);
  });
});
