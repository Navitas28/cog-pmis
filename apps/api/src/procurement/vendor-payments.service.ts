import { BadRequestException, ConflictException, Injectable, type OnModuleInit } from "@nestjs/common";
import { decimal, expenseCategoryLabel, type ExpenseInput, OTHER_EXPENSE_CATEGORY, type PaymentEntryInput, type PaymentStatus, type Settings, type VendorPaymentInput } from "@pmis/shared";
import { sql } from "drizzle-orm";
import { ApprovalRegistry, type Tx } from "../approvals/approval-registry";
import { ApprovalsService } from "../approvals/approvals.service";
import { AuditService } from "../common/audit.service";
import { todayIn } from "../common/dates";
import { InjectDb, type Db } from "../common/db.module";
import type { RequestContext } from "../common/request-context";
import { ProjectAccessService } from "../projects/project-access.service";
import { SettingsService } from "../settings/settings.service";
import { type Conn, day, docApproval, docCode, findRow, iso, nextNumber, text } from "./common";
import { creditedInvoices } from "./vendor-invoices.service";

export const VENDOR_PAYMENT_RECORD = "vendor_payment";
export const EXPENSE_RECORD = "expense";

export interface VendorPaymentView {
  id: string;
  number: number;
  code: string;
  invoiceId: string;
  invoiceCode: string;
  vendorInvoiceNumber: string;
  orderCode: string;
  vendorName: string;
  amount: string;
  status: PaymentStatus;
  note: string | null;
  paidOn: string | null;
  reference: string | null;
  createdBy: { id: string; name: string } | null;
  createdAt: string;
}

export interface ExpenseView {
  id: string;
  number: number;
  code: string;
  category: string;
  categoryName: string | null;
  /** What the category reads as, from the project's list or the name typed for "Other". */
  categoryLabel: string;
  partyId: string | null;
  partyName: string | null;
  description: string;
  amount: string;
  expenseDate: string;
  incurredBy: string | null;
  status: PaymentStatus;
  paidOn: string | null;
  reference: string | null;
  createdBy: { id: string; name: string } | null;
  createdAt: string;
}

/** Money going out is a cash record linked to what it pays, so the cash flow reads real payments (retires shortcut 51). */
async function recordOutflow(tx: Tx, ctx: RequestContext, projectId: string, link: { vendorPaymentId?: string; expenseId?: string }, amount: string, paidOn: string, reference: string | null, note: string) {
  await tx.execute(sql`
    insert into cash_transactions (tenant_id, project_id, direction, basis, amount, txn_date, reference, note, vendor_payment_id, expense_id, created_by)
    values (${ctx.tenantId}, ${projectId}, 'out', 'paid', ${amount}, ${paidOn}, ${reference}, ${note}, ${link.vendorPaymentId ?? null}, ${link.expenseId ?? null}, ${ctx.identityId})`);
}

/**
 * Vendor payments (ADR 0032): a request to pay an approved invoice, approved through the engine, then a payment entry
 * that records the money going out. A request is for part or all of what is still unpaid on the invoice.
 */
@Injectable()
export class VendorPaymentsService implements OnModuleInit {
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
          recordType: VENDOR_PAYMENT_RECORD,
          labelKey: "vendor_payment",
          module: "vendor_payments",
          table: "vendor_payments",
          kind: "Vendor payment",
          approvedStatus: "approved",
          rejectedStatus: "rejected",
          describe: async (ctx, tx, row) => {
            await this.checkRoom(tx, ctx.tenantId, String(row.project_id), String(row.invoice_id), decimal.norm(String(row.amount)), String(row.id));
            return { title: docCode("VPAY", Number(row.number)), amount: decimal.norm(String(row.amount)) };
          },
        },
        this.audit,
      ),
    );
  }

  async list(ctx: RequestContext, projectId: string, invoiceId?: string): Promise<VendorPaymentView[]> {
    await this.access.get(ctx, projectId);
    return this.views(this.db, ctx.tenantId, projectId, undefined, invoiceId);
  }

  async get(ctx: RequestContext, projectId: string, id: string): Promise<VendorPaymentView> {
    await this.access.get(ctx, projectId);
    await findRow(this.db, "vendor_payments", "Vendor payment", ctx.tenantId, projectId, id);
    return (await this.views(this.db, ctx.tenantId, projectId, id))[0]!;
  }

  async create(ctx: RequestContext, projectId: string, input: VendorPaymentInput): Promise<VendorPaymentView> {
    await this.access.get(ctx, projectId);
    const id = await this.db.transaction(async (tx) => {
      await this.checkRoom(tx, ctx.tenantId, projectId, input.invoiceId, input.amount, null);
      const number = await nextNumber(tx, "vendor_payments", ctx.tenantId, projectId);
      const res = await tx.execute(sql`
        insert into vendor_payments (tenant_id, project_id, invoice_id, number, amount, note, created_by)
        values (${ctx.tenantId}, ${projectId}, ${input.invoiceId}, ${number}, ${input.amount}, ${input.note || null}, ${ctx.identityId}) returning id`);
      const pid = String((res.rows[0] as { id: string }).id);
      await this.audit.record(ctx, { action: "create", entityType: VENDOR_PAYMENT_RECORD, entityId: pid, after: { number, invoiceId: input.invoiceId } }, tx);
      return pid;
    });
    return this.get(ctx, projectId, id);
  }

  async update(ctx: RequestContext, projectId: string, id: string, input: VendorPaymentInput): Promise<VendorPaymentView> {
    await this.access.get(ctx, projectId);
    await this.db.transaction(async (tx) => {
      const row = await findRow(tx, "vendor_payments", "Vendor payment", ctx.tenantId, projectId, id, true);
      if (row.status !== "draft") throw new ConflictException("Only a draft request can be changed");
      if (String(row.invoice_id) !== input.invoiceId) throw new BadRequestException("A payment stays on its invoice");
      await this.checkRoom(tx, ctx.tenantId, projectId, input.invoiceId, input.amount, id);
      await tx.execute(sql`update vendor_payments set amount = ${input.amount}, note = ${input.note || null} where id = ${id} and tenant_id = ${ctx.tenantId}`);
      await this.audit.record(ctx, { action: "update", entityType: VENDOR_PAYMENT_RECORD, entityId: id, after: { amount: input.amount } }, tx);
    });
    return this.get(ctx, projectId, id);
  }

  async remove(ctx: RequestContext, projectId: string, id: string): Promise<void> {
    await this.access.get(ctx, projectId);
    await this.db.transaction(async (tx) => {
      const row = await findRow(tx, "vendor_payments", "Vendor payment", ctx.tenantId, projectId, id, true);
      if (row.status !== "draft") throw new ConflictException("Only a draft request can be deleted; cancel others");
      await tx.execute(sql`delete from vendor_payments where id = ${id} and tenant_id = ${ctx.tenantId}`);
      await this.audit.record(ctx, { action: "delete", entityType: VENDOR_PAYMENT_RECORD, entityId: id }, tx);
    });
  }

  async cancel(ctx: RequestContext, projectId: string, id: string): Promise<VendorPaymentView> {
    await this.access.get(ctx, projectId);
    await this.db.transaction(async (tx) => {
      const row = await findRow(tx, "vendor_payments", "Vendor payment", ctx.tenantId, projectId, id, true);
      if (row.status !== "draft" && row.status !== "approved") throw new ConflictException("Only a draft or approved request can be cancelled; a paid one stays on the books");
      await tx.execute(sql`update vendor_payments set status = 'cancelled' where id = ${id} and tenant_id = ${ctx.tenantId}`);
      await this.audit.record(ctx, { action: "cancel", entityType: VENDOR_PAYMENT_RECORD, entityId: id }, tx);
    });
    return this.get(ctx, projectId, id);
  }

  async submit(ctx: RequestContext, projectId: string, id: string, note?: string) {
    await this.access.get(ctx, projectId);
    await findRow(this.db, "vendor_payments", "Vendor payment", ctx.tenantId, projectId, id);
    return this.approvals.submit(ctx, { recordType: VENDOR_PAYMENT_RECORD, projectId, recordId: id, note });
  }

  /** The payment entry: the money has gone out on this day. Adds the outflow to the cash records. */
  async recordPayment(ctx: RequestContext, projectId: string, id: string, input: PaymentEntryInput): Promise<VendorPaymentView> {
    const project = await this.access.get(ctx, projectId);
    if (input.paidOn > todayIn(project.timezone)) throw new BadRequestException("The payment date cannot be in the future");
    await this.db.transaction(async (tx) => {
      const row = await findRow(tx, "vendor_payments", "Vendor payment", ctx.tenantId, projectId, id, true);
      if (row.status === "paid") throw new ConflictException("This payment is already recorded");
      if (row.status !== "approved") throw new ConflictException("Record the payment once the request is approved");
      const amount = decimal.norm(String(row.amount));
      // Both limits hold when money leaves: this invoice (without counting this request twice) and the whole order.
      await this.checkRoom(tx, ctx.tenantId, projectId, String(row.invoice_id), amount, id);
      await this.checkOrder(tx, ctx.tenantId, String(row.invoice_id), amount);
      await tx.execute(sql`update vendor_payments set status = 'paid', paid_on = ${input.paidOn}, reference = ${input.reference || null} where id = ${id} and tenant_id = ${ctx.tenantId}`);
      await recordOutflow(tx, ctx, projectId, { vendorPaymentId: id }, amount, input.paidOn, input.reference || null, `Vendor payment ${docCode("VPAY", Number(row.number))}`);
      await this.audit.record(ctx, { action: "payment_recorded", entityType: VENDOR_PAYMENT_RECORD, entityId: id, after: { amount, paidOn: input.paidOn } }, tx);
    });
    return this.get(ctx, projectId, id);
  }

  /**
   * At the moment money goes out, everything paid on the order stays within its approved invoices less credit notes: a
   * credit note approved after the request was may have overtaken it.
   */
  private async checkOrder(tx: Tx, tenantId: string, invoiceId: string, amount: string) {
    // The order is locked, so two payments cannot both take the same room.
    const order = await tx.execute(sql`select id from vendor_orders where id = (select order_id from vendor_invoices where id = ${invoiceId} and tenant_id = ${tenantId}) and tenant_id = ${tenantId} for update`);
    const orderId = String((order.rows[0] as { id: string }).id);
    const res = await tx.execute(sql`
      select coalesce(sum(case when i.kind = 'credit_note' then -1 else 1 end * (i.amount + i.gst)), 0)::text as owed,
        (select coalesce(sum(p.amount), 0) from vendor_payments p join vendor_invoices x on x.id = p.invoice_id and x.tenant_id = p.tenant_id
         where x.order_id = ${orderId} and p.tenant_id = ${tenantId} and p.status = 'paid')::text as paid
      from vendor_invoices i where i.order_id = ${orderId} and i.tenant_id = ${tenantId} and i.status = 'approved'`);
    const r = res.rows[0] as { owed: string; paid: string };
    const left = decimal.sub(r.owed, r.paid);
    if (decimal.cmp(amount, left) > 0) {
      throw new ConflictException(`A credit note has reduced what is owed on this order: ${decimal.round(left, 2)} is left to pay. Cancel this request and raise a smaller one.`);
    }
  }

  /** The invoice is approved and the requests that count (not rejected or cancelled) stay within its total less credit notes. */
  private async checkRoom(tx: Tx, tenantId: string, projectId: string, invoiceId: string, amount: string, exceptPayment: string | null) {
    // The invoice is locked, so two requests on it are checked one after the other. Locks are taken invoice first, then order (checkOrder).
    await tx.execute(sql`select id from vendor_invoices where id = ${invoiceId} and tenant_id = ${tenantId} and project_id = ${projectId} for update`);
    const res = await tx.execute(sql`
      select i.status, i.kind, i.order_id, (i.amount + i.gst)::text as total,
        coalesce((select sum(p.amount) from vendor_payments p where p.invoice_id = i.id and p.tenant_id = i.tenant_id and p.status in ('draft', 'submitted', 'approved', 'paid')
                  ${exceptPayment ? sql`and p.id <> ${exceptPayment}` : sql``}), 0)::text as requested
      from vendor_invoices i where i.id = ${invoiceId} and i.tenant_id = ${tenantId} and i.project_id = ${projectId}`);
    const r = res.rows[0] as { status: string; kind: string; order_id: string; total: string; requested: string } | undefined;
    if (!r) throw new BadRequestException("Invoice not found in this project");
    if (r.kind !== "invoice") throw new ConflictException("Credit notes are not paid; they reduce what is owed on the order");
    if (r.status !== "approved") throw new ConflictException("Pay an approved invoice");
    const credited = (await creditedInvoices(tx, tenantId, r.order_id, exceptPayment)).get(invoiceId) ?? "0";
    const left = decimal.sub(decimal.sub(r.total, r.requested), credited);
    if (decimal.cmp(amount, left) > 0) throw new ConflictException(`Only ${decimal.round(left, 2)} is left to pay on this invoice${decimal.cmp(credited, "0") > 0 ? " after credit notes" : ""}`);
  }

  private async views(db: Conn, tenantId: string, projectId: string, onlyId?: string, invoiceId?: string): Promise<VendorPaymentView[]> {
    const res = await db.execute(sql`
      select p.*, i.number as invoice_number, i.vendor_invoice_number, o.number as order_number, v.name as vendor_name, u.name as creator_name
      from vendor_payments p join vendor_invoices i on i.id = p.invoice_id and i.tenant_id = p.tenant_id join vendor_orders o on o.id = i.order_id and o.tenant_id = i.tenant_id
      join parties v on v.id = o.party_id and v.tenant_id = o.tenant_id left join identities u on u.id = p.created_by
      where p.tenant_id = ${tenantId} and p.project_id = ${projectId} ${onlyId ? sql`and p.id = ${onlyId}` : sql``} ${invoiceId ? sql`and p.invoice_id = ${invoiceId}` : sql``} order by p.number desc`);
    return (res.rows as Record<string, unknown>[]).map((r) => ({
      id: String(r.id),
      number: Number(r.number),
      code: docCode("VPAY", Number(r.number)),
      invoiceId: String(r.invoice_id),
      invoiceCode: docCode("VI", Number(r.invoice_number)),
      vendorInvoiceNumber: String(r.vendor_invoice_number),
      orderCode: docCode("PO", Number(r.order_number)),
      vendorName: String(r.vendor_name),
      amount: decimal.norm(String(r.amount)),
      status: r.status as PaymentStatus,
      note: text(r.note),
      paidOn: day(r.paid_on),
      reference: text(r.reference),
      createdBy: r.created_by ? { id: String(r.created_by), name: String(r.creator_name) } : null,
      createdAt: iso(r.created_at)!,
    }));
  }
}

/** Expenses with no order behind them: recorded, approved, then paid with a payment entry. */
@Injectable()
export class ExpensesService implements OnModuleInit {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly access: ProjectAccessService,
    private readonly audit: AuditService,
    private readonly approvals: ApprovalsService,
    private readonly registry: ApprovalRegistry,
    private readonly settings: SettingsService,
  ) {}

  onModuleInit() {
    this.registry.register(
      docApproval(
        {
          recordType: EXPENSE_RECORD,
          labelKey: "expense",
          module: "expenses",
          table: "expenses",
          kind: "Expense",
          approvedStatus: "approved",
          rejectedStatus: "rejected",
          describe: async (_ctx, _tx, row) => ({ title: `${docCode("EX", Number(row.number))} ${String(row.description)}`, amount: decimal.norm(String(row.amount)) }),
        },
        this.audit,
      ),
    );
  }

  async list(ctx: RequestContext, projectId: string): Promise<ExpenseView[]> {
    const project = await this.access.get(ctx, projectId);
    return this.views(this.db, ctx.tenantId, projectId, await this.settings.forProject(ctx, project));
  }

  async get(ctx: RequestContext, projectId: string, id: string): Promise<ExpenseView> {
    const project = await this.access.get(ctx, projectId);
    await findRow(this.db, "expenses", "Expense", ctx.tenantId, projectId, id);
    return (await this.views(this.db, ctx.tenantId, projectId, await this.settings.forProject(ctx, project), id))[0]!;
  }

  async create(ctx: RequestContext, projectId: string, input: ExpenseInput): Promise<ExpenseView> {
    const project = await this.access.get(ctx, projectId);
    if (input.expenseDate > todayIn(project.timezone)) throw new BadRequestException("The expense date cannot be in the future");
    const id = await this.db.transaction(async (tx) => {
      checkCategory(await this.settings.lockedForProject(tx, ctx, projectId), input.category);
      await this.checkParty(tx, ctx.tenantId, input.partyId);
      const number = await nextNumber(tx, "expenses", ctx.tenantId, projectId);
      const res = await tx.execute(sql`
        insert into expenses (tenant_id, project_id, number, category, category_name, party_id, description, amount, expense_date, incurred_by, created_by)
        values (${ctx.tenantId}, ${projectId}, ${number}, ${input.category}, ${ownCategoryName(input)}, ${input.partyId ?? null}, ${input.description}, ${input.amount}, ${input.expenseDate}, ${input.incurredBy || null}, ${ctx.identityId}) returning id`);
      const eid = String((res.rows[0] as { id: string }).id);
      await this.audit.record(ctx, { action: "create", entityType: EXPENSE_RECORD, entityId: eid, after: { number, category: input.category } }, tx);
      return eid;
    });
    return this.get(ctx, projectId, id);
  }

  async update(ctx: RequestContext, projectId: string, id: string, input: ExpenseInput): Promise<ExpenseView> {
    const project = await this.access.get(ctx, projectId);
    if (input.expenseDate > todayIn(project.timezone)) throw new BadRequestException("The expense date cannot be in the future");
    await this.db.transaction(async (tx) => {
      const settings = await this.settings.lockedForProject(tx, ctx, projectId);
      const row = await findRow(tx, "expenses", "Expense", ctx.tenantId, projectId, id, true);
      if (row.status !== "draft") throw new ConflictException("Only a draft expense can be changed");
      checkCategory(settings, input.category, String(row.category));
      await this.checkParty(tx, ctx.tenantId, input.partyId);
      await tx.execute(sql`
        update expenses set category = ${input.category}, category_name = ${ownCategoryName(input)}, party_id = ${input.partyId ?? null}, description = ${input.description}, amount = ${input.amount}, expense_date = ${input.expenseDate},
          incurred_by = ${input.incurredBy || null} where id = ${id} and tenant_id = ${ctx.tenantId}`);
      await this.audit.record(ctx, { action: "update", entityType: EXPENSE_RECORD, entityId: id }, tx);
    });
    return this.get(ctx, projectId, id);
  }

  async remove(ctx: RequestContext, projectId: string, id: string): Promise<void> {
    await this.access.get(ctx, projectId);
    await this.db.transaction(async (tx) => {
      const row = await findRow(tx, "expenses", "Expense", ctx.tenantId, projectId, id, true);
      if (row.status !== "draft") throw new ConflictException("Only a draft expense can be deleted; cancel others");
      await tx.execute(sql`delete from expenses where id = ${id} and tenant_id = ${ctx.tenantId}`);
      await this.audit.record(ctx, { action: "delete", entityType: EXPENSE_RECORD, entityId: id }, tx);
    });
  }

  async cancel(ctx: RequestContext, projectId: string, id: string): Promise<ExpenseView> {
    await this.access.get(ctx, projectId);
    await this.db.transaction(async (tx) => {
      const row = await findRow(tx, "expenses", "Expense", ctx.tenantId, projectId, id, true);
      if (row.status !== "draft" && row.status !== "approved") throw new ConflictException("Only a draft or approved expense can be cancelled");
      await tx.execute(sql`update expenses set status = 'cancelled' where id = ${id} and tenant_id = ${ctx.tenantId}`);
      await this.audit.record(ctx, { action: "cancel", entityType: EXPENSE_RECORD, entityId: id }, tx);
    });
    return this.get(ctx, projectId, id);
  }

  async submit(ctx: RequestContext, projectId: string, id: string, note?: string) {
    await this.access.get(ctx, projectId);
    await findRow(this.db, "expenses", "Expense", ctx.tenantId, projectId, id);
    return this.approvals.submit(ctx, { recordType: EXPENSE_RECORD, projectId, recordId: id, note });
  }

  async recordPayment(ctx: RequestContext, projectId: string, id: string, input: PaymentEntryInput): Promise<ExpenseView> {
    const project = await this.access.get(ctx, projectId);
    if (input.paidOn > todayIn(project.timezone)) throw new BadRequestException("The payment date cannot be in the future");
    await this.db.transaction(async (tx) => {
      const row = await findRow(tx, "expenses", "Expense", ctx.tenantId, projectId, id, true);
      if (row.status === "paid") throw new ConflictException("This expense is already recorded as paid");
      if (row.status !== "approved") throw new ConflictException("Record the payment once the expense is approved");
      const amount = decimal.norm(String(row.amount));
      await tx.execute(sql`update expenses set status = 'paid', paid_on = ${input.paidOn}, reference = ${input.reference || null} where id = ${id} and tenant_id = ${ctx.tenantId}`);
      await recordOutflow(tx, ctx, projectId, { expenseId: id }, amount, input.paidOn, input.reference || null, `Expense ${docCode("EX", Number(row.number))}`);
      await this.audit.record(ctx, { action: "payment_recorded", entityType: EXPENSE_RECORD, entityId: id, after: { amount, paidOn: input.paidOn } }, tx);
    });
    return this.get(ctx, projectId, id);
  }

  private async checkParty(tx: Tx, tenantId: string, partyId?: string) {
    if (!partyId) return;
    const res = await tx.execute(sql`select 1 from parties where id = ${partyId} and tenant_id = ${tenantId}`);
    if (!res.rows.length) throw new BadRequestException("Choose a party of the company");
  }

  private async views(db: Conn, tenantId: string, projectId: string, settings: Settings, onlyId?: string): Promise<ExpenseView[]> {
    const res = await db.execute(sql`
      select e.*, p.name as party_name, u.name as creator_name from expenses e left join parties p on p.id = e.party_id and p.tenant_id = e.tenant_id left join identities u on u.id = e.created_by
      where e.tenant_id = ${tenantId} and e.project_id = ${projectId} ${onlyId ? sql`and e.id = ${onlyId}` : sql``} order by e.number desc`);
    return (res.rows as Record<string, unknown>[]).map((r) => ({
      id: String(r.id),
      number: Number(r.number),
      code: docCode("EX", Number(r.number)),
      category: String(r.category),
      categoryName: text(r.category_name),
      categoryLabel: expenseCategoryLabel(settings, String(r.category), text(r.category_name)),
      partyId: text(r.party_id),
      partyName: text(r.party_name),
      description: String(r.description),
      amount: decimal.norm(String(r.amount)),
      expenseDate: day(r.expense_date)!,
      incurredBy: text(r.incurred_by),
      status: r.status as PaymentStatus,
      paidOn: day(r.paid_on),
      reference: text(r.reference),
      createdBy: r.created_by ? { id: String(r.created_by), name: String(r.creator_name) } : null,
      createdAt: iso(r.created_at)!,
    }));
  }
}

/** The name typed for the cost, kept only under "Other" (the input check asks for it there). */
function ownCategoryName(input: ExpenseInput): string | null {
  return input.category === OTHER_EXPENSE_CATEGORY ? (input.categoryName ?? null) : null;
}

/** A retired category is not offered any more, but an expense that already has it keeps it. */
function checkCategory(settings: Settings, category: string, current?: string) {
  if (!settings.expenseCategories.some((c) => c.key === category && (c.active || c.key === current))) {
    throw new BadRequestException("Choose a category from the project's list");
  }
}
