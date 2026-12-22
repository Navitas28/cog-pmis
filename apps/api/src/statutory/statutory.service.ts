import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, type OnModuleDestroy, type OnModuleInit } from "@nestjs/common";
import {
  can,
  STATUTORY_DOC_EXTENSIONS,
  type StatutoryApproval,
  type StatutoryApprovalInput,
  type StatutoryApprovalUpdateInput,
  type StatutoryDocMimeType,
  type StatutoryDocument,
  type StatutoryDocumentUploadInput,
} from "@pmis/shared";
import { randomUUID } from "node:crypto";
import { and, asc, eq, lt, sql } from "drizzle-orm";
import { AuditService } from "../common/audit.service";
import { InjectDb, type Db } from "../common/db.module";
import { isUuid } from "../common/ids";
import type { RequestContext } from "../common/request-context";
import { statutoryApprovals, statutoryDocuments } from "../db/schema";
import { ProjectAccessService } from "../projects/project-access.service";
import { statutoryApprovalPrefix, statutoryDocumentKey } from "../storage/keys";
import { StorageService } from "../storage/storage.service";

/** Uploads not completed within this time are removed with their bytes. */
const UPLOADING_TTL_MS = 24 * 60 * 60 * 1000;
const SWEEP_EVERY_MS = 60 * 60 * 1000;

type ApprovalRow = typeof statutoryApprovals.$inferSelect;
type DocumentRow = typeof statutoryDocuments.$inferSelect;

/** The type a file's first bytes show, among the types statutory documents may have; null for anything else. */
export function documentTypeOf(bytes: Buffer): StatutoryDocMimeType | null {
  if (bytes.length >= 5 && bytes.subarray(0, 5).toString("latin1") === "%PDF-") return "application/pdf";
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (bytes.length >= 12 && bytes.subarray(0, 4).toString("latin1") === "RIFF" && bytes.subarray(8, 12).toString("latin1") === "WEBP") return "image/webp";
  return null;
}

/**
 * Statutory approvals of a project and the documents behind them (domain model 16.1, ADR 0035).
 * Documents are uploaded straight to object storage with signed links (ADR 0008), checked by their bytes, and then
 * verified or rejected by a second person: whoever uploaded a document never decides on it.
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
      select approval_id, status, count(*)::int as n from statutory_documents
      where tenant_id = ${ctx.tenantId} and project_id = ${projectId} and status <> 'uploading'
      group by approval_id, status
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
      return approvalView(row);
    });
  }

  async update(ctx: RequestContext, projectId: string, id: string, input: StatutoryApprovalUpdateInput): Promise<StatutoryApproval> {
    await this.access.get(ctx, projectId);
    const before = await this.approval(ctx, projectId, id);
    return this.db.transaction(async (tx) => {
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
      return approvalView(row);
    });
  }

  /** Deletes an approval with its documents and their files. Refused once any document is verified: that is evidence. */
  async remove(ctx: RequestContext, projectId: string, id: string) {
    await this.access.get(ctx, projectId);
    const row = await this.approval(ctx, projectId, id);
    const verified = await this.db
      .select({ id: statutoryDocuments.id })
      .from(statutoryDocuments)
      .where(and(eq(statutoryDocuments.tenantId, ctx.tenantId), eq(statutoryDocuments.approvalId, id), eq(statutoryDocuments.status, "verified")))
      .limit(1);
    if (verified.length) throw new ConflictException("This approval has verified documents and cannot be deleted");
    await this.db.transaction(async (tx) => {
      await tx.delete(statutoryApprovals).where(and(eq(statutoryApprovals.id, id), eq(statutoryApprovals.tenantId, ctx.tenantId)));
      await this.audit.record(ctx, { action: "delete_statutory_approval", entityType: "statutory_approval", entityId: id, before: { name: row.name, authority: row.authority, status: row.status } }, tx);
    });
    await this.storage.deletePrefix(statutoryApprovalPrefix(ctx.tenantId, projectId, id)).catch((e) => this.log.warn(`Files of statutory approval ${id} were not deleted: ${e}`));
  }

  // ---------- Documents ----------

  async documents(ctx: RequestContext, projectId: string, approvalId: string): Promise<StatutoryDocument[]> {
    await this.access.get(ctx, projectId);
    await this.approval(ctx, projectId, approvalId);
    const res = await this.db.execute(sql`
      select d.id, d.approval_id, d.kind, d.reference_no, d.file_name, d.content_type, d.size_bytes, d.status, d.uploaded_by, u.name as uploaded_by_name, d.uploaded_at,
             d.reviewed_by, r.name as reviewed_by_name, d.reviewed_at, d.review_comment, d.replaces_id
      from statutory_documents d
      left join identities u on u.id = d.uploaded_by
      left join identities r on r.id = d.reviewed_by
      where d.tenant_id = ${ctx.tenantId} and d.project_id = ${projectId} and d.approval_id = ${approvalId} and d.status <> 'uploading'
      order by d.uploaded_at desc nulls last, d.created_at desc
    `);
    return (res.rows as Record<string, unknown>[]).map(documentView);
  }

  /** Step 1: records the document as uploading and returns a signed link that accepts exactly this size and type. */
  async createUpload(ctx: RequestContext, projectId: string, approvalId: string, input: StatutoryDocumentUploadInput) {
    await this.access.get(ctx, projectId);
    await this.approval(ctx, projectId, approvalId);
    if (input.replacesId) {
      const old = await this.document(ctx, projectId, input.replacesId);
      if (old.approvalId !== approvalId) throw new BadRequestException("The document to replace belongs to another approval");
      if (old.status !== "rejected") throw new BadRequestException("Only a rejected document can be replaced");
    }
    const uploader = person(ctx);
    const id = randomUUID();
    const storageKey = statutoryDocumentKey(ctx.tenantId, projectId, approvalId, id, STATUTORY_DOC_EXTENSIONS[input.contentType]);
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
    return { documentId: id, method: "PUT" as const, url: await this.storage.uploadUrl(storageKey, input.size, input.contentType), headers: { "content-type": input.contentType } };
  }

  /**
   * Step 2: checks the uploaded bytes and submits the document for verification. A file that is missing, has another
   * size than announced or is not what its type says is removed and refused.
   */
  async complete(ctx: RequestContext, projectId: string, documentId: string): Promise<StatutoryDocument> {
    await this.access.get(ctx, projectId);
    const row = await this.document(ctx, projectId, documentId, true);
    if (row.uploadedBy !== ctx.identityId) throw new ForbiddenException("Only the person who uploaded a document can submit it");
    if (row.status !== "uploading") return this.documentById(ctx, documentId);
    const problem = await this.check(row);
    if (problem) {
      await this.removeRow(row);
      throw new BadRequestException(`${row.fileName}: ${problem}`);
    }
    await this.db.transaction(async (tx) => {
      await tx
        .update(statutoryDocuments)
        .set({ status: "submitted", uploadedAt: new Date() })
        .where(and(eq(statutoryDocuments.id, documentId), eq(statutoryDocuments.tenantId, ctx.tenantId)));
      await this.audit.record(
        ctx,
        { action: "submit_statutory_document", entityType: "statutory_document", entityId: documentId, after: { approvalId: row.approvalId, kind: row.kind, referenceNo: row.referenceNo, fileName: row.fileName, replacesId: row.replacesId } },
        tx,
      );
    });
    return this.documentById(ctx, documentId);
  }

  /** Verifies or rejects a submitted document. Never by its uploader; a decided document is not decided again. */
  async decide(ctx: RequestContext, projectId: string, documentId: string, decision: "verified" | "rejected", comment: string | null): Promise<StatutoryDocument> {
    await this.access.get(ctx, projectId);
    const row = await this.document(ctx, projectId, documentId);
    if (row.uploadedBy === ctx.identityId) throw new ForbiddenException("You uploaded this document, so someone else must verify it");
    if (row.status !== "submitted") throw new ConflictException(`This document is already ${row.status}`);
    await this.db.transaction(async (tx) => {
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
    });
    return this.documentById(ctx, documentId);
  }

  /** A signed link to a document's bytes, opened in the browser or downloaded. */
  async fileUrl(ctx: RequestContext, projectId: string, documentId: string, download: boolean) {
    await this.access.get(ctx, projectId);
    const row = await this.document(ctx, projectId, documentId);
    return this.storage.downloadUrl(row.storageKey, { contentType: row.contentType, fileName: row.fileName, attachment: download });
  }

  /**
   * Deletes a document that is not verified: your own with create on the module, anyone's with delete.
   * Verified documents are evidence and stay.
   */
  async removeDocument(ctx: RequestContext, projectId: string, documentId: string) {
    await this.access.get(ctx, projectId);
    const row = await this.document(ctx, projectId, documentId, true);
    const own = row.uploadedBy === ctx.identityId;
    if (!own && !can(ctx.access, "statutory", "delete")) throw new ForbiddenException("You can delete only documents you uploaded");
    if (row.status === "verified") throw new ConflictException("A verified document cannot be deleted");
    await this.removeRow(row);
    await this.audit.record(ctx, { action: "delete_statutory_document", entityType: "statutory_document", entityId: documentId, before: { approvalId: row.approvalId, fileName: row.fileName, status: row.status } });
  }

  /** Removes uploads that were never completed, with any bytes that reached storage. */
  async sweepUploading(olderThan = new Date(Date.now() - UPLOADING_TTL_MS)) {
    const stale = await this.db
      .select()
      .from(statutoryDocuments)
      .where(and(eq(statutoryDocuments.status, "uploading"), lt(statutoryDocuments.createdAt, olderThan)))
      .limit(500);
    for (const row of stale) await this.removeRow(row);
    return stale.length;
  }

  // ---------- Helpers ----------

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
    const res = await this.db.execute(sql`
      select d.id, d.approval_id, d.kind, d.reference_no, d.file_name, d.content_type, d.size_bytes, d.status, d.uploaded_by, u.name as uploaded_by_name, d.uploaded_at,
             d.reviewed_by, r.name as reviewed_by_name, d.reviewed_at, d.review_comment, d.replaces_id
      from statutory_documents d
      left join identities u on u.id = d.uploaded_by
      left join identities r on r.id = d.reviewed_by
      where d.tenant_id = ${ctx.tenantId} and d.id = ${id}
    `);
    return documentView(res.rows[0] as Record<string, unknown>);
  }

  /** Why the uploaded bytes are refused, or null when they are what was announced. */
  private async check(row: DocumentRow): Promise<string | null> {
    const head = await this.storage.head(row.storageKey);
    if (!head) return "the upload did not finish";
    if (head.size !== row.sizeBytes) return "the uploaded size does not match";
    const type = documentTypeOf(await this.storage.get(row.storageKey, 16));
    if (!type) return "not a PDF, JPEG, PNG or WebP file";
    if (type !== row.contentType) return "the file's contents do not match its type";
    return null;
  }

  private async removeRow(row: DocumentRow) {
    const base = row.storageKey.slice(0, row.storageKey.lastIndexOf("/") + 1);
    if (base) await this.storage.deletePrefix(base);
    await this.db.delete(statutoryDocuments).where(and(eq(statutoryDocuments.id, row.id), eq(statutoryDocuments.tenantId, row.tenantId)));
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
  };
}
