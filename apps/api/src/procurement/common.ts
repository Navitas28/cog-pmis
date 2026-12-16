import { ConflictException, NotFoundException } from "@nestjs/common";
import { type ApprovalStepDef, type ModuleKey } from "@pmis/shared";
import { sql } from "drizzle-orm";
import type { ApprovableRecordType, ApprovalRequestRef, Tx } from "../approvals/approval-registry";
import type { Db } from "../common/db.module";
import { isUuid } from "../common/ids";
import type { RequestContext } from "../common/request-context";

export type Conn = Db | Tx;

/** The next number of a document kind in a project, from 1. Serialised per kind and project, so two people never get the same number. */
export async function nextNumber(tx: Tx, table: string, tenantId: string, projectId: string): Promise<number> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${table + ":" + projectId}, 0))`);
  const res = await tx.execute(sql`select coalesce(max(number), 0) + 1 as n from ${sql.identifier(table)} where tenant_id = ${tenantId} and project_id = ${projectId}`);
  return Number((res.rows[0] as { n: string | number }).n);
}

/** "PR-004": the prefix and the number padded to three digits. */
export const docCode = (prefix: string, n: number) => `${prefix}-${String(n).padStart(3, "0")}`;

export const iso = (v: unknown) => (v === null || v === undefined ? null : new Date(v as string).toISOString());
/** A date column as YYYY-MM-DD: the pg driver returns it as a Date at local midnight, or a string when cast. */
export const day = (v: unknown): string | null => {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, "0")}-${String(v.getDate()).padStart(2, "0")}`;
  return String(v).slice(0, 10);
};
export const text = (v: unknown) => (v === null || v === undefined ? null : String(v));

/** A row of a project table by id and tenant, optionally locked; 404 with the kind's name when there is none. */
export async function findRow(db: Conn, table: string, kind: string, tenantId: string, projectId: string, id: string, lock = false): Promise<Record<string, unknown>> {
  if (!isUuid(id)) throw new NotFoundException(`${kind} not found`);
  const res = await db.execute(sql`select * from ${sql.identifier(table)} where id = ${id} and tenant_id = ${tenantId} and project_id = ${projectId} ${lock ? sql`for update` : sql``}`);
  const row = res.rows[0] as Record<string, unknown> | undefined;
  if (!row) throw new NotFoundException(`${kind} not found`);
  return row;
}

/** The first step: a project manager other than the person who prepared the record (same default as BOQ confirmation). */
export const MANAGER_STEP: ApprovalStepDef[] = [{ name: "Project manager", approver: { kind: "role", role: "project_manager" }, minAmount: null }];

export interface DocApprovalConfig {
  recordType: string;
  labelKey: string;
  module: ModuleKey;
  table: string;
  kind: string;
  /** The status a record has while it is in approval and once approved. */
  approvedStatus: string;
  /** Where a rejected record goes: a terminal status, or draft when the status list has none. */
  rejectedStatus: string;
  /** Checks the locked record can go to approval and describes it. Throw to refuse. */
  describe(ctx: RequestContext, tx: Tx, row: Record<string, unknown>): Promise<{ title: string; amount: string | null }>;
  /** Runs inside the engine's transaction once the last step approved. */
  afterApproved?(ctx: RequestContext, tx: Tx, request: ApprovalRequestRef, row: Record<string, unknown>): Promise<void>;
  defaultSteps?: ApprovalStepDef[];
  /** Statuses a record may be submitted from; draft only unless given. */
  submitFrom?: string[];
}

/**
 * Approval hooks shared by the order and client billing documents (ADR 0011, "How to make a record approvable"):
 * submitting locks the record, approval takes effect, rejection ends it or returns it to draft, a request for changes
 * returns it to draft.
 */
export function docApproval(cfg: DocApprovalConfig, audit: { record(ctx: RequestContext, e: { action: string; entityType: string; entityId: string; after?: unknown }, tx: Tx): Promise<void> }): ApprovableRecordType {
  const set = (tx: Tx, ctx: RequestContext, id: string, status: string, extra = sql``) =>
    tx.execute(sql`update ${sql.identifier(cfg.table)} set status = ${status} ${extra} where id = ${id} and tenant_id = ${ctx.tenantId}`);
  return {
    recordType: cfg.recordType,
    labelKey: cfg.labelKey,
    module: cfg.module,
    defaultSteps: cfg.defaultSteps ?? MANAGER_STEP,
    async prepareSubmission(ctx, tx, ref) {
      const row = await findRow(tx, cfg.table, cfg.kind, ctx.tenantId, ref.projectId, ref.recordId, true);
      if (!(cfg.submitFrom ?? ["draft"]).includes(String(row.status))) throw new ConflictException(`Only a draft ${cfg.kind.toLowerCase()} can be submitted`);
      const described = await cfg.describe(ctx, tx, row);
      await set(tx, ctx, ref.recordId, "submitted");
      return described;
    },
    async onApproved(ctx, tx, request) {
      const row = await findRow(tx, cfg.table, cfg.kind, ctx.tenantId, request.projectId, request.recordId, true);
      await set(tx, ctx, request.recordId, cfg.approvedStatus);
      await cfg.afterApproved?.(ctx, tx, request, row);
      await audit.record(ctx, { action: `${cfg.recordType}_approved`, entityType: cfg.recordType, entityId: request.recordId, after: { approvalRequestId: request.id } }, tx);
    },
    async onRejected(ctx, tx, request) {
      await set(tx, ctx, request.recordId, cfg.rejectedStatus);
      await audit.record(ctx, { action: `${cfg.recordType}_rejected`, entityType: cfg.recordType, entityId: request.recordId, after: { approvalRequestId: request.id } }, tx);
    },
    async onChangesRequested(ctx, tx, request) {
      await set(tx, ctx, request.recordId, "draft");
      await audit.record(ctx, { action: `${cfg.recordType}_changes_requested`, entityType: cfg.recordType, entityId: request.recordId, after: { approvalRequestId: request.id } }, tx);
    },
  };
}
