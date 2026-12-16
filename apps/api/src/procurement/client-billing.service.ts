import { BadRequestException, ConflictException, Injectable, type OnModuleInit } from "@nestjs/common";
import {
  type ClientInvoiceInput,
  type ClientInvoiceStatus,
  type ClientOrderInput,
  type ClientOrderStatus,
  type ClientProposalInput,
  type ClientProposalStatus,
  decimal,
  lineAmounts,
  type PaymentTerms,
  type ProposalDecisionInput,
  taxOn,
} from "@pmis/shared";
import { sql } from "drizzle-orm";
import { ApprovalRegistry, type Tx } from "../approvals/approval-registry";
import { ApprovalsService } from "../approvals/approvals.service";
import { dueDate } from "../billing/bill-math";
import { AuditService } from "../common/audit.service";
import { todayIn } from "../common/dates";
import { InjectDb, type Db } from "../common/db.module";
import type { RequestContext } from "../common/request-context";
import { ProjectAccessService } from "../projects/project-access.service";
import { type Conn, day, docApproval, docCode, findRow, iso, nextNumber, text } from "./common";
import { checkItemsOfProject } from "./purchase-requests.service";

/** An invoice is raised on or after its bill's certification, and not ahead of time. */
function checkInvoiceDate(invoiceDate: string, certifiedOn: string, today: string) {
  if (invoiceDate < certifiedOn) throw new BadRequestException(`The invoice cannot be dated before the bill was certified (${certifiedOn})`);
  if (invoiceDate > today) throw new BadRequestException("The invoice date cannot be in the future");
}

export const CLIENT_PROPOSAL_RECORD = "client_proposal";
export const CLIENT_ORDER_RECORD = "client_order";
export const CLIENT_INVOICE_RECORD = "client_invoice";

export interface ProposalLineView {
  id: string;
  boqItemId: string;
  itemCode: string;
  itemName: string;
  unit: string | null;
  quantity: string;
  rate: string;
  gstPercent: string;
  amount: string;
  gst: string;
  total: string;
}

export interface ClientProposalView {
  id: string;
  number: number;
  code: string;
  title: string;
  status: ClientProposalStatus;
  validUntil: string | null;
  note: string | null;
  sentOn: string | null;
  decidedOn: string | null;
  decisionNote: string | null;
  lineCount: number;
  amount: string;
  gst: string;
  total: string;
  createdBy: { id: string; name: string } | null;
  createdAt: string;
  lines?: ProposalLineView[];
}

export interface ClientOrderView {
  id: string;
  number: number;
  code: string;
  contractId: string;
  proposalId: string | null;
  proposalCode: string | null;
  reference: string;
  orderDate: string;
  /** The order's value before tax. */
  amount: string;
  /** Taxable value of live invoices on this order, and what is left. */
  billed: string;
  balance: string;
  note: string | null;
  status: ClientOrderStatus;
  createdBy: { id: string; name: string } | null;
  createdAt: string;
}

export interface ClientInvoiceView {
  id: string;
  number: number;
  code: string;
  billId: string;
  billNumber: number;
  clientOrderId: string | null;
  orderCode: string | null;
  invoiceDate: string;
  dueDate: string | null;
  /** What the bill certified this time, before tax. */
  taxable: string;
  gstPercent: string;
  gst: string;
  total: string;
  /** What the customer pays: the bill's net payable (after retention and advance recovery) plus the tax. */
  payable: string;
  received: string;
  outstanding: string;
  status: ClientInvoiceStatus;
  note: string | null;
  createdBy: { id: string; name: string } | null;
  createdAt: string;
}

export interface ClientPaymentView {
  id: string;
  amount: string;
  receivedOn: string;
  reference: string | null;
  note: string | null;
  invoiceId: string | null;
  invoiceCode: string | null;
  billNumber: number | null;
  reversalOf: string | null;
  reversed: boolean;
  setOffBillId: string | null;
}

/**
 * Sell side around the running bills (domain model 13, ADR 0031): a proposal priced from BOQ items, the customer's order,
 * an invoice for each certified bill with tax, and the payments against it. Staff record the customer's decisions and
 * payments; the customer does not sign in. The running bill stays the claim; the invoice does not replace it.
 */
@Injectable()
export class ClientBillingService implements OnModuleInit {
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
          recordType: CLIENT_PROPOSAL_RECORD,
          labelKey: "client_proposal",
          module: "client_proposals",
          table: "client_proposals",
          kind: "Client proposal",
          approvedStatus: "approved",
          rejectedStatus: "draft",
          describe: async (ctx, tx, row) => {
            const view = (await this.proposalViews(tx, ctx.tenantId, String(row.project_id), String(row.id), true))[0]!;
            if (!view.lines!.length) throw new ConflictException("Add at least one line before submitting");
            return { title: `${view.code} ${view.title}`, amount: view.total };
          },
        },
        this.audit,
      ),
    );
  }

  // ---------- Proposals ----------

  async proposals(ctx: RequestContext, projectId: string): Promise<ClientProposalView[]> {
    await this.access.get(ctx, projectId);
    return this.proposalViews(this.db, ctx.tenantId, projectId);
  }

  async proposal(ctx: RequestContext, projectId: string, id: string): Promise<ClientProposalView> {
    await this.access.get(ctx, projectId);
    await findRow(this.db, "client_proposals", "Client proposal", ctx.tenantId, projectId, id);
    return (await this.proposalViews(this.db, ctx.tenantId, projectId, id, true))[0]!;
  }

  async createProposal(ctx: RequestContext, projectId: string, input: ClientProposalInput): Promise<ClientProposalView> {
    await this.access.get(ctx, projectId);
    const id = await this.db.transaction(async (tx) => {
      await checkItemsOfProject(tx, ctx.tenantId, projectId, input.lines.map((l) => l.boqItemId));
      const number = await nextNumber(tx, "client_proposals", ctx.tenantId, projectId);
      const res = await tx.execute(sql`
        insert into client_proposals (tenant_id, project_id, number, title, valid_until, note, created_by)
        values (${ctx.tenantId}, ${projectId}, ${number}, ${input.title}, ${input.validUntil ?? null}, ${input.note || null}, ${ctx.identityId}) returning id`);
      const pid = String((res.rows[0] as { id: string }).id);
      await this.insertProposalLines(tx, ctx.tenantId, pid, input);
      await this.audit.record(ctx, { action: "create", entityType: CLIENT_PROPOSAL_RECORD, entityId: pid, after: { number, title: input.title } }, tx);
      return pid;
    });
    return this.proposal(ctx, projectId, id);
  }

  async updateProposal(ctx: RequestContext, projectId: string, id: string, input: ClientProposalInput): Promise<ClientProposalView> {
    await this.access.get(ctx, projectId);
    await this.db.transaction(async (tx) => {
      const row = await findRow(tx, "client_proposals", "Client proposal", ctx.tenantId, projectId, id, true);
      if (row.status !== "draft") throw new ConflictException("Only a draft proposal can be changed");
      await checkItemsOfProject(tx, ctx.tenantId, projectId, input.lines.map((l) => l.boqItemId));
      await tx.execute(sql`update client_proposals set title = ${input.title}, valid_until = ${input.validUntil ?? null}, note = ${input.note || null} where id = ${id} and tenant_id = ${ctx.tenantId}`);
      await tx.execute(sql`delete from client_proposal_lines where proposal_id = ${id} and tenant_id = ${ctx.tenantId}`);
      await this.insertProposalLines(tx, ctx.tenantId, id, input);
      await this.audit.record(ctx, { action: "update", entityType: CLIENT_PROPOSAL_RECORD, entityId: id }, tx);
    });
    return this.proposal(ctx, projectId, id);
  }

  async removeProposal(ctx: RequestContext, projectId: string, id: string): Promise<void> {
    await this.access.get(ctx, projectId);
    await this.db.transaction(async (tx) => {
      const row = await findRow(tx, "client_proposals", "Client proposal", ctx.tenantId, projectId, id, true);
      if (row.status !== "draft") throw new ConflictException("Only a draft proposal can be deleted");
      await tx.execute(sql`delete from client_proposals where id = ${id} and tenant_id = ${ctx.tenantId}`);
      await this.audit.record(ctx, { action: "delete", entityType: CLIENT_PROPOSAL_RECORD, entityId: id }, tx);
    });
  }

  async submitProposal(ctx: RequestContext, projectId: string, id: string, note?: string) {
    await this.access.get(ctx, projectId);
    await findRow(this.db, "client_proposals", "Client proposal", ctx.tenantId, projectId, id);
    return this.approvals.submit(ctx, { recordType: CLIENT_PROPOSAL_RECORD, projectId, recordId: id, note });
  }

  /** The approved proposal goes to the customer (staff send it outside the system and record the day). */
  async sendProposal(ctx: RequestContext, projectId: string, id: string, sentOn: string): Promise<ClientProposalView> {
    const project = await this.access.get(ctx, projectId);
    if (sentOn > todayIn(project.timezone)) throw new BadRequestException("The date cannot be in the future");
    await this.db.transaction(async (tx) => {
      const row = await findRow(tx, "client_proposals", "Client proposal", ctx.tenantId, projectId, id, true);
      if (row.status !== "approved") throw new ConflictException("Send a proposal once it is approved");
      await tx.execute(sql`update client_proposals set status = 'sent', sent_on = ${sentOn} where id = ${id} and tenant_id = ${ctx.tenantId}`);
      await this.audit.record(ctx, { action: "proposal_sent", entityType: CLIENT_PROPOSAL_RECORD, entityId: id, after: { sentOn } }, tx);
    });
    return this.proposal(ctx, projectId, id);
  }

  /** The customer's decision on a sent proposal, recorded by staff. */
  async decideProposal(ctx: RequestContext, projectId: string, id: string, input: ProposalDecisionInput): Promise<ClientProposalView> {
    const project = await this.access.get(ctx, projectId);
    if (input.decidedOn > todayIn(project.timezone)) throw new BadRequestException("The date cannot be in the future");
    await this.db.transaction(async (tx) => {
      const row = await findRow(tx, "client_proposals", "Client proposal", ctx.tenantId, projectId, id, true);
      if (row.status !== "sent") throw new ConflictException("Record the customer's decision on a sent proposal");
      if (day(row.sent_on)! > input.decidedOn) throw new BadRequestException("The decision cannot be dated before the proposal was sent");
      await tx.execute(sql`update client_proposals set status = ${input.decision}, decided_on = ${input.decidedOn}, decision_note = ${input.note || null} where id = ${id} and tenant_id = ${ctx.tenantId}`);
      await this.audit.record(ctx, { action: `proposal_${input.decision}`, entityType: CLIENT_PROPOSAL_RECORD, entityId: id, after: input }, tx);
    });
    return this.proposal(ctx, projectId, id);
  }

  // ---------- Client orders ----------

  async orders(ctx: RequestContext, projectId: string): Promise<ClientOrderView[]> {
    await this.access.get(ctx, projectId);
    return this.orderViews(this.db, ctx.tenantId, projectId);
  }

  async order(ctx: RequestContext, projectId: string, id: string): Promise<ClientOrderView> {
    await this.access.get(ctx, projectId);
    await findRow(this.db, "client_orders", "Client order", ctx.tenantId, projectId, id);
    return (await this.orderViews(this.db, ctx.tenantId, projectId, id))[0]!;
  }

  async createOrder(ctx: RequestContext, projectId: string, input: ClientOrderInput): Promise<ClientOrderView> {
    const project = await this.access.get(ctx, projectId);
    if (input.orderDate > todayIn(project.timezone)) throw new BadRequestException("The order date cannot be in the future");
    const id = await this.db.transaction(async (tx) => {
      const contract = await tx.execute(sql`select id from contracts where tenant_id = ${ctx.tenantId} and project_id = ${projectId} and direction = 'upstream' limit 1`);
      if (!contract.rows[0]) throw new ConflictException("The project has no customer contract yet. Add BOQ items first");
      if (input.proposalId) {
        const p = await findRow(tx, "client_proposals", "Client proposal", ctx.tenantId, projectId, input.proposalId);
        if (p.status !== "accepted") throw new ConflictException("An order is recorded against a proposal the customer accepted");
      }
      const number = await nextNumber(tx, "client_orders", ctx.tenantId, projectId);
      const res = await tx.execute(sql`
        insert into client_orders (tenant_id, project_id, contract_id, number, proposal_id, reference, order_date, amount, note, created_by)
        values (${ctx.tenantId}, ${projectId}, ${String((contract.rows[0] as { id: string }).id)}, ${number}, ${input.proposalId ?? null}, ${input.reference}, ${input.orderDate}, ${input.amount},
                ${input.note || null}, ${ctx.identityId}) returning id`);
      const oid = String((res.rows[0] as { id: string }).id);
      await this.audit.record(ctx, { action: "create", entityType: CLIENT_ORDER_RECORD, entityId: oid, after: { number, reference: input.reference, amount: input.amount } }, tx);
      return oid;
    });
    return this.order(ctx, projectId, id);
  }

  async updateOrder(ctx: RequestContext, projectId: string, id: string, input: ClientOrderInput): Promise<ClientOrderView> {
    await this.access.get(ctx, projectId);
    await this.db.transaction(async (tx) => {
      const row = await findRow(tx, "client_orders", "Client order", ctx.tenantId, projectId, id, true);
      if (row.status !== "active") throw new ConflictException("Only an active order can be changed");
      const billed = await tx.execute(sql`select coalesce(sum(taxable), 0)::text as t from client_invoices where client_order_id = ${id} and tenant_id = ${ctx.tenantId} and status <> 'cancelled'`);
      if (decimal.cmp(input.amount, String((billed.rows[0] as { t: string }).t)) < 0) throw new ConflictException("The order cannot be worth less than what is already invoiced on it");
      await tx.execute(sql`update client_orders set reference = ${input.reference}, order_date = ${input.orderDate}, amount = ${input.amount}, note = ${input.note || null} where id = ${id} and tenant_id = ${ctx.tenantId}`);
      await this.audit.record(ctx, { action: "update", entityType: CLIENT_ORDER_RECORD, entityId: id, after: input }, tx);
    });
    return this.order(ctx, projectId, id);
  }

  async setOrderStatus(ctx: RequestContext, projectId: string, id: string, status: "closed" | "cancelled"): Promise<ClientOrderView> {
    await this.access.get(ctx, projectId);
    await this.db.transaction(async (tx) => {
      const row = await findRow(tx, "client_orders", "Client order", ctx.tenantId, projectId, id, true);
      if (row.status !== "active") throw new ConflictException(`A ${String(row.status)} order cannot be ${status === "closed" ? "closed" : "cancelled"}`);
      if (status === "cancelled") {
        const live = await tx.execute(sql`select count(*)::int as n from client_invoices where client_order_id = ${id} and tenant_id = ${ctx.tenantId} and status <> 'cancelled'`);
        if ((live.rows[0] as { n: number }).n) throw new ConflictException("Invoices are raised on this order. Cancel them first");
      }
      await tx.execute(sql`update client_orders set status = ${status} where id = ${id} and tenant_id = ${ctx.tenantId}`);
      await this.audit.record(ctx, { action: status === "closed" ? "close" : "cancel", entityType: CLIENT_ORDER_RECORD, entityId: id }, tx);
    });
    return this.order(ctx, projectId, id);
  }

  // ---------- Invoices ----------

  async invoices(ctx: RequestContext, projectId: string): Promise<ClientInvoiceView[]> {
    await this.access.get(ctx, projectId);
    return this.invoiceViews(this.db, ctx.tenantId, projectId);
  }

  async invoice(ctx: RequestContext, projectId: string, id: string): Promise<ClientInvoiceView> {
    await this.access.get(ctx, projectId);
    await findRow(this.db, "client_invoices", "Client invoice", ctx.tenantId, projectId, id);
    return (await this.invoiceViews(this.db, ctx.tenantId, projectId, id))[0]!;
  }

  /** Certified bills without a live invoice: what an invoice can be raised for. */
  async invoiceableBills(ctx: RequestContext, projectId: string) {
    await this.access.get(ctx, projectId);
    const res = await this.db.execute(sql`
      select b.id, b.number, b.certified_on, (b.certified_amount - b.previous_amount)::text as taxable, b.net_payable::text as net_payable
      from running_bills b where b.tenant_id = ${ctx.tenantId} and b.project_id = ${projectId} and b.status = 'certified' and b.certified_amount > b.previous_amount
        and not exists (select 1 from client_invoices i where i.bill_id = b.id and i.tenant_id = b.tenant_id and i.status <> 'cancelled') order by b.number desc`);
    return (res.rows as Record<string, unknown>[]).map((r) => ({ id: String(r.id), number: Number(r.number), certifiedOn: day(r.certified_on), taxable: decimal.norm(String(r.taxable)), netPayable: decimal.norm(String(r.net_payable)) }));
  }

  async createInvoice(ctx: RequestContext, projectId: string, input: ClientInvoiceInput): Promise<ClientInvoiceView> {
    const project = await this.access.get(ctx, projectId);
    const id = await this.db.transaction(async (tx) => {
      const bill = await this.billOf(tx, ctx, projectId, input.billId);
      checkInvoiceDate(input.invoiceDate, bill.certifiedOn, todayIn(project.timezone));
      if (input.clientOrderId) await this.checkOrder(tx, ctx, projectId, input.clientOrderId, bill.taxable, null);
      const number = await nextNumber(tx, "client_invoices", ctx.tenantId, projectId);
      const tax = taxOn(bill.taxable, input.gstPercent);
      // Credit days run from certification, as on the bill, however late the invoice is raised.
      const due = dueDate(bill.certifiedOn, bill.terms);
      try {
        const res = await tx.execute(sql`
          insert into client_invoices (tenant_id, project_id, number, bill_id, client_order_id, invoice_date, due_date, taxable, gst_percent, gst, note, created_by)
          values (${ctx.tenantId}, ${projectId}, ${number}, ${input.billId}, ${input.clientOrderId ?? null}, ${input.invoiceDate}, ${due}, ${bill.taxable}, ${input.gstPercent}, ${tax.gst}, ${input.note || null}, ${ctx.identityId}) returning id`);
        const iid = String((res.rows[0] as { id: string }).id);
        await this.audit.record(ctx, { action: "create", entityType: CLIENT_INVOICE_RECORD, entityId: iid, after: { number, billId: input.billId } }, tx);
        return iid;
      } catch (e) {
        const err = e as { code?: string; cause?: { code?: string } };
        if (err?.code === "23505" || err?.cause?.code === "23505") throw new ConflictException("This bill already has an invoice");
        throw e;
      }
    });
    return this.invoice(ctx, projectId, id);
  }

  async updateInvoice(ctx: RequestContext, projectId: string, id: string, input: ClientInvoiceInput): Promise<ClientInvoiceView> {
    const project = await this.access.get(ctx, projectId);
    await this.db.transaction(async (tx) => {
      const row = await findRow(tx, "client_invoices", "Client invoice", ctx.tenantId, projectId, id, true);
      if (row.status !== "draft") throw new ConflictException("Only a draft invoice can be changed");
      if (String(row.bill_id) !== input.billId) throw new BadRequestException("An invoice stays on its bill");
      checkInvoiceDate(input.invoiceDate, (await this.billOf(tx, ctx, projectId, input.billId)).certifiedOn, todayIn(project.timezone));
      const taxable = decimal.norm(String(row.taxable));
      if (input.clientOrderId) await this.checkOrder(tx, ctx, projectId, input.clientOrderId, taxable, id);
      const tax = taxOn(taxable, input.gstPercent);
      await tx.execute(sql`
        update client_invoices set client_order_id = ${input.clientOrderId ?? null}, invoice_date = ${input.invoiceDate}, gst_percent = ${input.gstPercent}, gst = ${tax.gst}, note = ${input.note || null}
        where id = ${id} and tenant_id = ${ctx.tenantId}`);
      await this.audit.record(ctx, { action: "update", entityType: CLIENT_INVOICE_RECORD, entityId: id }, tx);
    });
    return this.invoice(ctx, projectId, id);
  }

  async issueInvoice(ctx: RequestContext, projectId: string, id: string): Promise<ClientInvoiceView> {
    await this.access.get(ctx, projectId);
    await this.db.transaction(async (tx) => {
      const row = await findRow(tx, "client_invoices", "Client invoice", ctx.tenantId, projectId, id, true);
      if (row.status !== "draft") throw new ConflictException("Only a draft invoice can be issued");
      await tx.execute(sql`update client_invoices set status = 'issued' where id = ${id} and tenant_id = ${ctx.tenantId}`);
      await this.audit.record(ctx, { action: "invoice_issued", entityType: CLIENT_INVOICE_RECORD, entityId: id }, tx);
    });
    return this.invoice(ctx, projectId, id);
  }

  async removeInvoice(ctx: RequestContext, projectId: string, id: string): Promise<void> {
    await this.access.get(ctx, projectId);
    await this.db.transaction(async (tx) => {
      const row = await findRow(tx, "client_invoices", "Client invoice", ctx.tenantId, projectId, id, true);
      if (row.status !== "draft") throw new ConflictException("Only a draft invoice can be deleted; cancel an issued one");
      await tx.execute(sql`delete from client_invoices where id = ${id} and tenant_id = ${ctx.tenantId}`);
      await this.audit.record(ctx, { action: "delete", entityType: CLIENT_INVOICE_RECORD, entityId: id }, tx);
    });
  }

  async cancelInvoice(ctx: RequestContext, projectId: string, id: string): Promise<ClientInvoiceView> {
    await this.access.get(ctx, projectId);
    await this.db.transaction(async (tx) => {
      const row = await findRow(tx, "client_invoices", "Client invoice", ctx.tenantId, projectId, id, true);
      if (row.status !== "issued") throw new ConflictException("Only an issued invoice can be cancelled");
      // Payments that were all reversed leave nothing paid, so the invoice can go.
      const paid = await tx.execute(sql`select coalesce(sum(amount), 0)::text as n from cash_transactions where client_invoice_id = ${id} and tenant_id = ${ctx.tenantId}`);
      if (decimal.cmp(String((paid.rows[0] as { n: string }).n), "0") !== 0) throw new ConflictException("Payments were recorded against this invoice");
      await tx.execute(sql`update client_invoices set status = 'cancelled' where id = ${id} and tenant_id = ${ctx.tenantId}`);
      await this.audit.record(ctx, { action: "invoice_cancelled", entityType: CLIENT_INVOICE_RECORD, entityId: id }, tx);
    });
    return this.invoice(ctx, projectId, id);
  }

  // ---------- Payments from the client ----------

  async payments(ctx: RequestContext, projectId: string): Promise<ClientPaymentView[]> {
    await this.access.get(ctx, projectId);
    const res = await this.db.execute(sql`
      select t.id, t.amount::text as amount, t.txn_date, t.reference, t.note, t.client_invoice_id, i.number as invoice_number, b.number as bill_number, t.reversal_of, t.set_off_bill_id,
        exists (select 1 from cash_transactions r where r.reversal_of = t.id and r.tenant_id = t.tenant_id) as reversed
      from cash_transactions t left join client_invoices i on i.id = t.client_invoice_id and i.tenant_id = t.tenant_id left join running_bills b on b.id = t.bill_id and b.tenant_id = t.tenant_id
      where t.tenant_id = ${ctx.tenantId} and t.project_id = ${projectId} and t.direction = 'in' and t.basis = 'received' order by t.txn_date desc, t.created_at desc`);
    return (res.rows as Record<string, unknown>[]).map((r) => ({
      id: String(r.id),
      amount: decimal.norm(String(r.amount)),
      receivedOn: day(r.txn_date)!,
      reference: text(r.reference),
      note: text(r.note),
      invoiceId: text(r.client_invoice_id),
      invoiceCode: r.invoice_number ? docCode("CI", Number(r.invoice_number)) : null,
      billNumber: r.bill_number ? Number(r.bill_number) : null,
      reversalOf: text(r.reversal_of),
      reversed: Boolean(r.reversed),
      setOffBillId: text(r.set_off_bill_id),
    }));
  }

  /**
   * A payment against an issued invoice. The part up to the bill's outstanding net payable settles the bill (as a receipt
   * does); the rest is the tax on the invoice. Both parts point at the invoice, so it shows paid in full once the customer
   * has paid its payable.
   */
  async recordPayment(ctx: RequestContext, projectId: string, input: { invoiceId: string; amount: string; receivedOn: string; reference?: string; note?: string }): Promise<ClientPaymentView[]> {
    const project = await this.access.get(ctx, projectId);
    if (input.receivedOn > todayIn(project.timezone)) throw new BadRequestException("The payment date cannot be in the future");
    await this.db.transaction(async (tx) => {
      const inv = await findRow(tx, "client_invoices", "Client invoice", ctx.tenantId, projectId, input.invoiceId, true);
      if (inv.status !== "issued") throw new ConflictException("Payments are recorded against an issued invoice");
      // The bill is locked before the outstanding is read, so a receipt recorded on the bill meanwhile is counted.
      const bill = await tx.execute(sql`select certified_on, net_payable::text as net_payable from running_bills where id = ${String(inv.bill_id)} and tenant_id = ${ctx.tenantId} for update`);
      const b = bill.rows[0] as { certified_on: unknown; net_payable: string };
      const view = (await this.invoiceViews(tx, ctx.tenantId, projectId, input.invoiceId))[0]!;
      if (decimal.cmp(input.amount, view.outstanding) > 0) throw new ConflictException(`Only ${decimal.round(view.outstanding, 2)} is outstanding on invoice ${view.code}`);
      if (input.receivedOn < day(b.certified_on)!) throw new BadRequestException(`The payment cannot be dated before the bill was certified (${day(b.certified_on)})`);
      const onBill = await tx.execute(sql`select coalesce(sum(amount), 0)::text as r from cash_transactions where bill_id = ${String(inv.bill_id)} and tenant_id = ${ctx.tenantId} and direction = 'in'`);
      const billLeft = decimal.sub(b.net_payable, String((onBill.rows[0] as { r: string }).r));
      const billPart = decimal.cmp(billLeft, "0") <= 0 ? "0" : decimal.cmp(input.amount, billLeft) < 0 ? input.amount : billLeft;
      const taxPart = decimal.sub(input.amount, billPart);
      const insert = (amount: string, billId: string | null, note: string) =>
        tx.execute(sql`
          insert into cash_transactions (tenant_id, project_id, direction, basis, amount, txn_date, reference, note, bill_id, client_invoice_id, created_by)
          values (${ctx.tenantId}, ${projectId}, 'in', 'received', ${amount}, ${input.receivedOn}, ${input.reference || null}, ${note}, ${billId}, ${input.invoiceId}, ${ctx.identityId})`);
      if (decimal.cmp(billPart, "0") > 0) await insert(billPart, String(inv.bill_id), input.note || `Payment of ${view.code}`);
      if (decimal.cmp(taxPart, "0") > 0) await insert(taxPart, null, `Tax on ${view.code}`);
      await this.audit.record(ctx, { action: "payment_recorded", entityType: CLIENT_INVOICE_RECORD, entityId: input.invoiceId, after: { amount: input.amount, receivedOn: input.receivedOn } }, tx);
    });
    return (await this.payments(ctx, projectId)).filter((p) => p.invoiceId === input.invoiceId);
  }

  // ---------- internals ----------

  private async billOf(tx: Tx, ctx: RequestContext, projectId: string, billId: string) {
    const res = await tx.execute(sql`
      select status, certified_on, (certified_amount - previous_amount)::text as taxable, terms from running_bills where id = ${billId} and tenant_id = ${ctx.tenantId} and project_id = ${projectId} for update`);
    const r = res.rows[0] as { status: string; certified_on: unknown; taxable: string; terms: PaymentTerms } | undefined;
    if (!r) throw new BadRequestException("Bill not found in this project");
    if (r.status !== "certified") throw new ConflictException("An invoice is raised for a certified bill");
    if (decimal.cmp(decimal.norm(r.taxable), "0") <= 0) throw new ConflictException("This bill certified nothing extra to invoice. A reduction needs a credit note, which is not issued here yet.");
    return { taxable: decimal.norm(r.taxable), terms: r.terms, certifiedOn: day(r.certified_on)! };
  }

  /** An invoice may not take an order's invoiced value above the order's value. */
  private async checkOrder(tx: Tx, ctx: RequestContext, projectId: string, orderId: string, taxable: string, exceptInvoice: string | null) {
    const order = await findRow(tx, "client_orders", "Client order", ctx.tenantId, projectId, orderId, true);
    if (order.status !== "active") throw new ConflictException("Invoices are raised on an active order");
    const billed = await tx.execute(sql`select coalesce(sum(taxable), 0)::text as t from client_invoices where client_order_id = ${orderId} and tenant_id = ${ctx.tenantId} and status <> 'cancelled' ${exceptInvoice ? sql`and id <> ${exceptInvoice}` : sql``}`);
    if (decimal.cmp(decimal.add(String((billed.rows[0] as { t: string }).t), taxable), decimal.norm(String(order.amount))) > 0) throw new ConflictException("This invoice takes the order's invoiced value above the order's value");
  }

  private async insertProposalLines(tx: Tx, tenantId: string, proposalId: string, input: ClientProposalInput) {
    for (const [i, l] of input.lines.entries()) {
      await tx.execute(sql`
        insert into client_proposal_lines (tenant_id, proposal_id, sort, boq_item_id, quantity, rate, gst_percent)
        values (${tenantId}, ${proposalId}, ${i}, ${l.boqItemId}, ${l.quantity}, ${l.rate}, ${l.gstPercent})`);
    }
  }

  private async proposalViews(db: Conn, tenantId: string, projectId: string, onlyId?: string, withLines = false): Promise<ClientProposalView[]> {
    const res = await db.execute(sql`
      select p.*, u.name as creator_name from client_proposals p left join identities u on u.id = p.created_by
      where p.tenant_id = ${tenantId} and p.project_id = ${projectId} ${onlyId ? sql`and p.id = ${onlyId}` : sql``} order by p.number desc`);
    const lres = await db.execute(sql`
      select l.*, b.code as item_code, b.name as item_name, b.unit from client_proposal_lines l join boq_items b on b.id = l.boq_item_id and b.tenant_id = l.tenant_id join client_proposals p on p.id = l.proposal_id and p.tenant_id = l.tenant_id
      where l.tenant_id = ${tenantId} and p.project_id = ${projectId} ${onlyId ? sql`and p.id = ${onlyId}` : sql``} order by l.sort`);
    const lines = (lres.rows as Record<string, unknown>[]).map((l) => {
      const quantity = decimal.norm(String(l.quantity));
      const rate = decimal.norm(String(l.rate));
      const gstPercent = decimal.norm(String(l.gst_percent));
      const a = lineAmounts(quantity, rate, gstPercent);
      return { proposalId: String(l.proposal_id), view: { id: String(l.id), boqItemId: String(l.boq_item_id), itemCode: String(l.item_code), itemName: String(l.item_name), unit: text(l.unit), quantity, rate, gstPercent, amount: a.base, gst: a.gst, total: a.total } satisfies ProposalLineView };
    });
    return (res.rows as Record<string, unknown>[]).map((r) => {
      const mine = lines.filter((l) => l.proposalId === String(r.id)).map((l) => l.view);
      const amount = decimal.sum(mine.map((l) => l.amount));
      const gst = decimal.sum(mine.map((l) => l.gst));
      return {
        id: String(r.id),
        number: Number(r.number),
        code: docCode("CP", Number(r.number)),
        title: String(r.title),
        status: r.status as ClientProposalStatus,
        validUntil: day(r.valid_until),
        note: text(r.note),
        sentOn: day(r.sent_on),
        decidedOn: day(r.decided_on),
        decisionNote: text(r.decision_note),
        lineCount: mine.length,
        amount,
        gst,
        total: decimal.add(amount, gst),
        createdBy: r.created_by ? { id: String(r.created_by), name: String(r.creator_name) } : null,
        createdAt: iso(r.created_at)!,
        ...(withLines ? { lines: mine } : {}),
      };
    });
  }

  private async orderViews(db: Conn, tenantId: string, projectId: string, onlyId?: string): Promise<ClientOrderView[]> {
    const res = await db.execute(sql`
      select o.*, p.number as proposal_number, u.name as creator_name,
        coalesce((select sum(i.taxable) from client_invoices i where i.client_order_id = o.id and i.tenant_id = o.tenant_id and i.status <> 'cancelled'), 0)::text as billed
      from client_orders o left join client_proposals p on p.id = o.proposal_id and p.tenant_id = o.tenant_id left join identities u on u.id = o.created_by
      where o.tenant_id = ${tenantId} and o.project_id = ${projectId} ${onlyId ? sql`and o.id = ${onlyId}` : sql``} order by o.number desc`);
    return (res.rows as Record<string, unknown>[]).map((r) => {
      const amount = decimal.norm(String(r.amount));
      const billed = decimal.norm(String(r.billed));
      return {
        id: String(r.id),
        number: Number(r.number),
        code: docCode("CO", Number(r.number)),
        contractId: String(r.contract_id),
        proposalId: text(r.proposal_id),
        proposalCode: r.proposal_number ? docCode("CP", Number(r.proposal_number)) : null,
        reference: String(r.reference),
        orderDate: day(r.order_date)!,
        amount,
        billed,
        balance: decimal.sub(amount, billed),
        note: text(r.note),
        status: r.status as ClientOrderStatus,
        createdBy: r.created_by ? { id: String(r.created_by), name: String(r.creator_name) } : null,
        createdAt: iso(r.created_at)!,
      };
    });
  }

  private async invoiceViews(db: Conn, tenantId: string, projectId: string, onlyId?: string): Promise<ClientInvoiceView[]> {
    const res = await db.execute(sql`
      select i.*, b.number as bill_number, b.net_payable::text as net_payable, b.certified_on, b.terms, o.number as order_number, u.name as creator_name,
        -- Paid on the invoice, or received on its bill (before or after the invoice was raised). Each cash record counts once.
        coalesce((select sum(t.amount) from cash_transactions t where t.tenant_id = i.tenant_id and t.direction = 'in'
                  and (t.client_invoice_id = i.id or (t.bill_id = i.bill_id and i.status <> 'cancelled'))), 0)::text as received
      from client_invoices i join running_bills b on b.id = i.bill_id and b.tenant_id = i.tenant_id left join client_orders o on o.id = i.client_order_id and o.tenant_id = i.tenant_id
      left join identities u on u.id = i.created_by
      where i.tenant_id = ${tenantId} and i.project_id = ${projectId} ${onlyId ? sql`and i.id = ${onlyId}` : sql``} order by i.number desc`);
    return (res.rows as Record<string, unknown>[]).map((r) => {
      const taxable = decimal.norm(String(r.taxable));
      const gst = decimal.norm(String(r.gst));
      const payable = decimal.add(decimal.norm(String(r.net_payable)), gst);
      const received = decimal.norm(String(r.received));
      return {
        id: String(r.id),
        number: Number(r.number),
        code: docCode("CI", Number(r.number)),
        billId: String(r.bill_id),
        billNumber: Number(r.bill_number),
        clientOrderId: text(r.client_order_id),
        orderCode: r.order_number ? docCode("CO", Number(r.order_number)) : null,
        invoiceDate: day(r.invoice_date)!,
        // Read from the bill, so invoices dated before this rule show the same day as their bill.
        dueDate: r.certified_on ? dueDate(day(r.certified_on)!, r.terms as PaymentTerms) : null,
        taxable,
        gstPercent: decimal.norm(String(r.gst_percent)),
        gst,
        total: decimal.add(taxable, gst),
        payable,
        received,
        outstanding: r.status === "issued" ? decimal.sub(payable, received) : "0",
        status: r.status as ClientInvoiceStatus,
        note: text(r.note),
        createdBy: r.created_by ? { id: String(r.created_by), name: String(r.creator_name) } : null,
        createdAt: iso(r.created_at)!,
      };
    });
  }
}
