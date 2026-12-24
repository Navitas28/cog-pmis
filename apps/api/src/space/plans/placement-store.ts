import type { PlanTransform } from "@pmis/shared";
import { sql } from "drizzle-orm";
import type { Db } from "../../common/db.module";
import type { RequestContext } from "../../common/request-context";

/** The reads and writes of a placement shared by placing a plan and building from a drawing. */
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

export interface PlacementValues {
  fileId: string;
  versionId: string;
  columnNodeId: string;
  metresPerUnit: number;
  clip: number[] | null;
  references: { name: string; drawing: [number, number] }[];
  transform: PlanTransform;
}

/** The finished upload of a design file of this project, with the state of its derivation. */
export async function findDrawing(tx: Tx, tenantId: string, projectId: string, d: { fileId: string; versionId: string }) {
  return (await tx.execute(sql`
    select v.file_name, x.status as derivation
    from design_versions v
    join design_files f on f.id = v.file_id and f.tenant_id = v.tenant_id
    left join design_derivations x on x.version_id = v.id and x.tenant_id = v.tenant_id
    where v.id = ${d.versionId} and v.file_id = ${d.fileId} and v.tenant_id = ${tenantId} and f.project_id = ${projectId} and v.ready
  `)).rows[0] as { file_name: string; derivation: string | null } | undefined;
}

/** Places a drawing on one column, or replaces where it was placed there before; returns the placement's id. */
export async function upsertPlacement(tx: Tx, ctx: RequestContext, projectId: string, p: PlacementValues): Promise<string> {
  const saved = (await tx.execute(sql`
    insert into model_placements (tenant_id, project_id, kind, file_id, version_id, column_node_id, metres_per_unit, clip, "references", transform, created_by)
    values (${ctx.tenantId}, ${projectId}, 'plan', ${p.fileId}, ${p.versionId}, ${p.columnNodeId}, ${p.metresPerUnit}, ${p.clip ? JSON.stringify(p.clip) : null}::jsonb, ${JSON.stringify(p.references)}::jsonb, ${JSON.stringify(p.transform)}::jsonb, ${ctx.identityId})
    on conflict (file_id, column_node_id) do update set version_id = excluded.version_id, metres_per_unit = excluded.metres_per_unit, clip = excluded.clip,
      "references" = excluded."references", transform = excluded.transform, updated_at = now()
    returning id
  `)).rows[0] as { id: string };
  return saved.id;
}

/** Puts a placement on exactly these levels of its column; false, with nothing written, when one is not a level of it. */
export async function setPlacementLevels(tx: Tx, tenantId: string, projectId: string, levelType: string, placementId: string, columnNodeId: string, levelNodeIds: string[]): Promise<boolean> {
  const ids = [...new Set(levelNodeIds)];
  const found = (await tx.execute(sql`
    select l.id from location_nodes l join location_nodes c on c.id = ${columnNodeId} and c.tenant_id = l.tenant_id
    where l.tenant_id = ${tenantId} and l.project_id = ${projectId} and l.node_type = ${levelType} and l.path <@ c.path and l.id <> c.id
      and l.id in (${sql.join(ids.map((id) => sql`${id}`), sql`, `)})
  `)).rows;
  if (found.length !== ids.length) return false;
  await tx.execute(sql`delete from model_placement_levels where placement_id = ${placementId} and tenant_id = ${tenantId}`);
  for (const id of ids) await tx.execute(sql`insert into model_placement_levels (tenant_id, placement_id, level_node_id) values (${tenantId}, ${placementId}, ${id})`);
  return true;
}
