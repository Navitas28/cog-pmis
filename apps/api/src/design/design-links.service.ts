import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import { designCode, type DesignNodeFile, type DesignStatus } from "@pmis/shared";
import { and, eq, sql } from "drizzle-orm";
import { AuditService } from "../common/audit.service";
import { InjectDb, type Db } from "../common/db.module";
import { isUuid } from "../common/ids";
import type { RequestContext } from "../common/request-context";
import { designFiles } from "../db/schema";
import { ProjectAccessService } from "../projects/project-access.service";
import { designEvent, linkedNodes } from "./design-common";

/** Which locations a design file is linked to, and which files a location shows. */
@Injectable()
export class DesignLinksService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly access: ProjectAccessService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Replaces the locations a file is linked to (plan slice 4). Needs `design` edit and is allowed while the design is
   * frozen: a link is not an upload, decision, move or delete. Every location added or removed is a history row.
   */
  async setNodes(ctx: RequestContext, projectId: string, fileId: string, nodeIds: string[]): Promise<void> {
    await this.access.get(ctx, projectId);
    const [file] = isUuid(fileId) ? await this.db.select({ id: designFiles.id }).from(designFiles).where(and(eq(designFiles.id, fileId), eq(designFiles.projectId, projectId), eq(designFiles.tenantId, ctx.tenantId))) : [];
    if (!file) throw new NotFoundException("Not found");
    const wanted = [...new Set(nodeIds)];
    if (wanted.some((id) => !isUuid(id))) throw new BadRequestException("Unknown location");
    await this.db.transaction(async (tx) => {
      await tx.execute(sql`select 1 from design_files where id = ${fileId} and tenant_id = ${ctx.tenantId} for update`);
      const found = wanted.length
        ? ((await tx.execute(sql`select id, name from location_nodes where tenant_id = ${ctx.tenantId} and project_id = ${projectId} and id in (${sql.join(wanted.map((id) => sql`${id}`), sql`, `)})`)).rows as { id: string; name: string }[])
        : [];
      if (found.length !== wanted.length) throw new BadRequestException("Unknown location");
      const before = await linkedNodes(tx, ctx, fileId);
      const had = new Set(before.map((n) => n.id));
      const want = new Set(wanted);
      const added = found.filter((n) => !had.has(n.id));
      const removed = before.filter((n) => !want.has(n.id));
      for (const n of removed) await tx.execute(sql`delete from design_file_nodes where file_id = ${fileId} and node_id = ${n.id} and tenant_id = ${ctx.tenantId}`);
      for (const n of added) await tx.execute(sql`insert into design_file_nodes (tenant_id, file_id, node_id, created_by) values (${ctx.tenantId}, ${fileId}, ${n.id}, ${ctx.identityId})`);
      if (!added.length && !removed.length) return;
      const latest = (await tx.execute(sql`select coalesce(max(version), 1)::int as n from design_versions where tenant_id = ${ctx.tenantId} and file_id = ${fileId} and ready`)).rows[0] as { n: number };
      for (const n of added) await designEvent(tx, ctx, fileId, latest.n, "linked", n.name);
      for (const n of removed) await designEvent(tx, ctx, fileId, latest.n, "unlinked", n.name);
      await this.audit.record(ctx, { action: "link_design_file", entityType: "design_file", entityId: fileId, after: { added: added.map((n) => n.id), removed: removed.map((n) => n.id) } }, tx);
    });
  }

  /** The files linked to a location or to anything below it, newest numbers last: what the Drawings tab lists. */
  async filesAtNode(ctx: RequestContext, projectId: string, nodeId: string): Promise<DesignNodeFile[]> {
    await this.access.get(ctx, projectId);
    if (!isUuid(nodeId)) throw new NotFoundException("Not found");
    const res = await this.db.execute(sql`
      select f.id, f.number, f.name, v.id as version_id, v.version, v.status, v.file_name,
             exists (select 1 from design_artifacts da where da.version_id = v.id and da.tenant_id = v.tenant_id and da.kind = 'thumbnail') as has_thumb,
             n.id as node_id, n.name as node_name, n.code as node_code, n.node_type
      from location_nodes root
      join location_nodes n on n.tenant_id = root.tenant_id and n.project_id = root.project_id and n.path <@ root.path
      join design_file_nodes l on l.node_id = n.id and l.tenant_id = n.tenant_id
      join design_files f on f.id = l.file_id and f.tenant_id = l.tenant_id and f.project_id = root.project_id
      join design_versions v on v.file_id = f.id and v.tenant_id = f.tenant_id and v.ready
        and v.version = (select max(x.version) from design_versions x where x.file_id = f.id and x.tenant_id = f.tenant_id and x.ready)
      where root.id = ${nodeId} and root.tenant_id = ${ctx.tenantId} and root.project_id = ${projectId}
      order by f.number, n.name
    `);
    const out = new Map<string, DesignNodeFile>();
    for (const r of res.rows as Record<string, unknown>[]) {
      const ref = { id: String(r.node_id), name: String(r.node_name), code: String(r.node_code), nodeType: String(r.node_type) };
      const have = out.get(String(r.id));
      if (have) have.linkedTo.push(ref);
      else
        out.set(String(r.id), {
          id: String(r.id),
          number: Number(r.number),
          code: designCode(Number(r.number)),
          name: String(r.name),
          status: r.status as DesignStatus,
          latestVersionId: String(r.version_id),
          fileName: String(r.file_name),
          hasThumbnail: Boolean(r.has_thumb),
          linkedTo: [ref],
        });
    }
    return [...out.values()];
  }
}
