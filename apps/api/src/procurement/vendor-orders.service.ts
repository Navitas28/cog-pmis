import { BadRequestException, ConflictException, Injectable, NotFoundException, type OnModuleInit } from "@nestjs/common";
import { decimal, lineAmounts, type OrderProgressInput, type OrderProgressKind, type VendorOrderInput, type VendorOrderStatus } from "@pmis/shared";
import { sql } from "drizzle-orm";
import { ApprovalRegistry, type Tx } from "../approvals/approval-registry";
import { ApprovalsService } from "../approvals/approvals.service";
import { AuditService } from "../common/audit.service";
import { todayIn } from "../common/dates";
import { InjectDb, type Db } from "../common/db.module";
import type { RequestContext } from "../common/request-context";
import { ProjectAccessService } from "../projects/project-access.service";
import { type Conn, day, docApproval, docCode, findRow, iso, nextNumber, text } from "./common";
import { checkItemsOfProject } from "./purchase-requests.service";
import { checkVendor } from "./vendor-proposals.service";

export const VENDOR_ORDER_RECORD = "vendor_order";

export interface OrderLineView {
  id: string;
  requestLineId: string | null;
  boqItemId: string | null;
  itemCode: string | null;
  itemName: string | null;
  costCode: string | null;
  description: string;
  unit: string | null;
  quantity: string;
  rate: string;
  gstPercent: string;
  amount: string;
  gst: string;
  total: string;
  receivedQty: string;
  executed: string;
  /** On submitted and approved invoices, less credit notes. */
  invoicedQty: string;
  /** Domain model 10.3 budget guardrails, shown as warnings: the rate is above the item's budget rate, or all orders for the item exceed its budget quantity. */
  overBudgetRate: boolean;
  overBudgetQuantity: boolean;
}

export interface VendorOrderView {
  id: string;
  number: number;
  code: string;
  contractId: string;
  partyId: string;
  vendorName: string;
  vendorTaxId: string | null;
  type: string;
  status: VendorOrderStatus;
  issueDate: string;
  dueDate: string | null;
  requestId: string | null;
  requestCode: string | null;
  proposalId: string | null;
  proposalCode: string | null;
  billingEntity: string | null;
  billingGstNumber: string | null;
  shippingAddress: string | null;
  contactName: string | null;
  creditDays: number;
  note: string | null;
  sentAt: string | null;
  issuedBy: { id: string; name: string } | null;
  lineCount: number;
  amount: string;
  gst: string;
  total: string;
  /** Approved invoices less credit notes, and what was paid against them. */
  invoiced: string;
  paid: string;
  outstanding: string;
  /** Share of the order's value received or executed, 0 to 100. */
  progress: number;
  /** Days past the due date while the order is open. */
  delayDays: number;
  lines?: OrderLineView[];
}

export interface ProgressEntryView {
  id: string;
  lineId: string;
  lineDescription: string;
  kind: OrderProgressKind;
  quantity: string;
  recordedOn: string;
  note: string | null;
  recordedBy: string | null;
}

/** Orders in these statuses count toward what was ordered against a request and an item. */
const LIVE = sql`('draft', 'submitted', 'approved', 'sent', 'closed')`;

/**
 * Line quantities with what was received, executed and invoiced: the three sides of the three-way match (domain model 13).
 * Invoiced counts submitted and approved invoices, less credit notes, and leaves out the invoice given by `exceptInvoice`.
 */
export async function orderLineViews(db: Conn, tenantId: string, projectId: string, orderId?: string, exceptInvoice?: string): Promise<(OrderLineView & { orderId: string })[]> {
  const res = await db.execute(sql`
    select l.*, b.code as item_code, b.name as item_name, b.budget_rate::text as budget_rate, b.budget_quantity::text as budget_quantity,
      coalesce((select sum(p.quantity) from vendor_order_progress p where p.line_id = l.id and p.tenant_id = l.tenant_id and p.kind = 'received'), 0)::text as received,
      coalesce((select sum(p.quantity) from vendor_order_progress p where p.line_id = l.id and p.tenant_id = l.tenant_id and p.kind = 'executed'), 0)::text as executed,
      coalesce((select sum(case when i.kind = 'credit_note' then -il.quantity else il.quantity end) from vendor_invoice_lines il join vendor_invoices i on i.id = il.invoice_id and i.tenant_id = il.tenant_id
                where il.order_line_id = l.id and il.tenant_id = l.tenant_id and i.status in ('submitted', 'approved') ${exceptInvoice ? sql`and i.id <> ${exceptInvoice}` : sql``}), 0)::text as invoiced,
      case when l.boq_item_id is null then 0 else coalesce((select sum(x.quantity) from vendor_order_lines x join vendor_orders xo on xo.id = x.order_id and xo.tenant_id = x.tenant_id
                where x.boq_item_id = l.boq_item_id and x.tenant_id = l.tenant_id and xo.project_id = o.project_id and xo.status in ${LIVE}), 0) end::text as item_ordered
    from vendor_order_lines l join vendor_orders o on o.id = l.order_id and o.tenant_id = l.tenant_id
    left join boq_items b on b.id = l.boq_item_id and b.tenant_id = l.tenant_id
    where l.tenant_id = ${tenantId} and o.project_id = ${projectId} ${orderId ? sql`and l.order_id = ${orderId}` : sql``}
    order by l.order_id, l.sort`);
  return (res.rows as Record<string, unknown>[]).map((r) => {
    const quantity = decimal.norm(String(r.quantity));
    const rate = decimal.norm(String(r.rate));
    const gstPercent = decimal.norm(String(r.gst_percent));
    const a = lineAmounts(quantity, rate, gstPercent);
    return {
      orderId: String(r.order_id),
      id: String(r.id),
      requestLineId: text(r.request_line_id),
      boqItemId: text(r.boq_item_id),
      itemCode: text(r.item_code),
      itemName: text(r.item_name),
      costCode: text(r.cost_code),
      description: String(r.description),
      unit: text(r.unit),
      quantity,
      rate,
      gstPercent,
      amount: a.base,
      gst: a.gst,
      total: a.total,
      receivedQty: decimal.norm(String(r.received)),
      executed: decimal.norm(String(r.executed)),
      invoicedQty: decimal.norm(String(r.invoiced)),
      overBudgetRate: r.budget_rate !== null && decimal.cmp(rate, String(r.budget_rate)) > 0,
      overBudgetQuantity: r.budget_quantity !== null && decimal.cmp(String(r.item_ordered), String(r.budget_quantity)) > 0,
    };
  });
}

/** The vendor's downstream contract on the project, made with the first order. */
async function vendorContract(tx: Tx, tenantId: string, projectId: string, partyId: string): Promise<string> {
  const found = await tx.execute(sql`select id from contracts where tenant_id = ${tenantId} and project_id = ${projectId} and direction = 'downstream' and party_id = ${partyId} limit 1`);
  if (found.rows[0]) return String((found.rows[0] as { id: string }).id);
  const n = await tx.execute(sql`select count(*)::int as n from contracts where tenant_id = ${tenantId} and project_id = ${projectId} and direction = 'downstream'`);
  const party = await tx.execute(sql`select name from parties where id = ${partyId} and tenant_id = ${tenantId}`);
  const made = await tx.execute(sql`
    insert into contracts (tenant_id, project_id, party_id, direction, contract_type, code, name)
    values (${tenantId}, ${projectId}, ${partyId}, 'downstream', 'item_rate', ${"V" + ((n.rows[0] as { n: number }).n + 1)}, ${String((party.rows[0] as { name: string }).name)}) returning id`);
  return String((made.rows[0] as { id: string }).id);
}

/**
 * Vendor orders (domain model 14, ADR 0032): an order to a vendor on its downstream contract, with lines on BOQ items or
 * cost codes. Approved through the engine, then sent. What is received and executed is recorded as entries on the
 * lines; invoices are checked against them. Budget guardrails warn (domain model 10.3).
 */
@Injectable()
export class VendorOrdersService implements OnModuleInit {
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
          recordType: VENDOR_ORDER_RECORD,
          labelKey: "vendor_order",
          module: "vendor_orders",
          table: "vendor_orders",
          kind: "Vendor order",
          approvedStatus: "approved",
          rejectedStatus: "draft",
          describe: async (ctx, tx, row) => {
            const lines = await orderLineViews(tx, ctx.tenantId, String(row.project_id), String(row.id));
            if (!lines.length) throw new ConflictException("Add at least one line before submitting");
            // The cap is checked again at submit, under the request's lock: another order may have been saved since this one was.
            if (row.request_id) await this.checkRequestCap(tx, ctx.tenantId, String(row.project_id), String(row.request_id), lines, String(row.id));
            return { title: `${docCode("PO", Number(row.number))}`, amount: decimal.sum(lines.map((l) => l.total)) };
          },
        },
        this.audit,
      ),
    );
  }

  async list(ctx: RequestContext, projectId: string): Promise<VendorOrderView[]> {
    const project = await this.access.get(ctx, projectId);
    return this.views(this.db, ctx.tenantId, projectId, todayIn(project.timezone));
  }

  async get(ctx: RequestContext, projectId: string, id: string): Promise<VendorOrderView> {
    const project = await this.access.get(ctx, projectId);
    await findRow(this.db, "vendor_orders", "Vendor order", ctx.tenantId, projectId, id);
    return (await this.views(this.db, ctx.tenantId, projectId, todayIn(project.timezone), id, true))[0]!;
  }

  async create(ctx: RequestContext, projectId: string, input: VendorOrderInput): Promise<VendorOrderView> {
    await this.access.get(ctx, projectId);
    const id = await this.db.transaction(async (tx) => {
      await this.checkInput(tx, ctx, projectId, input, null);
      const contractId = await vendorContract(tx, ctx.tenantId, projectId, input.partyId);
      const number = await nextNumber(tx, "vendor_orders", ctx.tenantId, projectId);
      const res = await tx.execute(sql`
        insert into vendor_orders (tenant_id, project_id, contract_id, number, party_id, type, issue_date, due_date, request_id, proposal_id, billing_entity, billing_gst_number,
                                   shipping_address, contact_name, credit_days, note, created_by)
        values (${ctx.tenantId}, ${projectId}, ${contractId}, ${number}, ${input.partyId}, ${input.type}, ${input.issueDate}, ${input.dueDate ?? null}, ${input.purchaseRequestId ?? null},
                ${input.proposalId ?? null}, ${input.billingEntity || null}, ${input.billingGstNumber || null}, ${input.shippingAddress || null}, ${input.contactName || null},
                ${input.creditDays}, ${input.note || null}, ${ctx.identityId}) returning id`);
      const oid = String((res.rows[0] as { id: string }).id);
      await this.insertLines(tx, ctx.tenantId, oid, input);
      await this.audit.record(ctx, { action: "create", entityType: VENDOR_ORDER_RECORD, entityId: oid, after: { number, partyId: input.partyId } }, tx);
      return oid;
    });
    return this.get(ctx, projectId, id);
  }

  async update(ctx: RequestContext, projectId: string, id: string, input: VendorOrderInput): Promise<VendorOrderView> {
    await this.access.get(ctx, projectId);
    await this.db.transaction(async (tx) => {
      const row = await findRow(tx, "vendor_orders", "Vendor order", ctx.tenantId, projectId, id, true);
      if (row.status !== "draft") throw new ConflictException("Only a draft order can be changed. Revise an approved or sent order first");
      await this.checkInput(tx, ctx, projectId, input, id);
      const contractId = await vendorContract(tx, ctx.tenantId, projectId, input.partyId);
      await tx.execute(sql`
        update vendor_orders set contract_id = ${contractId}, party_id = ${input.partyId}, type = ${input.type}, issue_date = ${input.issueDate}, due_date = ${input.dueDate ?? null},
          request_id = ${input.purchaseRequestId ?? null}, proposal_id = ${input.proposalId ?? null}, billing_entity = ${input.billingEntity || null}, billing_gst_number = ${input.billingGstNumber || null},
          shipping_address = ${input.shippingAddress || null}, contact_name = ${input.contactName || null}, credit_days = ${input.creditDays}, note = ${input.note || null}
        where id = ${id} and tenant_id = ${ctx.tenantId}`);
      await tx.execute(sql`delete from vendor_order_lines where order_id = ${id} and tenant_id = ${ctx.tenantId}`);
      await this.insertLines(tx, ctx.tenantId, id, input);
      await this.audit.record(ctx, { action: "update", entityType: VENDOR_ORDER_RECORD, entityId: id }, tx);
    });
    return this.get(ctx, projectId, id);
  }

  async remove(ctx: RequestContext, projectId: string, id: string): Promise<void> {
    await this.access.get(ctx, projectId);
    await this.db.transaction(async (tx) => {
      const row = await findRow(tx, "vendor_orders", "Vendor order", ctx.tenantId, projectId, id, true);
      if (row.status !== "draft") throw new ConflictException("Only a draft order can be deleted; cancel others");
      await tx.execute(sql`delete from vendor_orders where id = ${id} and tenant_id = ${ctx.tenantId}`);
      await this.audit.record(ctx, { action: "delete", entityType: VENDOR_ORDER_RECORD, entityId: id }, tx);
    });
  }

  async submit(ctx: RequestContext, projectId: string, id: string, note?: string) {
    await this.access.get(ctx, projectId);
    await findRow(this.db, "vendor_orders", "Vendor order", ctx.tenantId, projectId, id);
    return this.approvals.submit(ctx, { recordType: VENDOR_ORDER_RECORD, projectId, recordId: id, note });
  }

  /** Approved order goes to the vendor (staff send it outside the system and record that it was sent). */
  async send(ctx: RequestContext, projectId: string, id: string) {
    return this.transition(ctx, projectId, id, "send", ["approved"], "sent", sql`, sent_at = now()`);
  }

  async close(ctx: RequestContext, projectId: string, id: string) {
    return this.transition(ctx, projectId, id, "close", ["sent"], "closed");
  }

  /** A sent or approved order back to draft to change it, before anything was received, executed or invoiced. */
  async revise(ctx: RequestContext, projectId: string, id: string) {
    return this.transition(ctx, projectId, id, "revise", ["approved", "sent"], "draft", sql`, sent_at = null`, async (tx) => {
      const used = await tx.execute(sql`
        select (select count(*) from vendor_order_progress p join vendor_order_lines l on l.id = p.line_id and l.tenant_id = p.tenant_id where l.order_id = ${id} and p.tenant_id = ${ctx.tenantId})::int as progress,
               (select count(*) from vendor_invoices where order_id = ${id} and tenant_id = ${ctx.tenantId} and status <> 'cancelled' and status <> 'rejected')::int as invoices`);
      const u = used.rows[0] as { progress: number; invoices: number };
      if (u.progress || u.invoices) throw new ConflictException("Goods or work were recorded or invoices exist on this order. Cancel the order and raise a new one, or record a credit note");
    });
  }

  async cancel(ctx: RequestContext, projectId: string, id: string) {
    return this.transition(ctx, projectId, id, "cancel", ["draft", "approved", "sent"], "cancelled", sql``, async (tx) => {
      const live = await tx.execute(sql`select count(*)::int as n from vendor_invoices where order_id = ${id} and tenant_id = ${ctx.tenantId} and status in ('draft', 'submitted', 'approved')`);
      if ((live.rows[0] as { n: number }).n) throw new ConflictException("This order has invoices. Cancel them first");
    });
  }

  // ---------- Received and executed ----------

  async progressEntries(ctx: RequestContext, projectId: string, orderId?: string): Promise<ProgressEntryView[]> {
    await this.access.get(ctx, projectId);
    if (orderId) await findRow(this.db, "vendor_orders", "Vendor order", ctx.tenantId, projectId, orderId);
    const res = await this.db.execute(sql`
      select p.*, l.description, i.name as who from vendor_order_progress p join vendor_order_lines l on l.id = p.line_id and l.tenant_id = p.tenant_id
      left join identities i on i.id = p.created_by
      where p.tenant_id = ${ctx.tenantId} and p.project_id = ${projectId} ${orderId ? sql`and l.order_id = ${orderId}` : sql``} order by p.recorded_on desc, p.created_at desc`);
    return (res.rows as Record<string, unknown>[]).map((r) => ({
      id: String(r.id),
      lineId: String(r.line_id),
      lineDescription: String(r.description),
      kind: r.kind as OrderProgressKind,
      quantity: decimal.norm(String(r.quantity)),
      recordedOn: day(r.recorded_on)!,
      note: text(r.note),
      recordedBy: text(r.who),
    }));
  }

  /** Records goods received or work executed at a line of a sent order. A kind's total never passes the ordered quantity. */
  async recordProgress(ctx: RequestContext, projectId: string, orderId: string, input: OrderProgressInput): Promise<VendorOrderView> {
    const project = await this.access.get(ctx, projectId);
    if (input.recordedOn > todayIn(project.timezone)) throw new BadRequestException("The date cannot be in the future");
    await this.db.transaction(async (tx) => {
      const order = await findRow(tx, "vendor_orders", "Vendor order", ctx.tenantId, projectId, orderId, true);
      if (order.status !== "sent") throw new ConflictException("Goods and work are recorded on a sent order");
      const lines = await orderLineViews(tx, ctx.tenantId, projectId, orderId);
      const line = lines.find((l) => l.id === input.lineId);
      if (!line) throw new NotFoundException("Line not found on this order");
      const total = decimal.add(input.kind === "received" ? line.receivedQty : line.executed, input.quantity);
      if (decimal.cmp(total, line.quantity) > 0) throw new ConflictException(`Only ${decimal.sub(line.quantity, input.kind === "received" ? line.receivedQty : line.executed)} ${line.unit ?? ""} is left to record on this line`);
      await tx.execute(sql`
        insert into vendor_order_progress (tenant_id, project_id, line_id, kind, quantity, recorded_on, note, created_by)
        values (${ctx.tenantId}, ${projectId}, ${input.lineId}, ${input.kind}, ${input.quantity}, ${input.recordedOn}, ${input.note || null}, ${ctx.identityId})`);
      await this.audit.record(ctx, { action: `order_${input.kind}`, entityType: VENDOR_ORDER_RECORD, entityId: orderId, after: input }, tx);
    });
    return this.get(ctx, projectId, orderId);
  }

  // ---------- Vendor scope and progress report ----------

  /** Per vendor: the BOQ items and quantities on its live orders against the items' budgets. Derived, never stored. */
  async scope(ctx: RequestContext, projectId: string) {
    await this.access.get(ctx, projectId);
    const res = await this.db.execute(sql`
      select v.id as party_id, v.name as vendor_name, l.boq_item_id, b.code as item_code, b.name as item_name, l.unit,
        sum(l.quantity)::text as ordered_qty, sum(l.quantity * l.rate)::text as ordered_amount,
        max(b.budget_quantity)::text as budget_qty, max(b.budget_quantity * b.budget_rate)::text as budget_amount,
        count(distinct o.id)::int as orders
      from vendor_order_lines l join vendor_orders o on o.id = l.order_id and o.tenant_id = l.tenant_id
      join parties v on v.id = o.party_id and v.tenant_id = o.tenant_id join boq_items b on b.id = l.boq_item_id and b.tenant_id = l.tenant_id
      where l.tenant_id = ${ctx.tenantId} and o.project_id = ${projectId} and o.status in ${LIVE} and l.boq_item_id is not null
      group by v.id, v.name, l.boq_item_id, b.code, b.name, l.unit order by v.name, b.code`);
    const rows = res.rows as Record<string, unknown>[];
    const vendors = new Map<string, { partyId: string; vendorName: string; ordered: string; items: Record<string, unknown>[] }>();
    for (const r of rows) {
      const key = String(r.party_id);
      const v = vendors.get(key) ?? { partyId: key, vendorName: String(r.vendor_name), ordered: "0", items: [] };
      const amount = decimal.round(String(r.ordered_amount), 2);
      v.ordered = decimal.add(v.ordered, amount);
      v.items.push({
        boqItemId: String(r.boq_item_id),
        itemCode: String(r.item_code),
        itemName: String(r.item_name),
        unit: text(r.unit),
        orderedQty: decimal.norm(String(r.ordered_qty)),
        ordered: amount,
        budgetQty: r.budget_qty === null ? null : decimal.norm(String(r.budget_qty)),
        budget: r.budget_amount === null ? null : decimal.round(String(r.budget_amount), 2),
        orders: Number(r.orders),
      });
      vendors.set(key, v);
    }
    return [...vendors.values()];
  }

  /** Per order line: ordered, received, executed, with the order and vendor, for the vendor progress report. */
  async progressReport(ctx: RequestContext, projectId: string) {
    const project = await this.access.get(ctx, projectId);
    const orders = (await this.views(this.db, ctx.tenantId, projectId, todayIn(project.timezone), undefined, true)).filter((o) => o.status === "sent" || o.status === "closed");
    return orders.map((o) => ({
      orderId: o.id,
      orderCode: o.code,
      vendorName: o.vendorName,
      status: o.status,
      dueDate: o.dueDate,
      delayDays: o.delayDays,
      progress: o.progress,
      lines: (o.lines ?? []).map((l) => ({ id: l.id, description: l.description, unit: l.unit, quantity: l.quantity, receivedQty: l.receivedQty, executed: l.executed })),
    }));
  }

  // ---------- internals ----------

  private async transition(ctx: RequestContext, projectId: string, id: string, action: string, from: string[], to: VendorOrderStatus, extra = sql``, check?: (tx: Tx) => Promise<void>) {
    await this.access.get(ctx, projectId);
    await this.db.transaction(async (tx) => {
      const row = await findRow(tx, "vendor_orders", "Vendor order", ctx.tenantId, projectId, id, true);
      if (!from.includes(String(row.status))) throw new ConflictException(`A ${String(row.status)} order cannot be ${action === "send" ? "sent" : action === "close" ? "closed" : action === "revise" ? "revised" : "cancelled"}`);
      await check?.(tx);
      await tx.execute(sql`update vendor_orders set status = ${to} ${extra} where id = ${id} and tenant_id = ${ctx.tenantId}`);
      await this.audit.record(ctx, { action: `order_${action}`, entityType: VENDOR_ORDER_RECORD, entityId: id }, tx);
    });
    return this.get(ctx, projectId, id);
  }

  private async checkInput(tx: Tx, ctx: RequestContext, projectId: string, input: VendorOrderInput, orderId: string | null) {
    await checkVendor(tx, ctx.tenantId, input.partyId);
    await checkItemsOfProject(tx, ctx.tenantId, projectId, input.lines.map((l) => l.boqItemId));
    if (input.purchaseRequestId) {
      // The request is locked, so two orders saved at the same time against it are checked one after the other.
      const pr = await findRow(tx, "purchase_requests", "Purchase request", ctx.tenantId, projectId, input.purchaseRequestId, true);
      if (pr.status !== "approved") throw new ConflictException("Orders are placed against an approved purchase request");
      await this.checkRequestCap(tx, ctx.tenantId, projectId, input.purchaseRequestId, input.lines, orderId);
    } else if (input.lines.some((l) => l.requestLineId)) {
      throw new BadRequestException("A line names a request line but the order has no purchase request");
    }
    if (input.proposalId) {
      const vp = await findRow(tx, "vendor_proposals", "Vendor proposal", ctx.tenantId, projectId, input.proposalId);
      if (vp.status !== "approved") throw new ConflictException("Name an approved vendor proposal");
      if (String(vp.party_id) !== input.partyId) throw new BadRequestException("The proposal is from another vendor");
    }
  }

  /**
   * Ordering against a request is capped at what was approved (ADR 0032). Every line of such an order names a request line,
   * otherwise a line for the same item without one would not count against the cap. The caller holds the request's lock.
   */
  private async checkRequestCap(tx: Tx, tenantId: string, projectId: string, requestId: string, lines: { requestLineId?: string | null; quantity: string }[], orderId: string | null) {
    const pr = await findRow(tx, "purchase_requests", "Purchase request", tenantId, projectId, requestId, true);
    if (pr.status !== "approved") throw new ConflictException("Orders are placed against an approved purchase request");
    const wanted = new Map<string, string>();
    for (const l of lines) {
      if (!l.requestLineId) throw new BadRequestException("Every line of an order on a purchase request names the request line it orders");
      wanted.set(l.requestLineId, decimal.add(wanted.get(l.requestLineId) ?? "0", l.quantity));
    }
    for (const [lineId, qty] of wanted) {
      const res = await tx.execute(sql`
        select l.quantity::text as requested, coalesce((select sum(ol.quantity) from vendor_order_lines ol join vendor_orders o on o.id = ol.order_id and o.tenant_id = ol.tenant_id
          where ol.request_line_id = l.id and ol.tenant_id = l.tenant_id and o.status in ${LIVE} ${orderId ? sql`and o.id <> ${orderId}` : sql``}), 0)::text as ordered
        from purchase_request_lines l where l.id = ${lineId} and l.request_id = ${requestId} and l.tenant_id = ${tenantId}`);
      const r = res.rows[0] as { requested: string; ordered: string } | undefined;
      if (!r) throw new BadRequestException("A line is not a line of the purchase request");
      if (decimal.cmp(decimal.add(r.ordered, qty), r.requested) > 0) throw new ConflictException(`A line orders more than the request approved (${decimal.norm(r.requested)} requested, ${decimal.norm(r.ordered)} already ordered)`);
    }
  }

  private async insertLines(tx: Tx, tenantId: string, orderId: string, input: VendorOrderInput) {
    for (const [i, l] of input.lines.entries()) {
      await tx.execute(sql`
        insert into vendor_order_lines (tenant_id, order_id, sort, request_line_id, boq_item_id, cost_code, description, unit, quantity, rate, gst_percent)
        values (${tenantId}, ${orderId}, ${i}, ${l.requestLineId ?? null}, ${l.boqItemId ?? null}, ${l.costCode || null}, ${l.description}, ${l.unit || null}, ${l.quantity}, ${l.rate}, ${l.gstPercent})`);
    }
  }

  private async views(db: Conn, tenantId: string, projectId: string, today: string, onlyId?: string, withLines = false): Promise<VendorOrderView[]> {
    const res = await db.execute(sql`
      select o.*, v.name as vendor_name, v.tax_id as vendor_tax_id, r.number as request_number, p.number as proposal_number, i.name as creator_name
      from vendor_orders o join parties v on v.id = o.party_id and v.tenant_id = o.tenant_id
      left join purchase_requests r on r.id = o.request_id and r.tenant_id = o.tenant_id left join vendor_proposals p on p.id = o.proposal_id and p.tenant_id = o.tenant_id
      left join identities i on i.id = o.created_by
      where o.tenant_id = ${tenantId} and o.project_id = ${projectId} ${onlyId ? sql`and o.id = ${onlyId}` : sql``} order by o.number desc`);
    const lines = await orderLineViews(db, tenantId, projectId, onlyId);
    const money = await db.execute(sql`
      select i.order_id,
        coalesce(sum(case when i.status = 'approved' then (case when i.kind = 'credit_note' then -1 else 1 end) * (i.amount + i.gst) else 0 end), 0)::text as invoiced,
        coalesce((select sum(py.amount) from vendor_payments py join vendor_invoices ii on ii.id = py.invoice_id and ii.tenant_id = py.tenant_id
                  where ii.order_id = i.order_id and py.tenant_id = i.tenant_id and py.status = 'paid'), 0)::text as paid
      from vendor_invoices i where i.tenant_id = ${tenantId} and i.project_id = ${projectId} group by i.order_id, i.tenant_id`);
    const byOrder = new Map((money.rows as Record<string, unknown>[]).map((m) => [String(m.order_id), m]));
    return (res.rows as Record<string, unknown>[]).map((r) => {
      const mine = lines.filter((l) => l.orderId === String(r.id));
      const amount = decimal.sum(mine.map((l) => l.amount));
      const gst = decimal.sum(mine.map((l) => l.gst));
      const m = byOrder.get(String(r.id));
      const invoiced = decimal.norm(String(m?.invoiced ?? "0"));
      const paid = decimal.norm(String(m?.paid ?? "0"));
      const done = decimal.sum(
        mine.map((l) => {
          const q = decimal.cmp(l.receivedQty, l.executed) > 0 ? l.receivedQty : l.executed;
          return decimal.mul(decimal.cmp(q, l.quantity) > 0 ? l.quantity : q, l.rate);
        }),
      );
      const dueDate = day(r.due_date);
      const open = r.status === "approved" || r.status === "sent";
      const delayDays = open && dueDate && today > dueDate ? Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${dueDate}T00:00:00Z`)) / 86_400_000) : 0;
      return {
        id: String(r.id),
        number: Number(r.number),
        code: docCode("PO", Number(r.number)),
        contractId: String(r.contract_id),
        partyId: String(r.party_id),
        vendorName: String(r.vendor_name),
        vendorTaxId: text(r.vendor_tax_id),
        type: String(r.type),
        status: r.status as VendorOrderStatus,
        issueDate: day(r.issue_date)!,
        dueDate,
        requestId: text(r.request_id),
        requestCode: r.request_number ? docCode("PR", Number(r.request_number)) : null,
        proposalId: text(r.proposal_id),
        proposalCode: r.proposal_number ? docCode("VP", Number(r.proposal_number)) : null,
        billingEntity: text(r.billing_entity),
        billingGstNumber: text(r.billing_gst_number),
        shippingAddress: text(r.shipping_address),
        contactName: text(r.contact_name),
        creditDays: Number(r.credit_days),
        note: text(r.note),
        sentAt: iso(r.sent_at),
        issuedBy: r.created_by ? { id: String(r.created_by), name: String(r.creator_name) } : null,
        lineCount: mine.length,
        amount,
        gst,
        total: decimal.add(amount, gst),
        invoiced,
        paid,
        outstanding: decimal.sub(invoiced, paid),
        progress: decimal.cmp(amount, "0") > 0 ? Math.min(100, decimal.percentage(done, amount)) : 0,
        delayDays,
        ...(withLines ? { lines: mine.map(({ orderId: _o, ...l }) => l) } : {}),
      };
    });
  }
}
