import { ConflictException } from "@nestjs/common";
import type { DesignEventKind, DesignNodeRef } from "@pmis/shared";
import { sql } from "drizzle-orm";
import type { Db } from "../common/db.module";
import type { RequestContext } from "../common/request-context";
import { designEvents } from "../db/schema";

export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

export async function isFrozen(db: Db | Tx, ctx: RequestContext, projectId: string) {
  const res = await db.execute(sql`select 1 from design_freezes where tenant_id = ${ctx.tenantId} and project_id = ${projectId} and reopened_at is null limit 1`);
  return res.rows.length > 0;
}

/** The project's design lock in shared mode, held to the end of the transaction. Taking it again in the same transaction costs nothing. */
export async function lockDesign(tx: Tx, projectId: string) {
  await tx.execute(sql`select pg_advisory_xact_lock_shared(hashtext(${`design:${projectId}`}))`);
}

/**
 * The design is frozen: nothing changes until it is reopened. Every writer takes the project's design lock in shared
 * mode first and `freeze` and `reopen` take it exclusively, so a freeze waits for changes in flight and sees them, and
 * a change that starts after a freeze sees the freeze. Transaction-level advisory locks are safe on the pooler (ADR 0024).
 */
export async function assertOpen(tx: Tx, ctx: RequestContext, projectId: string) {
  await lockDesign(tx, projectId);
  if (await isFrozen(tx, ctx, projectId)) throw new ConflictException("The design is frozen. Reopen it to change it.");
}

export async function designEvent(tx: Tx, ctx: RequestContext, fileId: string, version: number, kind: DesignEventKind, note: string | null) {
  await tx.insert(designEvents).values({ tenantId: ctx.tenantId, fileId, version, kind, note, actorId: ctx.identityId });
}

/** The locations a file is linked to, by name. */
export async function linkedNodes(db: Db | Tx, ctx: RequestContext, fileId: string): Promise<DesignNodeRef[]> {
  const r = await db.execute(sql`
    select n.id, n.name, n.code, n.node_type from design_file_nodes l join location_nodes n on n.id = l.node_id and n.tenant_id = l.tenant_id
    where l.tenant_id = ${ctx.tenantId} and l.file_id = ${fileId} order by n.name, n.code
  `);
  return (r.rows as Record<string, unknown>[]).map((n) => ({ id: String(n.id), name: String(n.name), code: String(n.code), nodeType: String(n.node_type) }));
}
