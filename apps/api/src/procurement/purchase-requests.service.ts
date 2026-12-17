import { BadRequestException, ConflictException, Injectable, type OnModuleInit } from "@nestjs/common";
import { decimal, fulfilmentOf, type FulfilmentStatus, type PurchaseRequestInput, type PurchaseRequestStatus } from "@pmis/shared";
import { sql } from "drizzle-orm";
import { ApprovalRegistry, type Tx } from "../approvals/approval-registry";
import { ApprovalsService } from "../approvals/approvals.service";
import { AuditService } from "../common/audit.service";
import { InjectDb, type Db } from "../common/db.module";
import type { RequestContext } from "../common/request-context";
import { ProjectAccessService } from "../projects/project-access.service";
import { type Conn, day, docApproval, docCode, findRow, iso, nextNumber, text } from "./common";

export const PURCHASE_REQUEST_RECORD = "purchase_request";

export interface RequestLineView {
  id: string;
  boqItemId: string | null;
  itemCode: string | null;
  itemName: string | null;
  costCode: string | null;
  description: string;
  unit: string | null;
  quantity: string;
  /** On orders that are not cancelled. */
  orderedQty: string;
  remaining: string;
}

export interface PurchaseRequestView {
  id: string;
  number: number;
  code: string;
  name: string;
  type: string;
  status: PurchaseRequestStatus;
  /** Null until the request is approved. */
  fulfilment: FulfilmentStatus | null;
  dueDate: string | null;
  note: string | null;
  requestedBy: { id: string; name: string } | null;
  requestDate: string;
  lineCount: number;
  /** Quantity of the lines at their BOQ items' budget rates (cost). */
  estimate: string;
  lines?: RequestLineView[];
}

/** Lines of the requests (all of the project, or one), with what is on orders. */
async function lineViews(db: Conn, tenantId: string, projectId: string, requestId?: string) {
  const res = await db.execute(sql`
    select l.*, b.code as item_code, b.name as item_name, b.budget_rate::text as budget_rate,
      coalesce((select sum(ol.quantity) from vendor_order_lines ol join vendor_orders o on o.id = ol.order_id and o.tenant_id = ol.tenant_id
                where ol.request_line_id = l.id and ol.tenant_id = l.tenant_id and o.status <> 'cancelled'), 0)::text as ordered
    from purchase_request_lines l
    join purchase_requests r on r.id = l.request_id and r.tenant_id = l.tenant_id
    left join boq_items b on b.id = l.boq_item_id and b.tenant_id = l.tenant_id
    where l.tenant_id = ${tenantId} and r.project_id = ${projectId} ${requestId ? sql`and r.id = ${requestId}` : sql``}
    order by l.sort`);
  return (res.rows as Record<string, unknown>[]).map((r) => ({
    requestId: String(r.request_id),
    budgetRate: text(r.budget_rate),
    view: {
      id: String(r.id),
      boqItemId: text(r.boq_item_id),
      itemCode: text(r.item_code),
      itemName: text(r.item_name),
      costCode: text(r.cost_code),
      description: String(r.description),
      unit: text(r.unit),
      quantity: decimal.norm(String(r.quantity)),
      orderedQty: decimal.norm(String(r.ordered)),
      remaining: decimal.cmp(String(r.quantity), String(r.ordered)) > 0 ? decimal.sub(String(r.quantity), String(r.ordered)) : "0",
    } satisfies RequestLineView,
  }));
}

/** Items of the project: a request, order or proposal may name only these. */
export async function checkItemsOfProject(db: Conn, tenantId: string, projectId: string, ids: (string | undefined)[]) {
  const unique = [...new Set(ids.filter((i): i is string => !!i))];
  if (!unique.length) return;
  const res = await db.execute(sql`select id from boq_items where tenant_id = ${tenantId} and project_id = ${projectId} and id in ${sql`(${sql.join(unique.map((i) => sql`${i}::uuid`), sql`, `)})`}`);
  if (res.rows.length !== unique.length) throw new BadRequestException("A BOQ item is not in this project");
}

/**
 * Purchase requests (domain model 14): what site needs, approved before anything is ordered. Lines name a BOQ item or a
 * cost code. Ordering against a request is capped at the approved quantity (ADR 0032).
 */
@Injectable()
export class PurchaseRequestsService implements OnModuleInit {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly access: ProjectAccessService,
    private readonly audit: AuditService,
    private readonly approvals: ApprovalsService,
    private readonly registry: ApprovalRegistry,
  ) {}

  onModuleInit() {
    this.registry.register(
      docApproval(
        {
          recordType: PURCHASE_REQUEST_RECORD,
          labelKey: "purchase_request",
          module: "purchase_requests",
          table: "purchase_requests",
          kind: "Purchase request",
          approvedStatus: "approved",
          rejectedStatus: "rejected",
          describe: async (_ctx, tx, row) => {
            const n = await tx.execute(sql`select count(*)::int as n from purchase_request_lines where request_id = ${String(row.id)} and tenant_id = ${String(row.tenant_id)}`);
            if (!(n.rows[0] as { n: number }).n) throw new ConflictException("Add at least one line before submitting");
            return { title: `${docCode("PR", Number(row.number))} ${String(row.name)}`, amount: null };
          },
        },
        this.audit,
      ),
    );
  }

  async list(ctx: RequestContext, projectId: string): Promise<PurchaseRequestView[]> {
    await this.access.get(ctx, projectId);
    return this.views(this.db, ctx.tenantId, projectId);
  }

  async get(ctx: RequestContext, projectId: string, id: string): Promise<PurchaseRequestView> {
    await this.access.get(ctx, projectId);
    await findRow(this.db, "purchase_requests", "Purchase request", ctx.tenantId, projectId, id);
    return (await this.views(this.db, ctx.tenantId, projectId, id, true))[0]!;
  }

  async create(ctx: RequestContext, projectId: string, input: PurchaseRequestInput): Promise<PurchaseRequestView> {
    await this.access.get(ctx, projectId);
    const id = await this.db.transaction(async (tx) => {
      await checkItemsOfProject(tx, ctx.tenantId, projectId, input.lines.map((l) => l.boqItemId));
      const number = await nextNumber(tx, "purchase_requests", ctx.tenantId, projectId);
      const res = await tx.execute(sql`
        insert into purchase_requests (tenant_id, project_id, number, name, type, due_date, note, created_by)
        values (${ctx.tenantId}, ${projectId}, ${number}, ${input.name}, ${input.type}, ${input.dueDate ?? null}, ${input.note || null}, ${ctx.identityId}) returning id`);
      const rid = String((res.rows[0] as { id: string }).id);
      await this.insertLines(tx, ctx.tenantId, rid, input);
      await this.audit.record(ctx, { action: "create", entityType: PURCHASE_REQUEST_RECORD, entityId: rid, after: { number, name: input.name } }, tx);
      return rid;
    });
    return this.get(ctx, projectId, id);
  }

  async update(ctx: RequestContext, projectId: string, id: string, input: PurchaseRequestInput): Promise<PurchaseRequestView> {
    await this.access.get(ctx, projectId);
    await this.db.transaction(async (tx) => {
      const row = await findRow(tx, "purchase_requests", "Purchase request", ctx.tenantId, projectId, id, true);
      if (row.status !== "draft") throw new ConflictException("Only a draft request can be changed");
      await checkItemsOfProject(tx, ctx.tenantId, projectId, input.lines.map((l) => l.boqItemId));
      await tx.execute(sql`update purchase_requests set name = ${input.name}, type = ${input.type}, due_date = ${input.dueDate ?? null}, note = ${input.note || null} where id = ${id} and tenant_id = ${ctx.tenantId}`);
      await tx.execute(sql`delete from purchase_request_lines where request_id = ${id} and tenant_id = ${ctx.tenantId}`);
      await this.insertLines(tx, ctx.tenantId, id, input);
      await this.audit.record(ctx, { action: "update", entityType: PURCHASE_REQUEST_RECORD, entityId: id, after: { name: input.name } }, tx);
    });
    return this.get(ctx, projectId, id);
  }

  async remove(ctx: RequestContext, projectId: string, id: string): Promise<void> {
    await this.access.get(ctx, projectId);
    await this.db.transaction(async (tx) => {
      const row = await findRow(tx, "purchase_requests", "Purchase request", ctx.tenantId, projectId, id, true);
      if (row.status !== "draft") throw new ConflictException("Only a draft request can be deleted; cancel an approved one instead");
      await tx.execute(sql`delete from purchase_requests where id = ${id} and tenant_id = ${ctx.tenantId}`);
      await this.audit.record(ctx, { action: "delete", entityType: PURCHASE_REQUEST_RECORD, entityId: id }, tx);
    });
  }

  /** An approved request nothing was ordered against, or a draft, is cancelled and kept as a record. */
  async cancel(ctx: RequestContext, projectId: string, id: string): Promise<PurchaseRequestView> {
    await this.access.get(ctx, projectId);
    await this.db.transaction(async (tx) => {
      const row = await findRow(tx, "purchase_requests", "Purchase request", ctx.tenantId, projectId, id, true);
      if (row.status !== "draft" && row.status !== "approved") throw new ConflictException("Only a draft or approved request can be cancelled");
      const lines = await lineViews(tx, ctx.tenantId, projectId, id);
      if (lines.some((l) => decimal.cmp(l.view.orderedQty, "0") > 0)) throw new ConflictException("Orders were placed against this request; cancel them first");
      await tx.execute(sql`update purchase_requests set status = 'cancelled' where id = ${id} and tenant_id = ${ctx.tenantId}`);
      await this.audit.record(ctx, { action: "cancel", entityType: PURCHASE_REQUEST_RECORD, entityId: id }, tx);
    });
    return this.get(ctx, projectId, id);
  }

  async submit(ctx: RequestContext, projectId: string, id: string, note?: string) {
    await this.access.get(ctx, projectId);
    await findRow(this.db, "purchase_requests", "Purchase request", ctx.tenantId, projectId, id);
    return this.approvals.submit(ctx, { recordType: PURCHASE_REQUEST_RECORD, projectId, recordId: id, note });
  }

  // ---------- internals ----------

  private async insertLines(tx: Tx, tenantId: string, requestId: string, input: PurchaseRequestInput) {
    for (const [i, l] of input.lines.entries()) {
      await tx.execute(sql`
        insert into purchase_request_lines (tenant_id, request_id, sort, boq_item_id, cost_code, description, unit, quantity)
        values (${tenantId}, ${requestId}, ${i}, ${l.boqItemId ?? null}, ${l.costCode || null}, ${l.description}, ${l.unit || null}, ${l.quantity})`);
    }
  }

  private async views(db: Conn, tenantId: string, projectId: string, onlyId?: string, withLines = false): Promise<PurchaseRequestView[]> {
    const res = await db.execute(sql`
      select r.*, i.name as creator_name from purchase_requests r left join identities i on i.id = r.created_by
      where r.tenant_id = ${tenantId} and r.project_id = ${projectId} ${onlyId ? sql`and r.id = ${onlyId}` : sql``} order by r.number desc`);
    const lines = await lineViews(db, tenantId, projectId, onlyId);
    return (res.rows as Record<string, unknown>[]).map((r) => {
      const mine = lines.filter((l) => l.requestId === String(r.id));
      const estimate = decimal.sum(mine.map((l) => (l.budgetRate ? decimal.mul(l.view.quantity, l.budgetRate) : "0")));
      let fulfilment: FulfilmentStatus | null = null;
      if (r.status === "approved") {
        const requested = mine.map((l) => l.view.quantity);
        const ordered = mine.map((l) => (decimal.cmp(l.view.orderedQty, l.view.quantity) > 0 ? l.view.quantity : l.view.orderedQty));
        const all = fulfilmentOf(decimal.sum(requested), decimal.sum(ordered));
        fulfilment = all === "fulfilled" && mine.some((l) => decimal.cmp(l.view.orderedQty, l.view.quantity) < 0) ? "partial" : all;
      }
      return {
        id: String(r.id),
        number: Number(r.number),
        code: docCode("PR", Number(r.number)),
        name: String(r.name),
        type: String(r.type),
        status: r.status as PurchaseRequestStatus,
        fulfilment,
        dueDate: day(r.due_date),
        note: text(r.note),
        requestedBy: r.created_by ? { id: String(r.created_by), name: String(r.creator_name) } : null,
        requestDate: iso(r.created_at)!,
        lineCount: mine.length,
        estimate,
        ...(withLines ? { lines: mine.map((l) => l.view) } : {}),
      };
    });
  }
}
