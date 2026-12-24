import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import type { DesignFolder, DesignFolderInput } from "@pmis/shared";
import { and, eq, sql } from "drizzle-orm";
import { AuditService } from "../common/audit.service";
import { InjectDb, type Db } from "../common/db.module";
import { isUuid } from "../common/ids";
import type { RequestContext } from "../common/request-context";
import { designFolders } from "../db/schema";
import { ProjectAccessService } from "../projects/project-access.service";
import { assertOpen, type Tx } from "./design-common";

/** The folders design files are kept in, one level of sub-folders deep (domain model 16). */
@Injectable()
export class DesignFoldersService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly access: ProjectAccessService,
    private readonly audit: AuditService,
  ) {}

  /** The folder a file is put into; 404 when it is not one of this project's. */
  async folder(db: Db | Tx, ctx: RequestContext, projectId: string, id: string) {
    const [f] = isUuid(id) ? await db.select().from(designFolders).where(and(eq(designFolders.id, id), eq(designFolders.projectId, projectId), eq(designFolders.tenantId, ctx.tenantId))) : [];
    if (!f) throw new NotFoundException("Folder not found");
    return f;
  }

  async createFolder(ctx: RequestContext, projectId: string, input: DesignFolderInput): Promise<DesignFolder> {
    await this.access.get(ctx, projectId);
    return this.db.transaction(async (tx) => {
      await assertOpen(tx, ctx, projectId);
      if (input.parentId) {
        const parent = await this.folder(tx, ctx, projectId, input.parentId);
        if (parent.parentId) throw new BadRequestException("A sub-folder cannot hold another folder");
      }
      await this.assertNameFree(tx, ctx, projectId, input.parentId ?? null, input.name);
      const max = await tx.execute(sql`select coalesce(max(position), 0)::int as n from design_folders where tenant_id = ${ctx.tenantId} and project_id = ${projectId}`);
      const [row] = await tx
        .insert(designFolders)
        .values({ tenantId: ctx.tenantId, projectId, parentId: input.parentId ?? null, name: input.name, position: Number(max.rows[0]!.n) + 1, createdBy: ctx.identityId })
        .returning();
      await this.audit.record(ctx, { action: "create_design_folder", entityType: "design_folder", entityId: row!.id, after: input }, tx);
      return { id: row!.id, name: row!.name, parentId: row!.parentId, position: row!.position };
    });
  }

  async renameFolder(ctx: RequestContext, projectId: string, id: string, name: string): Promise<DesignFolder> {
    await this.access.get(ctx, projectId);
    return this.db.transaction(async (tx) => {
      await assertOpen(tx, ctx, projectId);
      const folder = await this.folder(tx, ctx, projectId, id);
      await this.assertNameFree(tx, ctx, projectId, folder.parentId, name, folder.id);
      const [row] = await tx.update(designFolders).set({ name }).where(and(eq(designFolders.id, id), eq(designFolders.tenantId, ctx.tenantId))).returning();
      await this.audit.record(ctx, { action: "rename_design_folder", entityType: "design_folder", entityId: id, before: { name: folder.name }, after: { name } }, tx);
      return { id: row!.id, name: row!.name, parentId: row!.parentId, position: row!.position };
    });
  }

  async deleteFolder(ctx: RequestContext, projectId: string, id: string) {
    await this.access.get(ctx, projectId);
    await this.db.transaction(async (tx) => {
      await assertOpen(tx, ctx, projectId);
      const folder = await this.folder(tx, ctx, projectId, id);
      const inside = await tx.execute(sql`
        select (select count(*) from design_files where tenant_id = ${ctx.tenantId} and folder_id = ${id}) as files,
               (select count(*) from design_folders where tenant_id = ${ctx.tenantId} and parent_id = ${id}) as folders
      `);
      const { files, folders } = inside.rows[0] as { files: string; folders: string };
      if (Number(files) || Number(folders)) throw new ConflictException("Only an empty folder can be deleted. Move or delete what is in it first.");
      await tx.delete(designFolders).where(and(eq(designFolders.id, id), eq(designFolders.tenantId, ctx.tenantId)));
      await this.audit.record(ctx, { action: "delete_design_folder", entityType: "design_folder", entityId: id, before: folder }, tx);
    });
  }

  private async assertNameFree(tx: Tx, ctx: RequestContext, projectId: string, parentId: string | null, name: string, exceptId?: string) {
    const res = await tx.execute(sql`
      select 1 from design_folders where tenant_id = ${ctx.tenantId} and project_id = ${projectId}
        and parent_id is not distinct from ${parentId}::uuid and lower(name) = lower(${name}) ${exceptId ? sql`and id <> ${exceptId}` : sql``} limit 1
    `);
    if (res.rows.length) throw new ConflictException(`There is already a folder called "${name}" here`);
  }
}
