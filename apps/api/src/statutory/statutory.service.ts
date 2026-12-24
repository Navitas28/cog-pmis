import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, type OnModuleDestroy, type OnModuleInit } from "@nestjs/common";
import {
  ADMIN_ROLE,
  can,
  STATUTORY_APPROVAL_ENTITY,
  STATUTORY_DOC_EXTENSIONS,
  STATUTORY_DOC_MIME_TYPES,
  STATUTORY_DOCUMENT_ENTITY,
  STATUTORY_DOCUMENT_KIND_NAMES,
  type StatutoryApproval,
  type StatutoryApprovalInput,
  type StatutoryApprovalStatus,
  type StatutoryApprovalUpdateInput,
  type StatutoryDocMimeType,
  type StatutoryDocument,
  type StatutoryDocumentUploadInput,
} from "@pmis/shared";
import { randomUUID } from "node:crypto";
import { and, asc, eq, lt, ne, type SQL, sql } from "drizzle-orm";
import { AuditService } from "../common/audit.service";
import { formatDate } from "../common/dates";
import { InjectDb, type Db } from "../common/db.module";
import { memberName } from "../common/entity-refs";
import { isUuid } from "../common/ids";
import { projectLabels } from "../common/labels";
import { canDoOnProject, canOpenProject, mayApprove } from "../common/project-people";
import type { RequestContext } from "../common/request-context";
import { statutoryApprovals, statutoryDocuments } from "../db/schema";
import { imageTypeOf } from "../media/image";
import { NotificationsService } from "../notifications/notifications.service";
import { ProjectAccessService } from "../projects/project-access.service";
import { statutoryApprovalPrefix, statutoryDocumentKey, statutoryUploadKey } from "../storage/keys";
import { StorageService } from "../storage/storage.service";

/** Uploads not completed within this time are removed with their bytes. */
const UPLOADING_TTL_MS = 24 * 60 * 60 * 1000;
const SWEEP_EVERY_MS = 60 * 60 * 1000;

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type ApprovalRow = typeof statutoryApprovals.$inferSelect;
type DocumentRow = typeof statutoryDocuments.$inferSelect;

/** The type a file's first bytes show, among the types statutory documents may have; null for anything else. */
export function documentTypeOf(bytes: Buffer): StatutoryDocMimeType | null {
  if (bytes.length >= 5 && bytes.subarray(0, 5).toString("latin1") === "%PDF-") return "application/pdf";
  const image = bytes.length >= 12 ? imageTypeOf(bytes)?.mime : undefined;
  return image && (STATUTORY_DOC_MIME_TYPES as readonly string[]).includes(image) ? (image as StatutoryDocMimeType) : null;
}

/** Columns and joins of a document as the API shows it, with the document that replaced it, if any. */
const DOCUMENT_SELECT = sql`
  select d.id, d.approval_id, d.kind, d.reference_no, d.file_name, d.content_type, d.size_bytes, d.status, d.uploaded_by, u.name as uploaded_by_name, d.uploaded_at,
         d.reviewed_by, r.name as reviewed_by_name, d.reviewed_at, d.review_comment, d.replaces_id, nx.id as replaced_by, nx.file_name as replaced_by_file_name
  from statutory_documents d
  left join identities u on u.id = d.uploaded_by
  left join identities r on r.id = d.reviewed_by
  left join lateral (
    select x.id, x.file_name from statutory_documents x
    where x.replaces_id = d.id and x.tenant_id = d.tenant_id and x.status <> 'uploading'
    order by x.created_at limit 1
  ) nx on true`;

/**
 * Statutory approvals of a project and the documents behind them (domain model 16.1, ADR 0044).
 * Documents are uploaded straight to object storage with signed links (ADR 0008), checked by their bytes, and then
 * verified or rejected by a second person: whoever uploaded a document never decides on it.
 * Notifications (ADR 0044): reviewers hear of a submitted document, its uploader of the decision, and everyone on the
 * project of an approval granted. A deleted document takes its notifications with it.
 */
@Injectable()
export class StatutoryService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(StatutoryService.name);
  private sweeper?: NodeJS.Timeout;

  constructor(
    @InjectDb() private readonly db: Db,
    private readonly access: ProjectAccessService,
    private readonly audit: AuditService,
    private readonly storage: StorageService,
    private readonly notifications: NotificationsService,
  ) {}

  onModuleInit() {
    if (process.env.NODE_ENV === "test") return;
    this.sweeper = setInterval(() => void this.sweepUploading().catch((e) => this.log.warn(`Sweep of unfinished document uploads failed: ${e}`)), SWEEP_EVERY_MS);
    this.sweeper.unref();
  }

  onModuleDestroy() {
    clearInterval(this.sweeper);
  }

  // ---------- Approvals ----------

  async list(ctx: RequestContext, projectId: string): Promise<StatutoryApproval[]> {
    await this.access.get(ctx, projectId);
    const rows = await this.db
      .select()
      .from(statutoryApprovals)
      .where(and(eq(statutoryApprovals.tenantId, ctx.tenantId), eq(statutoryApprovals.projectId, projectId)))
      .orderBy(asc(statutoryApprovals.sortOrder), asc(statutoryApprovals.createdAt));
    const counts = await this.db.execute(sql`
      select d.approval_id, d.status, count(*)::int as n from statutory_documents d
      where d.tenant_id = ${ctx.tenantId} and d.project_id = ${projectId} and d.status <> 'uploading'
        -- A rejected document that was replaced is settled: its replacement counts instead.
        and not (d.status = 'rejected' and exists (select 1 from statutory_documents x where x.replaces_id = d.id and x.tenant_id = d.tenant_id and x.status <> 'uploading'))
      group by d.approval_id, d.status
    `);
    const byApproval = new Map<string, StatutoryApproval["documents"]>();
    for (const c of counts.rows as { approval_id: string; status: "submitted" | "verified" | "rejected"; n: number }[]) {
      const d = byApproval.get(c.approval_id) ?? { submitted: 0, verified: 0, rejected: 0 };
      d[c.status] = c.n;
      byApproval.set(c.approval_id, d);
    }
    return rows.map((r) => approvalView(r, byApproval.get(r.id)));
  }

  async create(ctx: RequestContext, projectId: string, input: StatutoryApprovalInput): Promise<StatutoryApproval> {
    await this.access.get(ctx, projectId);
    return this.db.transaction(async (tx) => {
      const res = await tx.execute(sql`select coalesce(max(sort_order), 0) + 1 as next from statutory_approvals where tenant_id = ${ctx.tenantId} and project_id = ${projectId}`);
      const next = (res.rows[0] as { next: number }).next;
      const [row] = await tx
        .insert(statutoryApprovals)
        .values({ tenantId: ctx.tenantId, projectId, ...input, sortOrder: Number(next), createdBy: ctx.identityId, updatedBy: ctx.identityId })
        .onConflictDoNothing()
        .returning();
      if (!row) throw new ConflictException(`This project already has an approval named "${input.name}"`);
      await this.audit.record(ctx, { action: "create_statutory_approval", entityType: "statutory_approval", entityId: row.id, after: input }, tx);
      if (row.status === "approved") await this.tellApproved(tx, ctx, row);
      return approvalView(row);
    });
  }

  async update(ctx: RequestContext, projectId: string, id: string, input: StatutoryApprovalUpdateInput): Promise<StatutoryApproval> {
    await this.access.get(ctx, projectId);
    await this.approval(ctx, projectId, id);
    return this.db.transaction(async (tx) => {
      // Read locked, so two changes at once are decided (and notified) one after the other, each against the other's result.
      const [before] = await tx
        .select()
        .from(statutoryApprovals)
        .where(and(eq(statutoryApprovals.id, id), eq(statutoryApprovals.tenantId, ctx.tenantId)))
        .for("update");
      if (!before) throw new NotFoundException("Statutory approval not found");
      const changes = Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined));
      const [row] = await tx
        .update(statutoryApprovals)
        .set({ ...changes, updatedBy: ctx.identityId, updatedAt: new Date() })
        .where(and(eq(statutoryApprovals.id, id), eq(statutoryApprovals.tenantId, ctx.tenantId)))
        .returning()
        .catch((e: { code?: string; cause?: { code?: string } }) => {
          if ((e.code ?? e.cause?.code) === "23505") throw new ConflictException(`This project already has an approval named "${input.name}"`);
          throw e;
        });
      if (!row) throw new NotFoundException("Statutory approval not found");
      const old = Object.fromEntries(Object.keys(changes).map((k) => [k, before[k as keyof ApprovalRow]]));
      await this.audit.record(ctx, { action: "update_statutory_approval", entityType: "statutory_approval", entityId: id, before: old, after: changes }, tx);
      if (row.status === "approved" && before.status !== "approved") await this.tellApproved(tx, ctx, row);
      return approvalView(row);
    });
  }

  /** Deletes an approval with its documents and their files. Refused once any document is verified: that is evidence. */
  async remove(ctx: RequestContext, projectId: string, id: string) {
    await this.access.get(ctx, projectId);
    const row = await this.approval(ctx, projectId, id);
    await this.db.transaction(async (tx) => {
      // Locked, so a verification cannot land between this check and the delete.
      await this.lockApproval(tx, ctx.tenantId, id);
      const docs = await tx
        .select({ id: statutoryDocuments.id, status: statutoryDocuments.status })
        .from(statutoryDocuments)
        .where(and(eq(statutoryDocuments.tenantId, ctx.tenantId), eq(statutoryDocuments.approvalId, id)))
        .for("update");
      if (docs.some((d) => d.status === "verified")) throw new ConflictException("This approval has verified documents and cannot be deleted");
      await this.notifications.forget(tx, ctx.tenantId, STATUTORY_APPROVAL_ENTITY, [id]);
      await this.notifications.forget(tx, ctx.tenantId, STATUTORY_DOCUMENT_ENTITY, docs.map((d) => d.id));
      await tx.delete(statutoryApprovals).where(and(eq(statutoryApprovals.id, id), eq(statutoryApprovals.tenantId, ctx.tenantId)));
      await this.audit.record(ctx, { action: "delete_statutory_approval", entityType: "statutory_approval", entityId: id, before: { name: row.name, authority: row.authority, status: row.status } }, tx);
    });
    await this.storage.deletePrefix(statutoryApprovalPrefix(ctx.tenantId, projectId, id)).catch((e) => this.log.warn(`Files of statutory approval ${id} were not deleted: ${e}`));
  }

  // ---------- Documents ----------

  async documents(ctx: RequestContext, projectId: string, approvalId: string): Promise<StatutoryDocument[]> {
    await this.access.get(ctx, projectId);
    await this.approval(ctx, projectId, approvalId);
    return this.documentRows(ctx.tenantId, sql`d.project_id = ${projectId} and d.approval_id = ${approvalId} and d.status <> 'uploading'`);
  }

  /** Step 1: records the document as uploading and returns a signed link that accepts exactly this size and type. */
  async createUpload(ctx: RequestContext, projectId: string, approvalId: string, input: StatutoryDocumentUploadInput) {
    await this.access.get(ctx, projectId);
    await this.approval(ctx, projectId, approvalId);
    if (input.replacesId) {
      const old = await this.document(ctx, projectId, input.replacesId);
      if (old.approvalId !== approvalId) throw new BadRequestException("The document to replace belongs to another approval");
      if (old.status !== "rejected") throw new BadRequestException("Only a rejected document can be replaced");
      const [view] = await this.documentRows(ctx.tenantId, sql`d.id = ${old.id}`);
      if (view?.replacedBy) throw new ConflictException(`${old.fileName} is already replaced by ${view.replacedBy.fileName}`);
    }
    const uploader = person(ctx);
    const id = randomUUID();
    const ext = STATUTORY_DOC_EXTENSIONS[input.contentType];
    const storageKey = statutoryDocumentKey(ctx.tenantId, projectId, approvalId, id, ext);
    await this.db.insert(statutoryDocuments).values({
      id,
      tenantId: ctx.tenantId,
      projectId,
      approvalId,
      kind: input.kind,
      referenceNo: input.referenceNo,
      fileName: input.fileName,
      contentType: input.contentType,
      sizeBytes: input.size,
      storageKey,
      status: "uploading",
      uploadedBy: uploader,
      replacesId: input.replacesId,
    });
    const url = await this.storage.uploadUrl(statutoryUploadKey(ctx.tenantId, projectId, approvalId, id, ext), input.size, input.contentType);
    return { documentId: id, method: "PUT" as const, url, headers: { "content-type": input.contentType } };
  }

  /**
   * Step 2: copies the upload to the document's own key, checks the copy and submits the document for verification.
   * A file that is missing, has another size than announced or is not what its type says is removed and refused.
   * The approval and the document row are locked throughout, so a second call (or the sweep) waits and then finds it
   * already done, and a delete of another document of the approval waits for the status this sets.
   */
  async complete(ctx: RequestContext, projectId: string, documentId: string): Promise<StatutoryDocument> {
    await this.access.get(ctx, projectId);
    const row = await this.document(ctx, projectId, documentId, true);
    if (row.uploadedBy !== ctx.identityId) throw new ForbiddenException("Only the person who uploaded a document can submit it");
    const outcome = await this.db.transaction(async (tx): Promise<{ problem: string; conflict: boolean } | { done: boolean }> => {
      await this.lockApproval(tx, ctx.tenantId, row.approvalId);
      const [locked] = await tx
        .select()
        .from(statutoryDocuments)
        .where(and(eq(statutoryDocuments.id, documentId), eq(statutoryDocuments.tenantId, ctx.tenantId)))
        .for("update");
      if (!locked) throw new NotFoundException("Document not found");
      if (locked.status !== "uploading") return { done: false };
      const refuse = async (problem: string, conflict: boolean) => {
        await tx.delete(statutoryDocuments).where(and(eq(statutoryDocuments.id, documentId), eq(statutoryDocuments.tenantId, ctx.tenantId)));
        return { problem, conflict };
      };
      if (locked.replacesId) {
        // The replaced document is locked, so two replacements started at once are completed one after the other
        // and the second finds the first.
        const [old] = await tx
          .select({ fileName: statutoryDocuments.fileName })
          .from(statutoryDocuments)
          .where(and(eq(statutoryDocuments.id, locked.replacesId), eq(statutoryDocuments.tenantId, ctx.tenantId)))
          .for("update");
        const [other] = await tx
          .select({ fileName: statutoryDocuments.fileName })
          .from(statutoryDocuments)
          .where(
            and(
              eq(statutoryDocuments.tenantId, ctx.tenantId),
              eq(statutoryDocuments.replacesId, locked.replacesId),
              ne(statutoryDocuments.status, "uploading"),
              ne(statutoryDocuments.id, documentId),
            ),
          )
          .limit(1);
        if (other) return refuse(`${old?.fileName ?? "The document"} is already replaced by ${other.fileName}`, true);
      }
      const refused = await this.receive(locked);
      if (refused) return refuse(`${row.fileName}: ${refused}`, false);
      await tx
        .update(statutoryDocuments)
        .set({ status: "submitted", uploadedAt: new Date() })
        .where(and(eq(statutoryDocuments.id, documentId), eq(statutoryDocuments.tenantId, ctx.tenantId), eq(statutoryDocuments.status, "uploading")));
      await this.audit.record(
        ctx,
        { action: "submit_statutory_document", entityType: "statutory_document", entityId: documentId, after: { approvalId: row.approvalId, kind: row.kind, referenceNo: row.referenceNo, fileName: row.fileName, replacesId: row.replacesId } },
        tx,
      );
      await this.tellReviewers(tx, ctx, row);
      // A new document is something sent in: the approval is submitted again, unless the authority has already answered.
      // An approved or rejected approval keeps its status, so the authority's letter can be filed against it.
      await this.moveStatus(tx, ctx, row.approvalId, "submitted", ["not_due", "not_submitted", "in_review"]);
      return { done: true };
    });
    if ("problem" in outcome) {
      await this.removeFiles(row).catch((e) => this.log.warn(`Files of refused statutory document ${row.id} were not deleted: ${e}`));
      throw outcome.conflict ? new ConflictException(outcome.problem) : new BadRequestException(outcome.problem);
    }
    if (outcome.done) {
      // Only now that the document is saved: had anything above failed, a retry still finds the upload.
      await this.storage.delete([this.uploadKey(row)]).catch((e) => this.log.warn(`Upload of statutory document ${row.id} was not deleted: ${e}`));
    }
    return this.documentById(ctx, documentId);
  }

  /** Verifies or rejects a submitted document. Never by its uploader; a decided document is not decided again. */
  async decide(ctx: RequestContext, projectId: string, documentId: string, decision: "verified" | "rejected", comment: string | null): Promise<StatutoryDocument> {
    await this.access.get(ctx, projectId);
    const row = await this.document(ctx, projectId, documentId);
    if (row.uploadedBy === ctx.identityId) throw new ForbiddenException("You uploaded this document, so someone else must verify it");
    if (row.status !== "submitted") throw new ConflictException(`This document is already ${row.status}`);
    await this.db.transaction(async (tx) => {
      await this.lockApproval(tx, ctx.tenantId, row.approvalId);
      const done = await tx
        .update(statutoryDocuments)
        .set({ status: decision, reviewedBy: ctx.identityId, reviewedAt: new Date(), reviewComment: comment })
        .where(and(eq(statutoryDocuments.id, documentId), eq(statutoryDocuments.tenantId, ctx.tenantId), eq(statutoryDocuments.status, "submitted")))
        .returning({ id: statutoryDocuments.id });
      if (!done.length) throw new ConflictException("This document was decided by someone else just now");
      await this.audit.record(
        ctx,
        { action: decision === "verified" ? "verify_statutory_document" : "reject_statutory_document", entityType: "statutory_document", entityId: documentId, before: { status: "submitted" }, after: { status: decision, comment } },
        tx,
      );
      await this.tellUploader(tx, ctx, row, decision, comment);
      // Someone has looked at it: the approval is in review. An approval already approved or rejected keeps its status.
      await this.moveStatus(tx, ctx, row.approvalId, "in_review", ["not_due", "not_submitted", "submitted"]);
      // The other reviewers' "new document" notifications are done with: they stay as history, read.
      await this.notifications.markReadFor(tx, ctx.tenantId, "statutory_document_submitted", STATUTORY_DOCUMENT_ENTITY, documentId);
    });
    return this.documentById(ctx, documentId);
  }

  /** One document of the project, with the approval it belongs to (a notification opens it). */
  async getDocument(ctx: RequestContext, projectId: string, documentId: string): Promise<StatutoryDocument> {
    await this.access.get(ctx, projectId);
    await this.document(ctx, projectId, documentId);
    return this.documentById(ctx, documentId);
  }

  /** A signed link to a document's bytes, opened in the browser or downloaded. */
  async fileUrl(ctx: RequestContext, projectId: string, documentId: string, download: boolean) {
    await this.access.get(ctx, projectId);
    const row = await this.document(ctx, projectId, documentId);
    return this.storage.downloadUrl(row.storageKey, { contentType: row.contentType, fileName: row.fileName, attachment: download });
  }

  /**
   * Deletes a document that is not verified: your own with create or delete on the module, anyone's with delete.
   * Verified documents are evidence and stay.
   */
  async removeDocument(ctx: RequestContext, projectId: string, documentId: string) {
    await this.access.get(ctx, projectId);
    const row = await this.document(ctx, projectId, documentId, true);
    const own = row.uploadedBy === ctx.identityId;
    const mayDeleteAny = can(ctx.access, "statutory", "delete");
    if (!mayDeleteAny && !(own && can(ctx.access, "statutory", "create"))) throw new ForbiddenException(own ? "You cannot delete documents" : "You can delete only documents you uploaded");
    if (row.status === "verified") throw new ConflictException("A verified document cannot be deleted");
    await this.db.transaction(async (tx) => {
      // The approval is locked, so two deletes, or a delete and a completed upload, see each other's result and the
      // status below follows the documents that are really left.
      await this.lockApproval(tx, ctx.tenantId, row.approvalId);
      // Only while it is still unverified: a verification that lands first wins.
      const gone = await tx
        .delete(statutoryDocuments)
        .where(and(eq(statutoryDocuments.id, row.id), eq(statutoryDocuments.tenantId, ctx.tenantId), ne(statutoryDocuments.status, "verified")))
        .returning({ id: statutoryDocuments.id });
      if (!gone.length) throw new ConflictException("This document was verified just now and cannot be deleted");
      // Nobody is left to review or hear about a document that is gone, so its notifications go too.
      await this.notifications.forget(tx, ctx.tenantId, STATUTORY_DOCUMENT_ENTITY, [row.id]);
      await this.audit.record(ctx, { action: "delete_statutory_document", entityType: "statutory_document", entityId: documentId, before: { approvalId: row.approvalId, fileName: row.fileName, status: row.status } }, tx);
      // The last document gone: nothing is submitted any more, and nothing is in review either, since verified
      // documents are never deleted.
      const left = await tx
        .select({ id: statutoryDocuments.id })
        .from(statutoryDocuments)
        .where(and(eq(statutoryDocuments.tenantId, ctx.tenantId), eq(statutoryDocuments.approvalId, row.approvalId), ne(statutoryDocuments.status, "uploading")))
        .limit(1);
      if (!left.length) await this.moveStatus(tx, ctx, row.approvalId, "not_submitted", ["submitted", "in_review"]);
    });
    await this.removeFiles(row).catch((e) => this.log.warn(`File of statutory document ${row.id} was not deleted: ${e}`));
  }

  /**
   * Removes uploads that were never completed, with any bytes that reached storage.
   * A housekeeping job for every company at once, so the list is not filtered by tenant: each row's delete is, by
   * its own tenant (ADR 0044, as `MediaService.sweepPending`). No request reaches it, so no company sees another's rows.
   */
  async sweepUploading(olderThan = new Date(Date.now() - UPLOADING_TTL_MS)) {
    const stale = await this.db
      .select()
      .from(statutoryDocuments)
      .where(and(eq(statutoryDocuments.status, "uploading"), lt(statutoryDocuments.createdAt, olderThan)))
      .limit(500);
    let removed = 0;
    for (const row of stale) {
      // Only if it is still uploading: a document completed since the list was read stays, with its file.
      const gone = await this.db
        .delete(statutoryDocuments)
        .where(and(eq(statutoryDocuments.id, row.id), eq(statutoryDocuments.tenantId, row.tenantId), eq(statutoryDocuments.status, "uploading")))
        .returning({ id: statutoryDocuments.id });
      if (!gone.length) continue;
      removed++;
      await this.removeFiles(row).catch((e) => this.log.warn(`Files of unfinished statutory document ${row.id} were not deleted: ${e}`));
    }
    return removed;
  }

  // ---------- Helpers ----------

  /**
   * Locks an approval for the rest of the transaction. Every change to an approval's documents takes this lock
   * first, so they run one after the other and always lock in the same order (approval, then documents).
   */
  private async lockApproval(tx: Tx, tenantId: string, approvalId: string) {
    await tx
      .select({ id: statutoryApprovals.id })
      .from(statutoryApprovals)
      .where(and(eq(statutoryApprovals.id, approvalId), eq(statutoryApprovals.tenantId, tenantId)))
      .for("update");
  }

  private async approval(ctx: RequestContext, projectId: string, id: string): Promise<ApprovalRow> {
    if (!isUuid(id)) throw new NotFoundException("Statutory approval not found");
    const row = await this.db.query.statutoryApprovals.findFirst({
      where: and(eq(statutoryApprovals.id, id), eq(statutoryApprovals.projectId, projectId), eq(statutoryApprovals.tenantId, ctx.tenantId)),
    });
    if (!row) throw new NotFoundException("Statutory approval not found");
    return row;
  }

  /** A document of the project; uploads still in progress only when `uploading` is set. */
  private async document(ctx: RequestContext, projectId: string, id: string, uploading = false): Promise<DocumentRow> {
    if (!isUuid(id)) throw new NotFoundException("Document not found");
    const row = await this.db.query.statutoryDocuments.findFirst({
      where: and(eq(statutoryDocuments.id, id), eq(statutoryDocuments.projectId, projectId), eq(statutoryDocuments.tenantId, ctx.tenantId)),
    });
    if (!row || (row.status === "uploading" && !uploading)) throw new NotFoundException("Document not found");
    return row;
  }

  private async documentById(ctx: RequestContext, id: string): Promise<StatutoryDocument> {
    const [doc] = await this.documentRows(ctx.tenantId, sql`d.id = ${id}`);
    if (!doc) throw new NotFoundException("Document not found");
    return doc;
  }

  /** Documents of the tenant matching `where` (on `d`), newest upload first. */
  private async documentRows(tenantId: string, where: SQL): Promise<StatutoryDocument[]> {
    const res = await this.db.execute(sql`${DOCUMENT_SELECT} where d.tenant_id = ${tenantId} and ${where} order by d.uploaded_at desc nulls last, d.created_at desc`);
    return (res.rows as Record<string, unknown>[]).map(documentView);
  }

  /**
   * Copies the browser's upload to the document's own key and checks it there. Returns why it is refused, or null.
   * The size is checked before copying, so an oversized file is never copied.
   * The upload itself is deleted by the caller once the document is saved, so a retry after a failure still finds it.
   */
  private async receive(row: DocumentRow): Promise<string | null> {
    const upload = this.uploadKey(row);
    const missing = await this.sizeProblem(upload, row.sizeBytes);
    if (missing) return missing;
    await this.storage.copy(upload, row.storageKey);
    return this.check(row);
  }

  private uploadKey(row: DocumentRow) {
    return statutoryUploadKey(row.tenantId, row.projectId, row.approvalId, row.id, STATUTORY_DOC_EXTENSIONS[row.contentType as StatutoryDocMimeType]);
  }

  /** Why the object at `key` is refused for its size: missing, or not the size announced; null when it is fine. */
  private async sizeProblem(key: string, size: number): Promise<string | null> {
    const head = await this.storage.head(key);
    if (!head) return "the upload did not finish";
    if (head.size !== size) return "the uploaded size does not match";
    return null;
  }

  /** Why the stored bytes are refused, or null when they are what was announced. */
  private async check(row: DocumentRow): Promise<string | null> {
    const missing = await this.sizeProblem(row.storageKey, row.sizeBytes);
    if (missing) return missing;
    const type = documentTypeOf(await this.storage.get(row.storageKey, 16));
    if (!type) return "not a PDF, JPEG, PNG or WebP file";
    if (type !== row.contentType) return "the file's contents do not match its type";
    return null;
  }

  private async removeFiles(row: DocumentRow) {
    const base = row.storageKey.slice(0, row.storageKey.lastIndexOf("/") + 1);
    if (base) await this.storage.deletePrefix(base);
  }

  // ---------- Notifications ----------

  /** Tells the people who may verify a document that one was submitted. */
  private async tellReviewers(tx: Tx, ctx: RequestContext, doc: DocumentRow) {
    const approval = await this.approvalName(tx, ctx.tenantId, doc.approvalId);
    const { label } = await projectLabels(tx, ctx.tenantId, doc.projectId);
    const uploader = (await memberName(tx, ctx.tenantId, doc.uploadedBy)) ?? "Someone";
    await this.notifications.notify(tx, {
      tenantId: ctx.tenantId,
      kind: "statutory_document_submitted",
      recipientIds: await this.reviewers(tx, ctx.tenantId, doc.projectId, doc.uploadedBy),
      projectId: doc.projectId,
      entityType: STATUTORY_DOCUMENT_ENTITY,
      entityId: doc.id,
      actorId: ctx.identityId,
      title: `${uploader} uploaded ${doc.fileName} for ${approval}`,
      body: [`${STATUTORY_DOCUMENT_KIND_NAMES[doc.kind as keyof typeof STATUTORY_DOCUMENT_KIND_NAMES]}, waiting for verification.`, doc.referenceNo ? `Ref ${doc.referenceNo}` : null, `Open the ${label("statutory_document", "many").toLowerCase()} to verify or reject it.`]
        .filter(Boolean)
        .join("\n\n"),
    });
  }

  /** Tells the uploader that their document was verified or rejected. Never themselves: they cannot decide their own. */
  private async tellUploader(tx: Tx, ctx: RequestContext, doc: DocumentRow, decision: "verified" | "rejected", comment: string | null) {
    const approval = await this.approvalName(tx, ctx.tenantId, doc.approvalId);
    const reviewer = (ctx.identityId && (await memberName(tx, ctx.tenantId, ctx.identityId))) || "Someone";
    await this.notifications.notify(tx, {
      tenantId: ctx.tenantId,
      kind: "statutory_document_reviewed",
      recipientIds: [doc.uploadedBy],
      projectId: doc.projectId,
      entityType: STATUTORY_DOCUMENT_ENTITY,
      entityId: doc.id,
      actorId: ctx.identityId,
      title: `${reviewer} ${decision} ${doc.fileName} (${approval})`,
      body: comment,
    });
  }

  /** Tells everyone on the project who can view statutory approvals that one was granted. */
  private async tellApproved(tx: Tx, ctx: RequestContext, a: ApprovalRow) {
    await this.notifications.notify(tx, {
      tenantId: ctx.tenantId,
      kind: "statutory_approved",
      recipientIds: await this.projectPeople(tx, ctx.tenantId, a.projectId),
      projectId: a.projectId,
      entityType: STATUTORY_APPROVAL_ENTITY,
      entityId: a.id,
      actorId: ctx.identityId,
      title: `${a.name} approved by ${a.authority}`,
      body: [a.referenceNo ? `Ref ${a.referenceNo}` : null, a.approvedOn ? `Approved on ${formatDate(a.approvedOn)}` : null, a.validUntil ? `Valid until ${formatDate(a.validUntil)}` : null].filter(Boolean).join("\n") || null,
    });
  }

  /**
   * Moves an approval to `to` when its status is one of `from`, as a change by the person whose action caused it,
   * recorded in the audit log with source `auto`. Documents move the status on their own; approved and rejected are
   * set by people.
   */
  private async moveStatus(tx: Tx, ctx: RequestContext, approvalId: string, to: StatutoryApprovalStatus, from: StatutoryApprovalStatus[]) {
    const [current] = await tx
      .select({ status: statutoryApprovals.status })
      .from(statutoryApprovals)
      .where(and(eq(statutoryApprovals.id, approvalId), eq(statutoryApprovals.tenantId, ctx.tenantId)))
      .for("update");
    if (!current || !from.includes(current.status as StatutoryApprovalStatus)) return;
    await tx
      .update(statutoryApprovals)
      .set({ status: to, updatedBy: ctx.identityId, updatedAt: new Date() })
      .where(and(eq(statutoryApprovals.id, approvalId), eq(statutoryApprovals.tenantId, ctx.tenantId)));
    await this.audit.record(ctx, { action: "update_statutory_approval", entityType: "statutory_approval", entityId: approvalId, before: { status: current.status }, after: { status: to }, source: "auto" }, tx);
  }

  private async approvalName(tx: Tx, tenantId: string, id: string): Promise<string> {
    const [a] = await tx.select({ name: statutoryApprovals.name }).from(statutoryApprovals).where(and(eq(statutoryApprovals.id, id), eq(statutoryApprovals.tenantId, tenantId)));
    return a?.name ?? "an approval";
  }

  /**
   * Who may verify the uploader's document on the project: roles with approve on statutory, never the uploader.
   * Admins are asked only when nobody else can, as for approval steps, so they are not told about every project's
   * documents. Same rules as approvers in approvals.service.ts.
   */
  private async reviewers(tx: Tx, tenantId: string, projectId: string, uploaderId: string): Promise<string[]> {
    const res = await tx.execute(sql`
      select m.identity_id as id, r.key = ${ADMIN_ROLE} as admin
      from memberships m join roles r on r.tenant_id = m.tenant_id and r.key = m.role
      where m.tenant_id = ${tenantId} and m.active and m.identity_id <> ${uploaderId}
        and ${canOpenProject(tenantId, projectId)} and ${mayApprove("statutory")}
    `);
    const rows = res.rows as { id: string; admin: boolean }[];
    const named = rows.filter((r) => !r.admin);
    return (named.length ? named : rows).map((r) => r.id);
  }

  /** Everyone on the project who can view statutory approvals: the link in their notification must open for them. */
  private async projectPeople(tx: Tx, tenantId: string, projectId: string): Promise<string[]> {
    const res = await tx.execute(sql`
      select m.identity_id as id
      from memberships m join roles r on r.tenant_id = m.tenant_id and r.key = m.role
      where m.tenant_id = ${tenantId} and m.active and ${canDoOnProject(tenantId, projectId, "statutory", "view")}
    `);
    return (res.rows as { id: string }[]).map((r) => r.id);
  }
}

/** The signed-in person; these records are always someone's doing, never an API key's. */
function person(ctx: RequestContext): string {
  if (!ctx.identityId) throw new ForbiddenException("Sign in as a person to do this");
  return ctx.identityId;
}

function approvalView(r: ApprovalRow, documents: StatutoryApproval["documents"] = { submitted: 0, verified: 0, rejected: 0 }): StatutoryApproval {
  return {
    id: r.id,
    name: r.name,
    authority: r.authority,
    status: r.status as StatutoryApproval["status"],
    dueDate: r.dueDate,
    note: r.note,
    referenceNo: r.referenceNo,
    approvedOn: r.approvedOn,
    validUntil: r.validUntil,
    sortOrder: r.sortOrder,
    documents,
    updatedAt: r.updatedAt.toISOString(),
  };
}

const iso = (v: unknown) => (v == null ? null : v instanceof Date ? v.toISOString() : new Date(String(v)).toISOString());

function documentView(r: Record<string, unknown>): StatutoryDocument {
  return {
    id: String(r.id),
    approvalId: String(r.approval_id),
    kind: r.kind as StatutoryDocument["kind"],
    referenceNo: (r.reference_no as string) ?? null,
    fileName: String(r.file_name),
    contentType: String(r.content_type),
    sizeBytes: Number(r.size_bytes),
    status: r.status as StatutoryDocument["status"],
    uploadedBy: r.uploaded_by ? { id: String(r.uploaded_by), name: String(r.uploaded_by_name ?? "") } : null,
    uploadedAt: iso(r.uploaded_at),
    reviewedBy: r.reviewed_by ? { id: String(r.reviewed_by), name: String(r.reviewed_by_name ?? "") } : null,
    reviewedAt: iso(r.reviewed_at),
    reviewComment: (r.review_comment as string) ?? null,
    replacesId: (r.replaces_id as string) ?? null,
    replacedBy: r.replaced_by ? { id: String(r.replaced_by), fileName: String(r.replaced_by_file_name ?? "") } : null,
  };
}
