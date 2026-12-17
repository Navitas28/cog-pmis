import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import {
  can,
  DESIGN_FILE_TYPES,
  designCode,
  type DesignEventKind,
  type DesignFileUpdateInput,
  designExtension,
  type DesignFolderInput,
  type DesignNewFileInput,
  type DesignNewVersionInput,
  type DesignStage,
  type DesignStatus,
} from "@pmis/shared";
import { randomUUID } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import { AuditService } from "../common/audit.service";
import { InjectDb, type Db } from "../common/db.module";
import { EntityRefs, memberName } from "../common/entity-refs";
import { isUuid } from "../common/ids";
import type { RequestContext } from "../common/request-context";
import { designEvents, designFiles, designFolders, designFreezes, designVersions } from "../db/schema";
import { ProjectAccessService } from "../projects/project-access.service";
import { designVersionKey, designVersionPrefix } from "../storage/keys";
import { StorageService } from "../storage/storage.service";
import { TasksService } from "../tasks/tasks.service";

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type FileRow = typeof designFiles.$inferSelect;
type VersionRow = typeof designVersions.$inferSelect;

/** Uploads not completed within this time are removed the next time someone uploads to the project. */
const PENDING_TTL_MS = 24 * 60 * 60 * 1000;

interface Named {
  id: string;
  name: string;
}

export interface DesignVersionView {
  id: string;
  version: number;
  status: DesignStatus;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  /** Shown in the browser (PDF and photos), rather than downloaded. */
  inline: boolean;
  note: string | null;
  uploadedBy: Named | null;
  uploadedAt: string;
  reviewedBy: Named | null;
  reviewedAt: string | null;
  decidedBy: Named | null;
  decidedAt: string | null;
  decisionNote: string | null;
}

/** What the caller may do with one file now, so screens offer only that. */
export interface DesignFileRights {
  newVersion: boolean;
  edit: boolean;
  delete: boolean;
  review: boolean;
  approve: boolean;
  reject: boolean;
  clientReject: boolean;
}

export interface DesignFileRow {
  id: string;
  number: number;
  code: string;
  name: string;
  fileType: string | null;
  folderId: string;
  /** The latest version's status. */
  status: DesignStatus;
  latest: DesignVersionView;
  /** Every version, newest first, the latest included. */
  versions: DesignVersionView[];
  rights: DesignFileRights;
}

export interface DesignFolderView {
  id: string;
  name: string;
  parentId: string | null;
  position: number;
}

export interface DesignOverview {
  stage: {
    status: DesignStage;
    frozenAt: string | null;
    frozenBy: Named | null;
    /** Freezes and reopenings, oldest first. */
    history: { kind: "frozen" | "reopened"; at: string; by: string | null; note: string | null }[];
    /** Why the design cannot be frozen now, or null when it can. */
    blockedBecause: string | null;
  };
  counts: Record<DesignStatus, number>;
  folders: DesignFolderView[];
  files: DesignFileRow[];
  rights: { upload: boolean; folders: boolean; freeze: boolean; reopen: boolean };
}

export interface DesignFileDetail extends DesignFileRow {
  folderName: string;
  events: { id: string; kind: DesignEventKind; version: number; note: string | null; actorName: string | null; createdAt: string }[];
}

const iso = (v: unknown) => (v === null || v === undefined ? null : new Date(v as string).toISOString());
const named = (id: unknown, name: unknown): Named | null => (id ? { id: String(id), name: String(name) } : null);
const DECIDABLE: DesignStatus[] = ["draft", "reviewed"];

/**
 * Design files (domain model 16, ADR 0035). A file is a chain of versions; each version is draft, then optionally
 * reviewed, then approved or rejected, and an approved one can be rejected by the customer. Approving needs someone
 * other than the uploader. When every file's latest version is approved the design can be frozen.
 */
@Injectable()
export class DesignService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly access: ProjectAccessService,
    private readonly audit: AuditService,
    private readonly refs: EntityRefs,
    private readonly tasks: TasksService,
    private readonly storage: StorageService,
  ) {}

  // ---------- Reading ----------

  async overview(ctx: RequestContext, projectId: string): Promise<DesignOverview> {
    await this.access.get(ctx, projectId);
    const [folders, files, freezes] = await Promise.all([this.folderRows(ctx, projectId), this.fileRows(ctx, projectId), this.freezeRows(ctx, projectId)]);
    const current = freezes.find((f) => !f.reopenedAt) ?? null;
    const counts = Object.fromEntries((["draft", "reviewed", "approved", "rejected", "client_rejected"] as const).map((s) => [s, files.filter((f) => f.status === s).length])) as Record<DesignStatus, number>;
    const frozen = Boolean(current);
    return {
      stage: {
        status: frozen ? "frozen" : files.length ? "in_review" : "pending",
        frozenAt: iso(current?.frozenAt),
        frozenBy: current ? named(current.frozenBy, current.frozenByName) : null,
        history: freezes.flatMap((f) => [
          { kind: "frozen" as const, at: iso(f.frozenAt)!, by: f.frozenByName ?? null, note: f.note ?? null },
          ...(f.reopenedAt ? [{ kind: "reopened" as const, at: iso(f.reopenedAt)!, by: f.reopenedByName ?? null, note: f.reopenNote ?? null }] : []),
        ]),
        blockedBecause: frozen ? "Already frozen" : freezeBlock(files),
      },
      counts,
      folders,
      files: files.map((f) => ({ ...f, rights: this.rights(ctx, f, frozen) })),
      rights: {
        upload: !frozen && can(ctx.access, "design", "create"),
        folders: !frozen && can(ctx.access, "design", "edit"),
        freeze: !frozen && can(ctx.access, "design_freeze", "edit"),
        reopen: frozen && can(ctx.access, "design_freeze", "edit"),
      },
    };
  }

  async file(ctx: RequestContext, projectId: string, id: string): Promise<DesignFileDetail> {
    await this.access.get(ctx, projectId);
    const row = await this.find(ctx, projectId, id);
    const [[file], frozen, events, folder] = await Promise.all([
      this.fileRows(ctx, projectId, row.id),
      this.isFrozen(this.db, ctx, projectId),
      this.db.execute(sql`
        select e.id, e.kind, e.version, e.note, e.created_at, i.name as actor_name
        from design_events e left join identities i on i.id = e.actor_id
        where e.tenant_id = ${ctx.tenantId} and e.file_id = ${row.id}
        order by e.created_at, e.id
      `),
      this.db.select({ name: designFolders.name }).from(designFolders).where(and(eq(designFolders.id, row.folderId), eq(designFolders.tenantId, ctx.tenantId))),
    ]);
    if (!file) throw new NotFoundException("Not found");
    return {
      ...file,
      rights: this.rights(ctx, file, frozen),
      folderName: folder[0]?.name ?? "",
      events: (events.rows as Record<string, unknown>[]).map((e) => ({
        id: String(e.id),
        kind: e.kind as DesignEventKind,
        version: Number(e.version),
        note: (e.note as string) ?? null,
        actorName: (e.actor_name as string) ?? null,
        createdAt: iso(e.created_at)!,
      })),
    };
  }

  private async folderRows(ctx: RequestContext, projectId: string): Promise<DesignFolderView[]> {
    const rows = await this.db
      .select({ id: designFolders.id, name: designFolders.name, parentId: designFolders.parentId, position: designFolders.position })
      .from(designFolders)
      .where(and(eq(designFolders.tenantId, ctx.tenantId), eq(designFolders.projectId, projectId)))
      .orderBy(designFolders.position, designFolders.createdAt);
    return rows;
  }

  /** Files with at least one finished upload, each with every finished version, newest first. */
  private async fileRows(ctx: RequestContext, projectId: string, onlyId?: string): Promise<Omit<DesignFileRow, "rights">[]> {
    const res = await this.db.execute(sql`
      select f.id as file_id, f.number, f.name, f.file_type, f.folder_id,
             v.id, v.version, v.status, v.file_name, v.mime_type, v.size_bytes, v.note, v.uploaded_at, v.reviewed_at, v.decided_at, v.decision_note,
             v.uploaded_by, u.name as uploaded_by_name, v.reviewed_by, r.name as reviewed_by_name, v.decided_by, d.name as decided_by_name
      from design_files f
      join design_versions v on v.file_id = f.id and v.tenant_id = f.tenant_id and v.ready
      left join identities u on u.id = v.uploaded_by
      left join identities r on r.id = v.reviewed_by
      left join identities d on d.id = v.decided_by
      where f.tenant_id = ${ctx.tenantId} and f.project_id = ${projectId} ${onlyId ? sql`and f.id = ${onlyId}` : sql``}
      order by f.number, v.version desc
    `);
    const out = new Map<string, Omit<DesignFileRow, "rights">>();
    for (const r of res.rows as Record<string, unknown>[]) {
      const ext = designExtension(String(r.file_name));
      const version: DesignVersionView = {
        id: String(r.id),
        version: Number(r.version),
        status: r.status as DesignStatus,
        fileName: String(r.file_name),
        mimeType: String(r.mime_type),
        sizeBytes: Number(r.size_bytes),
        inline: Boolean(DESIGN_FILE_TYPES[ext]?.inline),
        note: (r.note as string) ?? null,
        uploadedBy: named(r.uploaded_by, r.uploaded_by_name),
        uploadedAt: iso(r.uploaded_at)!,
        reviewedBy: named(r.reviewed_by, r.reviewed_by_name),
        reviewedAt: iso(r.reviewed_at),
        decidedBy: named(r.decided_by, r.decided_by_name),
        decidedAt: iso(r.decided_at),
        decisionNote: (r.decision_note as string) ?? null,
      };
      const key = String(r.file_id);
      const have = out.get(key);
      if (have) have.versions.push(version);
      else
        out.set(key, {
          id: key,
          number: Number(r.number),
          code: designCode(Number(r.number)),
          name: String(r.name),
          fileType: (r.file_type as string) ?? null,
          folderId: String(r.folder_id),
          status: version.status,
          latest: version,
          versions: [version],
        });
    }
    return [...out.values()];
  }

  private async freezeRows(ctx: RequestContext, projectId: string) {
    const res = await this.db.execute(sql`
      select z.id, z.frozen_at, z.frozen_by, fb.name as frozen_by_name, z.note, z.reopened_at, rb.name as reopened_by_name, z.reopen_note
      from design_freezes z left join identities fb on fb.id = z.frozen_by left join identities rb on rb.id = z.reopened_by
      where z.tenant_id = ${ctx.tenantId} and z.project_id = ${projectId}
      order by z.frozen_at
    `);
    return (res.rows as Record<string, unknown>[]).map((r) => ({
      frozenAt: r.frozen_at as Date,
      frozenBy: r.frozen_by as string | null,
      frozenByName: r.frozen_by_name as string | null,
      note: r.note as string | null,
      reopenedAt: r.reopened_at as Date | null,
      reopenedByName: r.reopened_by_name as string | null,
      reopenNote: r.reopen_note as string | null,
    }));
  }

  private async isFrozen(db: Db | Tx, ctx: RequestContext, projectId: string) {
    const res = await db.execute(sql`select 1 from design_freezes where tenant_id = ${ctx.tenantId} and project_id = ${projectId} and reopened_at is null limit 1`);
    return res.rows.length > 0;
  }

  // ---------- Rights ----------

  /** Maker-checker: never the person who uploaded the version. */
  private rights(ctx: RequestContext, f: Omit<DesignFileRow, "rights">, frozen: boolean): DesignFileRights {
    const decidable = !frozen && DECIDABLE.includes(f.status) && f.latest.uploadedBy?.id !== ctx.identityId;
    return {
      newVersion: !frozen && can(ctx.access, "design", "create"),
      edit: !frozen && can(ctx.access, "design", "edit"),
      delete: !frozen && can(ctx.access, "design", "delete"),
      review: decidable && f.status === "draft" && can(ctx.access, "design", "approve"),
      approve: decidable && can(ctx.access, "design", "approve"),
      reject: decidable && can(ctx.access, "design", "reject"),
      clientReject: !frozen && f.status === "approved" && f.latest.uploadedBy?.id !== ctx.identityId && can(ctx.access, "design", "approve"),
    };
  }

  // ---------- Folders ----------

  async createFolder(ctx: RequestContext, projectId: string, input: DesignFolderInput): Promise<DesignFolderView> {
    await this.access.get(ctx, projectId);
    return this.db.transaction(async (tx) => {
      await this.assertOpen(tx, ctx, projectId);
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

  async renameFolder(ctx: RequestContext, projectId: string, id: string, name: string): Promise<DesignFolderView> {
    await this.access.get(ctx, projectId);
    return this.db.transaction(async (tx) => {
      await this.assertOpen(tx, ctx, projectId);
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
      await this.assertOpen(tx, ctx, projectId);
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

  // ---------- Uploading ----------

  /** Step 1 of a new file: records it with its first version (not finished) and returns the upload link. */
  async startFile(ctx: RequestContext, projectId: string, input: DesignNewFileInput) {
    await this.access.get(ctx, projectId);
    const created = await this.db.transaction(async (tx) => {
      await this.assertOpen(tx, ctx, projectId);
      await this.folder(tx, ctx, projectId, input.folderId);
      await this.sweep(tx, ctx, projectId);
      // One uploader at a time per project, so numbers run without gaps or repeats.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`design:${projectId}`}))`);
      const max = await tx.execute(sql`select coalesce(max(number), 0)::int as n from design_files where tenant_id = ${ctx.tenantId} and project_id = ${projectId}`);
      const [file] = await tx
        .insert(designFiles)
        .values({
          tenantId: ctx.tenantId,
          projectId,
          folderId: input.folderId,
          number: Number(max.rows[0]!.n) + 1,
          name: input.name || input.file.fileName.replace(/\.[^.]+$/, ""),
          fileType: input.fileType || null,
          createdBy: ctx.identityId,
        })
        .returning();
      const version = await this.insertVersion(tx, ctx, projectId, file!.id, 1, input.file, input.note ?? null);
      return { fileId: file!.id, ...version };
    });
    return { fileId: created.fileId, versionId: created.versionId, upload: await this.uploadSlot(created.key, input.file) };
  }

  /** Step 1 of a new version of a file. */
  async startVersion(ctx: RequestContext, projectId: string, fileId: string, input: DesignNewVersionInput) {
    await this.access.get(ctx, projectId);
    const created = await this.db.transaction(async (tx) => {
      await this.assertOpen(tx, ctx, projectId);
      await this.find(ctx, projectId, fileId, tx);
      await tx.execute(sql`select 1 from design_files where id = ${fileId} and tenant_id = ${ctx.tenantId} for update`);
      await this.sweep(tx, ctx, projectId);
      const max = await tx.execute(sql`select coalesce(max(version), 0)::int as n from design_versions where tenant_id = ${ctx.tenantId} and file_id = ${fileId}`);
      return this.insertVersion(tx, ctx, projectId, fileId, Number(max.rows[0]!.n) + 1, input.file, input.note ?? null);
    });
    return { fileId, versionId: created.versionId, upload: await this.uploadSlot(created.key, input.file) };
  }

  private async insertVersion(tx: Tx, ctx: RequestContext, projectId: string, fileId: string, version: number, file: { fileName: string; size: number }, note: string | null) {
    const versionId = randomUUID();
    const key = designVersionKey(ctx.tenantId, projectId, versionId, file.fileName);
    await tx.insert(designVersions).values({
      id: versionId,
      tenantId: ctx.tenantId,
      fileId,
      version,
      storageKey: key,
      fileName: file.fileName,
      mimeType: DESIGN_FILE_TYPES[designExtension(file.fileName)]!.mime,
      sizeBytes: file.size,
      note: note || null,
      uploadedBy: ctx.identityId,
    });
    return { versionId, key };
  }

  private async uploadSlot(key: string, file: { fileName: string; size: number }) {
    const mime = DESIGN_FILE_TYPES[designExtension(file.fileName)]!.mime;
    return { method: "PUT" as const, url: await this.storage.uploadUrl(key, file.size, mime), headers: { "content-type": mime } };
  }

  /** Step 2: checks the stored bytes against what was announced and makes the version visible. */
  async completeVersion(ctx: RequestContext, projectId: string, fileId: string, versionId: string) {
    await this.access.get(ctx, projectId);
    const file = await this.find(ctx, projectId, fileId);
    const [v] = isUuid(versionId) ? await this.db.select().from(designVersions).where(and(eq(designVersions.id, versionId), eq(designVersions.fileId, fileId), eq(designVersions.tenantId, ctx.tenantId))) : [];
    if (!v) throw new NotFoundException("Upload not found");
    if (v.uploadedBy !== ctx.identityId) throw new ForbiddenException("Only the person who started the upload can finish it");
    if (!v.ready) {
      const head = await this.storage.head(v.storageKey);
      const problem = !head ? "the upload did not finish" : head.size !== v.sizeBytes ? "the uploaded size does not match" : null;
      if (problem) {
        await this.discard(ctx, projectId, v);
        throw new BadRequestException(`${v.fileName}: ${problem}`);
      }
      // Frozen while the bytes were on their way: the upload is dropped.
      if (await this.isFrozen(this.db, ctx, projectId)) {
        await this.discard(ctx, projectId, v);
        throw new ConflictException("The design was frozen before this upload finished");
      }
      await this.db.transaction(async (tx) => {
        // A freeze that lands in this very moment leaves the unfinished row for the sweep.
        await this.assertOpen(tx, ctx, projectId);
        await tx.execute(sql`select 1 from design_files where id = ${fileId} and tenant_id = ${ctx.tenantId} for update`);
        await tx.update(designVersions).set({ ready: true, uploadedAt: sql`now()` }).where(and(eq(designVersions.id, v.id), eq(designVersions.tenantId, ctx.tenantId)));
        const earlier = await tx
          .select()
          .from(designVersions)
          .where(and(eq(designVersions.fileId, fileId), eq(designVersions.tenantId, ctx.tenantId), eq(designVersions.ready, true), sql`${designVersions.version} < ${v.version}`));
        // The new version replaces what was waiting on the old one: those tasks are no longer needed, not done.
        await this.tasks.cancel(
          tx,
          ctx,
          earlier.flatMap((e) => [e.reviewTaskId, e.reworkTaskId]),
        );
        await this.event(tx, ctx, fileId, v.version, v.version === 1 ? "uploaded" : "new_version", v.note);
        await this.giveReviewTask(tx, ctx, file, v);
        await this.audit.record(ctx, { action: v.version === 1 ? "upload_design_file" : "upload_design_version", entityType: "design_file", entityId: fileId, after: { version: v.version, fileName: v.fileName } }, tx);
      });
    }
    return this.file(ctx, projectId, fileId);
  }

  /** Unfinished uploads older than a day, with whatever bytes reached storage, and files left with no version. */
  private async sweep(tx: Tx, ctx: RequestContext, projectId: string) {
    const stale = await tx.execute(sql`
      select v.id from design_versions v join design_files f on f.id = v.file_id
      where v.tenant_id = ${ctx.tenantId} and f.project_id = ${projectId} and not v.ready and v.uploaded_at < ${new Date(Date.now() - PENDING_TTL_MS)}
    `);
    const ids = (stale.rows as { id: string }[]).map((r) => r.id);
    for (const id of ids) await this.storage.deletePrefix(designVersionPrefix(ctx.tenantId, projectId, id));
    if (ids.length) await tx.delete(designVersions).where(and(eq(designVersions.tenantId, ctx.tenantId), inArray(designVersions.id, ids)));
    await tx.execute(sql`
      delete from design_files f where f.tenant_id = ${ctx.tenantId} and f.project_id = ${projectId}
        and not exists (select 1 from design_versions v where v.file_id = f.id)
    `);
  }

  /** Removes an upload that did not work: its row, its bytes, and the file when it was the only version. */
  private async discard(ctx: RequestContext, projectId: string, v: VersionRow, tx?: Tx) {
    const run = async (t: Tx | Db) => {
      await t.delete(designVersions).where(and(eq(designVersions.id, v.id), eq(designVersions.tenantId, ctx.tenantId)));
      await t.execute(sql`
        delete from design_files f where f.id = ${v.fileId} and f.tenant_id = ${ctx.tenantId} and not exists (select 1 from design_versions x where x.file_id = f.id)
      `);
    };
    // Bytes go first: a row left behind is swept later, bytes left behind would not be.
    await this.storage.deletePrefix(designVersionPrefix(ctx.tenantId, projectId, v.id)).catch(() => undefined);
    await run(tx ?? this.db);
  }

  // ---------- Changing a file ----------

  async update(ctx: RequestContext, projectId: string, id: string, input: DesignFileUpdateInput) {
    await this.access.get(ctx, projectId);
    await this.locked(ctx, projectId, id, async (tx, file) => {
      await this.assertOpen(tx, ctx, projectId);
      if (input.folderId && input.folderId !== file.folderId) await this.folder(tx, ctx, projectId, input.folderId);
      const changes = Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined).map(([k, v]) => [k, v === "" ? null : v]));
      await tx.update(designFiles).set(changes).where(and(eq(designFiles.id, id), eq(designFiles.tenantId, ctx.tenantId)));
      const latest = await this.latestVersion(tx, ctx, id);
      // A new name reaches the file's open review and rework tasks, which carry it in their titles.
      if (changes.name && changes.name !== file.name && latest) {
        const renamed = { ...file, name: String(changes.name) };
        if (latest.reviewTaskId) await this.tasks.changeIfOpen(tx, ctx, latest.reviewTaskId, { title: reviewTitle(renamed, latest) });
        if (latest.reworkTaskId) await this.tasks.changeIfOpen(tx, ctx, latest.reworkTaskId, { title: reworkTitle(renamed, latest) });
      }
      await this.event(tx, ctx, id, latest?.version ?? 1, "edited", null);
      await this.audit.record(ctx, { action: "update_design_file", entityType: "design_file", entityId: id, before: file, after: changes }, tx);
    });
    return this.file(ctx, projectId, id);
  }

  async remove(ctx: RequestContext, projectId: string, id: string) {
    await this.access.get(ctx, projectId);
    await this.locked(ctx, projectId, id, async (tx, file) => {
      await this.assertOpen(tx, ctx, projectId);
      const versions = await tx.select({ id: designVersions.id }).from(designVersions).where(and(eq(designVersions.fileId, id), eq(designVersions.tenantId, ctx.tenantId)));
      for (const v of versions) await this.storage.deletePrefix(designVersionPrefix(ctx.tenantId, projectId, v.id));
      await tx.execute(sql`delete from comments where tenant_id = ${ctx.tenantId} and entity_type = 'design_file' and entity_id = ${id}`);
      // Its open tasks, its own and any made by hand on it, are cancelled and stay on record with their notifications.
      const open = await tx.execute(sql`select id from tasks where tenant_id = ${ctx.tenantId} and entity_type = 'design_file' and entity_id = ${id} and status = 'open'`);
      await this.tasks.cancel(
        tx,
        ctx,
        (open.rows as { id: string }[]).map((t) => t.id),
      );
      await tx.delete(designFiles).where(and(eq(designFiles.id, id), eq(designFiles.tenantId, ctx.tenantId)));
      await this.audit.record(ctx, { action: "delete_design_file", entityType: "design_file", entityId: id, before: file }, tx);
    });
  }

  // ---------- Deciding ----------

  async review(ctx: RequestContext, projectId: string, id: string, note: string | undefined) {
    return this.decide(ctx, projectId, id, "reviewed", note, (v) => {
      if (v.status !== "draft") throw new ConflictException(`Version ${v.version} is not a draft`);
    });
  }

  async approve(ctx: RequestContext, projectId: string, id: string, note: string | undefined) {
    return this.decide(ctx, projectId, id, "approved", note, (v) => {
      if (!DECIDABLE.includes(v.status as DesignStatus)) throw new ConflictException(`Version ${v.version} is already ${v.status.replace("_", " ")}`);
    });
  }

  async reject(ctx: RequestContext, projectId: string, id: string, note: string) {
    return this.decide(ctx, projectId, id, "rejected", note, (v) => {
      if (!DECIDABLE.includes(v.status as DesignStatus)) throw new ConflictException(`Version ${v.version} is already ${v.status.replace("_", " ")}`);
    });
  }

  async clientReject(ctx: RequestContext, projectId: string, id: string, note: string) {
    return this.decide(ctx, projectId, id, "client_rejected", note, (v) => {
      if (v.status !== "approved") throw new ConflictException("Only an approved version can be rejected by the customer");
    });
  }

  private async decide(ctx: RequestContext, projectId: string, id: string, to: Exclude<DesignStatus, "draft">, note: string | undefined, allowed: (v: VersionRow) => void) {
    await this.access.get(ctx, projectId);
    await this.locked(ctx, projectId, id, async (tx, file) => {
      await this.assertOpen(tx, ctx, projectId);
      const v = await this.latestVersion(tx, ctx, id);
      if (!v) throw new NotFoundException("Not found");
      allowed(v);
      if (v.uploadedBy === ctx.identityId) throw new ForbiddenException("Someone else has to review a version you uploaded");
      const set: Partial<typeof designVersions.$inferInsert> =
        to === "reviewed" ? { status: to, reviewedBy: ctx.identityId, reviewedAt: new Date() } : { status: to, decidedBy: ctx.identityId, decidedAt: new Date(), decisionNote: note || null };
      await tx.update(designVersions).set(set).where(and(eq(designVersions.id, v.id), eq(designVersions.tenantId, ctx.tenantId)));
      await this.event(tx, ctx, id, v.version, to, note || null);
      if (to !== "reviewed") await this.tasks.finish(tx, ctx, [v.reviewTaskId]);
      if (to === "rejected" || to === "client_rejected") await this.giveReworkTask(tx, ctx, file, v, note ?? "");
      await this.audit.record(ctx, { action: `${to}_design_version`, entityType: "design_file", entityId: id, after: { version: v.version, note } }, tx);
    });
    return this.file(ctx, projectId, id);
  }

  // ---------- Freeze ----------

  async freeze(ctx: RequestContext, projectId: string, note: string | undefined) {
    await this.access.get(ctx, projectId);
    await this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`design:${projectId}`}))`);
      if (await this.isFrozen(tx, ctx, projectId)) throw new ConflictException("The design is already frozen");
      const blocked = freezeBlock(await this.fileRows(ctx, projectId));
      if (blocked) throw new ConflictException(blocked);
      const [row] = await tx.insert(designFreezes).values({ tenantId: ctx.tenantId, projectId, frozenBy: ctx.identityId, note: note || null }).returning();
      await this.audit.record(ctx, { action: "freeze_design", entityType: "project", entityId: projectId, after: { note, freezeId: row!.id } }, tx);
    });
    return this.overview(ctx, projectId);
  }

  async reopen(ctx: RequestContext, projectId: string, note: string) {
    await this.access.get(ctx, projectId);
    await this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`design:${projectId}`}))`);
      const [row] = await tx
        .update(designFreezes)
        .set({ reopenedBy: ctx.identityId, reopenedAt: sql`now()`, reopenNote: note })
        .where(and(eq(designFreezes.tenantId, ctx.tenantId), eq(designFreezes.projectId, projectId), sql`${designFreezes.reopenedAt} is null`))
        .returning();
      if (!row) throw new ConflictException("The design is not frozen");
      await this.audit.record(ctx, { action: "reopen_design", entityType: "project", entityId: projectId, after: { note, freezeId: row.id } }, tx);
    });
    return this.overview(ctx, projectId);
  }

  // ---------- Content ----------

  /** A short-lived signed link to one version's bytes: shown in the browser when it can be, else a download. */
  async contentUrl(ctx: RequestContext, projectId: string, fileId: string, versionId: string, download: boolean) {
    await this.access.get(ctx, projectId);
    await this.find(ctx, projectId, fileId);
    const [v] = isUuid(versionId)
      ? await this.db.select().from(designVersions).where(and(eq(designVersions.id, versionId), eq(designVersions.fileId, fileId), eq(designVersions.tenantId, ctx.tenantId), eq(designVersions.ready, true)))
      : [];
    if (!v) throw new NotFoundException("File not found");
    const inline = Boolean(DESIGN_FILE_TYPES[designExtension(v.fileName)]?.inline);
    return this.storage.downloadUrl(v.storageKey, { contentType: v.mimeType, fileName: v.fileName, attachment: download || !inline });
  }

  // ---------- Inside ----------

  private async find(ctx: RequestContext, projectId: string, id: string, db: Db | Tx = this.db): Promise<FileRow> {
    const [f] = isUuid(id) ? await db.select().from(designFiles).where(and(eq(designFiles.id, id), eq(designFiles.projectId, projectId), eq(designFiles.tenantId, ctx.tenantId))) : [];
    if (!f) throw new NotFoundException("Not found");
    return f;
  }

  /** Runs a change with the file's row locked, so two people cannot decide it at once. */
  private locked(ctx: RequestContext, projectId: string, id: string, run: (tx: Tx, f: FileRow) => Promise<void>) {
    return this.db.transaction(async (tx) => {
      await this.find(ctx, projectId, id, tx);
      await tx.execute(sql`select 1 from design_files where id = ${id} and tenant_id = ${ctx.tenantId} for update`);
      await run(tx, await this.find(ctx, projectId, id, tx));
    });
  }

  private async latestVersion(tx: Tx, ctx: RequestContext, fileId: string): Promise<VersionRow | undefined> {
    const [v] = await tx
      .select()
      .from(designVersions)
      .where(and(eq(designVersions.fileId, fileId), eq(designVersions.tenantId, ctx.tenantId), eq(designVersions.ready, true)))
      .orderBy(sql`${designVersions.version} desc`)
      .limit(1);
    return v;
  }

  private async folder(db: Db | Tx, ctx: RequestContext, projectId: string, id: string) {
    const [f] = isUuid(id) ? await db.select().from(designFolders).where(and(eq(designFolders.id, id), eq(designFolders.projectId, projectId), eq(designFolders.tenantId, ctx.tenantId))) : [];
    if (!f) throw new NotFoundException("Folder not found");
    return f;
  }

  private async assertNameFree(tx: Tx, ctx: RequestContext, projectId: string, parentId: string | null, name: string, exceptId?: string) {
    const res = await tx.execute(sql`
      select 1 from design_folders where tenant_id = ${ctx.tenantId} and project_id = ${projectId}
        and parent_id is not distinct from ${parentId}::uuid and lower(name) = lower(${name}) ${exceptId ? sql`and id <> ${exceptId}` : sql``} limit 1
    `);
    if (res.rows.length) throw new ConflictException(`There is already a folder called "${name}" here`);
  }

  /** The design is frozen: nothing changes until it is reopened. */
  private async assertOpen(tx: Tx, ctx: RequestContext, projectId: string) {
    if (await this.isFrozen(tx, ctx, projectId)) throw new ConflictException("The design is frozen. Reopen it to change it.");
  }

  private async event(tx: Tx, ctx: RequestContext, fileId: string, version: number, kind: DesignEventKind, note: string | null) {
    await tx.insert(designEvents).values({ tenantId: ctx.tenantId, fileId, version, kind, note, actorId: ctx.identityId });
  }

  /** A task to review a new version, for one person who may approve it: the project manager first, never the uploader. */
  private async giveReviewTask(tx: Tx, ctx: RequestContext, file: FileRow, v: VersionRow) {
    const reviewers = (await this.refs.people(ctx.tenantId, file.projectId, "design", "approve")).filter((p) => p.id !== ctx.identityId);
    const reviewer = reviewers.find((p) => p.role === "project_manager") ?? reviewers[0];
    if (!reviewer) return;
    const [taskId] = await this.tasks.create(tx, ctx.tenantId, [
      { projectId: file.projectId, title: reviewTitle(file, v), assigneeId: reviewer.id, entityType: "design_file", entityId: file.id, createdBy: ctx.identityId, managedBy: "design" },
    ]);
    await tx.update(designVersions).set({ reviewTaskId: taskId }).where(and(eq(designVersions.id, v.id), eq(designVersions.tenantId, ctx.tenantId)));
  }

  /** A task for the uploader to rework a rejected version, with the reason. */
  private async giveReworkTask(tx: Tx, ctx: RequestContext, file: FileRow, v: VersionRow, reason: string) {
    if (!v.uploadedBy) return;
    const who = await memberName(tx, ctx.tenantId, v.uploadedBy);
    if (!who) return;
    const [taskId] = await this.tasks.create(tx, ctx.tenantId, [
      { projectId: file.projectId, title: reworkTitle(file, v), description: reason, assigneeId: v.uploadedBy, entityType: "design_file", entityId: file.id, createdBy: ctx.identityId, managedBy: "design" },
    ]);
    await tx.update(designVersions).set({ reworkTaskId: taskId }).where(and(eq(designVersions.id, v.id), eq(designVersions.tenantId, ctx.tenantId)));
  }
}

const reviewTitle = (file: FileRow, v: VersionRow) => `Review ${designCode(file.number)} V${v.version}: ${file.name}`;
const reworkTitle = (file: FileRow, v: VersionRow) => `Rework ${designCode(file.number)} V${v.version}: ${file.name}`;

/** Why the design cannot be frozen, or null: it needs files, and each one's latest version approved. */
function freezeBlock(files: Omit<DesignFileRow, "rights">[]): string | null {
  if (!files.length) return "Upload at least one file first";
  const open = files.filter((f) => f.status !== "approved");
  if (!open.length) return null;
  const names = open
    .slice(0, 3)
    .map((f) => f.code)
    .join(", ");
  return `${open.length} file${open.length === 1 ? " is" : "s are"} not approved yet (${names}${open.length > 3 ? ", ..." : ""})`;
}
