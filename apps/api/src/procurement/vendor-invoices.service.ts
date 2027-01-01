import { BadRequestException, ConflictException, Injectable, type OnModuleInit } from "@nestjs/common";
import { decimal, lineAmounts, type MatchStatus, type VendorInvoiceInput, type VendorInvoiceKind, type VendorInvoiceStatus } from "@pmis/shared";
import { sql } from "drizzle-orm";
import { ApprovalRegistry, type Tx } from "../approvals/approval-registry";
import { ApprovalsService } from "../approvals/approvals.service";
import { AuditService } from "../common/audit.service";
import { InjectDb, type Db } from "../common/db.module";
import type { RequestContext } from "../common/request-context";
import { ProjectAccessService } from "../projects/project-access.service";
import { type Conn, day, docApproval, docCode, findRow, iso, nextNumber, text } from "./common";
import { orderLineViews } from "./vendor-orders.service";

export const VENDOR_INVOICE_RECORD = "vendor_invoice";

export interface InvoiceLineView {
  id: string;
  orderLineId: string;
  description: string;
  unit: string | null;
  quantity: string;
  rate: string;
  gstPercent: string;
  amount: string;
  gst: string;
  total: string;
  /** Ordered, received and executed at the order line, and what other invoices billed: the three-way match. */
  orderedQty: string;
  receivedQty: string;
  executed: string;
  billedElsewhere: string;
  /** This line bills more than was received or executed less what other invoices billed. */
  short: boolean;
}

export interface VendorInvoiceView {
  id: string;
  number: number;
  code: string;
  orderId: string;
  orderCode: string;
  partyId: string;
  vendorName: string;
  kind: VendorInvoiceKind;
  vendorInvoiceNumber: string;
  invoiceDate: string;
  dueDate: string | null;
  status: VendorInvoiceStatus;
  note: string | null;
  amount: string;
  gst: string;
  total: string;
  /** Paid against it (payments entered). */
  paid: string;
  /** Taken off this invoice by the order's approved credit notes (creditedInvoices). */
  credited: string;
  outstanding: string;
  match: MatchStatus;
  createdBy: { id: string; name: string } | null;
  createdAt: string;
  lines?: InvoiceLineView[];
}

const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/**
 * How an order's approved credit notes reduce what can be paid on its approved invoices: each invoice, oldest first,
 * takes as much as it has not already been asked to pay. Credit beyond that waits for the next invoice of the order.
 * `exceptPayment` leaves one payment request out of what was asked.
 */
export async function creditedInvoices(db: Conn, tenantId: string, orderId: string, exceptPayment: string | null = null): Promise<Map<string, string>> {
  const res = await db.execute(sql`
    select i.id, i.kind, (i.amount + i.gst)::text as total,
      coalesce((select sum(p.amount) from vendor_payments p where p.invoice_id = i.id and p.tenant_id = i.tenant_id and p.status in ('draft', 'submitted', 'approved', 'paid')
                ${exceptPayment ? sql`and p.id <> ${exceptPayment}` : sql``}), 0)::text as requested
    from vendor_invoices i where i.tenant_id = ${tenantId} and i.order_id = ${orderId} and i.status = 'approved' order by i.number`);
  const rows = res.rows as { id: string; kind: string; total: string; requested: string }[];
  let left = decimal.sum(rows.filter((r) => r.kind === "credit_note").map((r) => r.total));
  const out = new Map<string, string>();
  for (const r of rows.filter((x) => x.kind === "invoice")) {
    const room = decimal.sub(r.total, r.requested);
    if (decimal.cmp(left, "0") <= 0 || decimal.cmp(room, "0") <= 0) continue;
    const take = decimal.cmp(left, room) < 0 ? left : room;
    out.set(r.id, take);
    left = decimal.sub(left, take);
  }
  return out;
}

/**
 * Vendor invoices and credit notes (domain model 13, ADR 0032): quantities of an order's lines, billed once, never beyond
 * the order, and checked against what was received or executed. Billing beyond that is flagged for the approver rather
 * than refused, because vendors do bill ahead of delivery.
 */
@Injectable()
export class VendorInvoicesService implements OnModuleInit {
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
          recordType: VENDOR_INVOICE_RECORD,
          labelKey: "vendor_invoice",
          module: "vendor_invoices",
          table: "vendor_invoices",
          kind: "Vendor invoice",
          approvedStatus: "approved",
          rejectedStatus: "rejected",
          describe: async (ctx, tx, row) => {
            const view = (await this.views(tx, ctx.tenantId, String(row.project_id), String(row.id), true))[0]!;
            if (!view.lines!.length) throw new ConflictException("Add at least one line before submitting");
            const order = await findRow(tx, "vendor_orders", "Vendor order", ctx.tenantId, String(row.project_id), view.orderId);
            await this.refuseSameNumber(tx, ctx, String(order.party_id), view.kind, view.vendorInvoiceNumber, String(row.id));
            await this.checkQuantities(tx, ctx.tenantId, String(row.project_id), view.orderId, String(row.id), view.kind, view.lines!.map((l) => ({ orderLineId: l.orderLineId, quantity: l.quantity })));
            const kindWord = view.kind === "credit_note" ? "Credit note" : "Invoice";
            return { title: `${view.code} ${kindWord} ${view.vendorInvoiceNumber}${view.match === "short" ? " (billed beyond what was received)" : ""}`, amount: view.total };
          },
        },
        this.audit,
      ),
    );
  }

  async list(ctx: RequestContext, projectId: string, orderId?: string): Promise<VendorInvoiceView[]> {
    await this.access.get(ctx, projectId);
    return this.views(this.db, ctx.tenantId, projectId, undefined, false, orderId);
  }

  async get(ctx: RequestContext, projectId: string, id: string): Promise<VendorInvoiceView> {
    await this.access.get(ctx, projectId);
    await findRow(this.db, "vendor_invoices", "Vendor invoice", ctx.tenantId, projectId, id);
    return (await this.views(this.db, ctx.tenantId, projectId, id, true))[0]!;
  }

  async create(ctx: RequestContext, projectId: string, input: VendorInvoiceInput): Promise<VendorInvoiceView> {
    await this.access.get(ctx, projectId);
    const id = await this.db.transaction(async (tx) => {
      const { order, totals } = await this.prepare(tx, ctx, projectId, input, null);
      const number = await nextNumber(tx, "vendor_invoices", ctx.tenantId, projectId);
      const due = input.dueDate ?? (input.kind === "invoice" ? addDays(input.invoiceDate, Number(order.credit_days)) : null);
      const res = await tx.execute(sql`
        insert into vendor_invoices (tenant_id, project_id, order_id, number, kind, vendor_invoice_number, invoice_date, due_date, amount, gst, note, created_by)
        values (${ctx.tenantId}, ${projectId}, ${input.orderId}, ${number}, ${input.kind}, ${input.vendorInvoiceNumber}, ${input.invoiceDate}, ${due}, ${totals.amount}, ${totals.gst}, ${input.note || null}, ${ctx.identityId}) returning id`);
      const iid = String((res.rows[0] as { id: string }).id);
      await this.insertLines(tx, ctx.tenantId, iid, totals.lines);
      await this.audit.record(ctx, { action: "create", entityType: VENDOR_INVOICE_RECORD, entityId: iid, after: { number, orderId: input.orderId, kind: input.kind } }, tx);
      return iid;
    });
    return this.get(ctx, projectId, id);
  }

  async update(ctx: RequestContext, projectId: string, id: string, input: VendorInvoiceInput): Promise<VendorInvoiceView> {
    await this.access.get(ctx, projectId);
    await this.db.transaction(async (tx) => {
      const row = await findRow(tx, "vendor_invoices", "Vendor invoice", ctx.tenantId, projectId, id, true);
      if (row.status !== "draft") throw new ConflictException("Only a draft invoice can be changed");
      if (String(row.order_id) !== input.orderId) throw new BadRequestException("An invoice stays on its order");
      const { order, totals } = await this.prepare(tx, ctx, projectId, input, id);
      const due = input.dueDate ?? (input.kind === "invoice" ? addDays(input.invoiceDate, Number(order.credit_days)) : null);
      await tx.execute(sql`
        update vendor_invoices set kind = ${input.kind}, vendor_invoice_number = ${input.vendorInvoiceNumber}, invoice_date = ${input.invoiceDate}, due_date = ${due},
          amount = ${totals.amount}, gst = ${totals.gst}, note = ${input.note || null} where id = ${id} and tenant_id = ${ctx.tenantId}`);
      await tx.execute(sql`delete from vendor_invoice_lines where invoice_id = ${id} and tenant_id = ${ctx.tenantId}`);
      await this.insertLines(tx, ctx.tenantId, id, totals.lines);
      await this.audit.record(ctx, { action: "update", entityType: VENDOR_INVOICE_RECORD, entityId: id }, tx);
    });
    return this.get(ctx, projectId, id);
  }

  async remove(ctx: RequestContext, projectId: string, id: string): Promise<void> {
    await this.access.get(ctx, projectId);
    await this.db.transaction(async (tx) => {
      const row = await findRow(tx, "vendor_invoices", "Vendor invoice", ctx.tenantId, projectId, id, true);
      if (row.status !== "draft") throw new ConflictException("Only a draft invoice can be deleted; cancel others");
      await tx.execute(sql`delete from vendor_invoices where id = ${id} and tenant_id = ${ctx.tenantId}`);
      await this.audit.record(ctx, { action: "delete", entityType: VENDOR_INVOICE_RECORD, entityId: id }, tx);
    });
  }

  /** A draft or approved invoice that no payment is live against is cancelled and kept as a record. */
  async cancel(ctx: RequestContext, projectId: string, id: string): Promise<VendorInvoiceView> {
    await this.access.get(ctx, projectId);
    await this.db.transaction(async (tx) => {
      const row = await findRow(tx, "vendor_invoices", "Vendor invoice", ctx.tenantId, projectId, id, true);
      if (row.status !== "draft" && row.status !== "approved") throw new ConflictException("Only a draft or approved invoice can be cancelled");
      const live = await tx.execute(sql`select count(*)::int as n from vendor_payments where invoice_id = ${id} and tenant_id = ${ctx.tenantId} and status in ('draft', 'submitted', 'approved', 'paid')`);
      if ((live.rows[0] as { n: number }).n) throw new ConflictException("Payments are recorded against this invoice. Cancel them first");
      await tx.execute(sql`update vendor_invoices set status = 'cancelled' where id = ${id} and tenant_id = ${ctx.tenantId}`);
      await this.audit.record(ctx, { action: "cancel", entityType: VENDOR_INVOICE_RECORD, entityId: id }, tx);
    });
    return this.get(ctx, projectId, id);
  }

  async submit(ctx: RequestContext, projectId: string, id: string, note?: string) {
    await this.access.get(ctx, projectId);
    await findRow(this.db, "vendor_invoices", "Vendor invoice", ctx.tenantId, projectId, id);
    return this.approvals.submit(ctx, { recordType: VENDOR_INVOICE_RECORD, projectId, recordId: id, note });
  }

  // ---------- internals ----------

  /** Checks the order and lines, prices the lines and returns the invoice's totals. */
  private async prepare(tx: Tx, ctx: RequestContext, projectId: string, input: VendorInvoiceInput, invoiceId: string | null) {
    const order = await findRow(tx, "vendor_orders", "Vendor order", ctx.tenantId, projectId, input.orderId, true);
    if (order.status !== "sent" && order.status !== "closed") throw new ConflictException("Invoices are recorded against a sent order");
    await this.refuseSameNumber(tx, ctx, String(order.party_id), input.kind, input.vendorInvoiceNumber, invoiceId);
    const lines = await orderLineViews(tx, ctx.tenantId, projectId, input.orderId);
    const priced = input.lines.map((l) => {
      const ol = lines.find((x) => x.id === l.orderLineId);
      if (!ol) throw new BadRequestException("A line is not a line of this order");
      const rate = l.rate ?? ol.rate;
      // A vendor may bill below the ordered rate, never above it: otherwise quantities within the order could still bill more than it is worth.
      if (decimal.cmp(rate, ol.rate) > 0) throw new ConflictException(`"${ol.description}" bills at ${rate}, above the ordered rate of ${ol.rate}`);
      return { orderLineId: l.orderLineId, quantity: l.quantity, rate, gstPercent: ol.gstPercent, ...lineAmounts(l.quantity, rate, ol.gstPercent) };
    });
    if (new Set(priced.map((p) => p.orderLineId)).size !== priced.length) throw new BadRequestException("Each order line appears once on an invoice");
    await this.checkQuantities(tx, ctx.tenantId, projectId, input.orderId, invoiceId, input.kind, priced);
    return { order, totals: { amount: decimal.sum(priced.map((p) => p.base)), gst: decimal.sum(priced.map((p) => p.gst)), lines: priced } };
  }

  /**
   * A vendor's own bill number is recorded once, on any project of the company, so one bill cannot be paid twice. A cancelled
   * or rejected record frees its number. The lock makes two requests sent together wait for each other.
   */
  private async refuseSameNumber(tx: Tx, ctx: RequestContext, partyId: string, kind: VendorInvoiceKind, number: string, invoiceId: string | null) {
    const { tenantId } = ctx;
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`vendor-invoice:${tenantId}:${partyId}`}))`);
    const member = ctx.access.allProjects
      ? sql`true`
      : sql`exists (select 1 from project_members m where m.project_id = i.project_id and m.membership_id = ${ctx.membershipId} and m.tenant_id = i.tenant_id)`;
    const same = await tx.execute(sql`
      select i.number, i.status, p.name as project, ${member} as visible from vendor_invoices i
      join vendor_orders o on o.id = i.order_id and o.tenant_id = i.tenant_id
      join projects p on p.id = i.project_id and p.tenant_id = i.tenant_id
      where i.tenant_id = ${tenantId} and o.party_id = ${partyId} and i.kind = ${kind}
        and lower(trim(i.vendor_invoice_number)) = lower(trim(${number})) and i.status not in ('cancelled', 'rejected')
        ${invoiceId ? sql`and i.id <> ${invoiceId}` : sql``}
      limit 1`);
    const found = same.rows[0] as { number: number; status: string; project: string; visible: boolean } | undefined;
    if (!found) return;
    const kindWord = kind === "credit_note" ? "credit note" : "invoice";
    const where = found.visible ? `as VI-${String(found.number).padStart(3, "0")} on ${found.project}` : "on a project you cannot see";
    // A submitted record cannot be cancelled: it waits for its approver.
    const advice =
      found.status === "submitted"
        ? "It is waiting for approval: if it is wrong, ask the approver to reject it"
        : found.status === "approved"
          ? "If that record is wrong, cancel it first"
          : "If that record is wrong, delete or cancel it first";
    throw new ConflictException(`This vendor's ${kindWord} ${number.trim()} is already recorded ${where}. ${advice}`);
  }

  /** An invoice bills at most the ordered quantity less what other invoices billed; a credit note credits at most what was billed. */
  private async checkQuantities(tx: Tx, tenantId: string, projectId: string, orderId: string, invoiceId: string | null, kind: VendorInvoiceKind, lines: { orderLineId: string; quantity: string }[]) {
    const olines = await orderLineViews(tx, tenantId, projectId, orderId, invoiceId ?? undefined);
    for (const l of lines) {
      const ol = olines.find((x) => x.id === l.orderLineId)!;
      if (kind === "invoice" && decimal.cmp(decimal.add(ol.invoicedQty, l.quantity), ol.quantity) > 0) {
        throw new ConflictException(`"${ol.description}" bills more than was ordered (${ol.quantity} ordered, ${ol.invoicedQty} already billed)`);
      }
      if (kind === "credit_note" && decimal.cmp(l.quantity, ol.invoicedQty) > 0) throw new ConflictException(`"${ol.description}" credits more than was billed (${ol.invoicedQty})`);
    }
  }

  private async insertLines(tx: Tx, tenantId: string, invoiceId: string, lines: { orderLineId: string; quantity: string; rate: string; gstPercent: string }[]) {
    for (const l of lines) {
      await tx.execute(sql`
        insert into vendor_invoice_lines (tenant_id, invoice_id, order_line_id, quantity, rate, gst_percent)
        values (${tenantId}, ${invoiceId}, ${l.orderLineId}, ${l.quantity}, ${l.rate}, ${l.gstPercent})`);
    }
  }

  private async views(db: Conn, tenantId: string, projectId: string, onlyId?: string, withLines = false, orderId?: string): Promise<VendorInvoiceView[]> {
    const res = await db.execute(sql`
      select i.*, o.number as order_number, o.party_id, v.name as vendor_name, u.name as creator_name,
        coalesce((select sum(p.amount) from vendor_payments p where p.invoice_id = i.id and p.tenant_id = i.tenant_id and p.status = 'paid'), 0)::text as paid
      from vendor_invoices i join vendor_orders o on o.id = i.order_id and o.tenant_id = i.tenant_id join parties v on v.id = o.party_id and v.tenant_id = o.tenant_id
      left join identities u on u.id = i.created_by
      where i.tenant_id = ${tenantId} and i.project_id = ${projectId} ${onlyId ? sql`and i.id = ${onlyId}` : sql``} ${orderId ? sql`and i.order_id = ${orderId}` : sql``} order by i.number desc`);
    const rows = res.rows as Record<string, unknown>[];
    const lineRes = await db.execute(sql`
      select il.*, i.order_id from vendor_invoice_lines il join vendor_invoices i on i.id = il.invoice_id and i.tenant_id = il.tenant_id
      where il.tenant_id = ${tenantId} and i.project_id = ${projectId} ${onlyId ? sql`and i.id = ${onlyId}` : sql``} ${orderId ? sql`and i.order_id = ${orderId}` : sql``}`);
    const invLines = lineRes.rows as Record<string, unknown>[];
    const credits = new Map<string, string>();
    for (const order of new Set(rows.map((r) => String(r.order_id)))) for (const [invoice, amount] of await creditedInvoices(db, tenantId, order)) credits.set(invoice, amount);
    return Promise.all(
      rows.map(async (r) => {
        const olines = await orderLineViews(db, tenantId, projectId, String(r.order_id), String(r.id));
        // The match looks at invoices before this one: a later invoice does not make an earlier one billed ahead.
        const before = await db.execute(sql`
          select il.order_line_id, sum(case when i.kind = 'credit_note' then -il.quantity else il.quantity end)::text as q
          from vendor_invoice_lines il join vendor_invoices i on i.id = il.invoice_id and i.tenant_id = il.tenant_id
          where i.tenant_id = ${tenantId} and i.order_id = ${String(r.order_id)} and i.number < ${Number(r.number)} and i.status in ('submitted', 'approved') group by il.order_line_id`);
        const billedBefore = new Map((before.rows as { order_line_id: string; q: string }[]).map((x) => [String(x.order_line_id), decimal.norm(String(x.q))]));
        const mine = invLines.filter((l) => String(l.invoice_id) === String(r.id)).map((l): InvoiceLineView => {
          const ol = olines.find((x) => x.id === String(l.order_line_id))!;
          const quantity = decimal.norm(String(l.quantity));
          const rate = decimal.norm(String(l.rate));
          const gstPercent = decimal.norm(String(l.gst_percent));
          const a = lineAmounts(quantity, rate, gstPercent);
          const covered = decimal.cmp(ol.receivedQty, ol.executed) > 0 ? ol.receivedQty : ol.executed;
          return {
            id: String(l.id),
            orderLineId: ol.id,
            description: ol.description,
            unit: ol.unit,
            quantity,
            rate,
            gstPercent,
            amount: a.base,
            gst: a.gst,
            total: a.total,
            orderedQty: ol.quantity,
            receivedQty: ol.receivedQty,
            executed: ol.executed,
            billedElsewhere: billedBefore.get(ol.id) ?? "0",
            short: r.kind === "invoice" && decimal.cmp(decimal.add(billedBefore.get(ol.id) ?? "0", quantity), covered) > 0,
          };
        });
        const amount = decimal.norm(String(r.amount));
        const gst = decimal.norm(String(r.gst));
        const total = decimal.add(amount, gst);
        const paid = decimal.norm(String(r.paid));
        const credited = credits.get(String(r.id)) ?? "0";
        return {
          id: String(r.id),
          number: Number(r.number),
          code: docCode("VI", Number(r.number)),
          orderId: String(r.order_id),
          orderCode: docCode("PO", Number(r.order_number)),
          partyId: String(r.party_id),
          vendorName: String(r.vendor_name),
          kind: r.kind as VendorInvoiceKind,
          vendorInvoiceNumber: String(r.vendor_invoice_number),
          invoiceDate: day(r.invoice_date)!,
          dueDate: day(r.due_date),
          status: r.status as VendorInvoiceStatus,
          note: text(r.note),
          amount,
          gst,
          total,
          paid,
          credited,
          outstanding: r.kind === "invoice" && r.status === "approved" ? decimal.sub(decimal.sub(total, paid), credited) : "0",
          match: mine.some((l) => l.short) ? "short" : "matched",
          createdBy: r.created_by ? { id: String(r.created_by), name: String(r.creator_name) } : null,
          createdAt: iso(r.created_at)!,
          ...(withLines ? { lines: mine } : {}),
        };
      }),
    );
  }
}

