import { randomUUID } from "node:crypto";
import type { Client } from "pg";

/**
 * A model placement with the rows it needs (folder, file, version), made with SQL, so a test can play an imported
 * `dxf` shape: every shape that is not generated points at the placement it came from (node_shapes_provenance).
 */
export async function fakePlacement(db: Client, projectId: string, columnNodeId: string): Promise<string> {
  const tenantId = (await db.query<{ tenant_id: string }>(`select tenant_id from projects where id = $1`, [projectId])).rows[0]!.tenant_id;
  const folder = randomUUID();
  const file = randomUUID();
  const version = randomUUID();
  const placement = randomUUID();
  await db.query(`insert into design_folders (id, tenant_id, project_id, name) values ($1, $2, $3, 'Fixture')`, [folder, tenantId, projectId]);
  await db.query(`insert into design_files (id, tenant_id, project_id, folder_id, number, name) values ($1, $2, $3, $4, 9999, 'Fixture plan')`, [file, tenantId, projectId, folder]);
  await db.query(
    `insert into design_versions (id, tenant_id, file_id, version, ready, storage_key, file_name, mime_type, size_bytes) values ($1, $2, $3, 1, true, 'fixture', 'fixture.dxf', 'application/dxf', 1)`,
    [version, tenantId, file],
  );
  await db.query(
    `insert into model_placements (id, tenant_id, project_id, file_id, version_id, column_node_id, metres_per_unit, "references", transform) values ($1, $2, $3, $4, $5, $6, 1, '[]'::jsonb, '{"metresPerUnit":1,"rotation":0,"east":0,"north":0}'::jsonb)`,
    [placement, tenantId, projectId, file, version, columnNodeId],
  );
  return placement;
}
