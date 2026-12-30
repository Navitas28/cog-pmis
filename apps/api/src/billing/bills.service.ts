import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import {
  type BillCertifyInput,
  type BillClaimsInput,
  type BillCreateInput,
  type BillStatus,
  certificationReasonLabel,
  decimal,
  type PaymentTerms,
  paymentTerms as paymentTermsSchema,
  type ReceiptInput,
  type RetentionReleaseInput,
} from "@pmis/shared";
import { and, desc, eq, sql } from "drizzle-orm";
import type { Tx } from "../approvals/approval-registry";
import { ApprovalsService } from "../approvals/approvals.service";
import { AuditService } from "../common/audit.service";
import { projectLabels } from "../common/labels";
import { InjectDb, type Db } from "../common/db.module";
import { todayIn } from "../common/dates";
import { isUuid } from "../common/ids";
import type { RequestContext } from "../common/request-context";
import { cashTransactions, contracts, projects, runningBillLines, runningBills } from "../db/schema";
import { GapsService } from "../gaps/gaps.service";
import { ProjectAccessService } from "../projects/project-access.service";
import { ScheduleForecastService } from "../schedule/forecast.service";
import { SettingsService } from "../settings/settings.service";
import { upstreamContract } from "../variations/variation-store";
import { type ItemTerms, VariationsService } from "../variations/variations.service";
import { allocateRetention, billLineOrder, billTotals, defaultClaims, dueDate, type RetentionRelease, retentionReleases, valueOfQuantity } from "./bill-math";
import { measuredQuantities, measuredWork } from "./measured";

/** Record type key of a running bill in the approval engine. The record id is the bill id. */
export const RUNNING_BILL_RECORD = "running_bill";

type Conn = Db | Tx;
type BillRow = typeof runningBills.$inferSelect;
type LineRow = typeof runningBillLines.$inferSelect;

export interface ReceiptView {
  id: string;
  billId: string | null;
  amount: string;
  receivedOn: string;
  reference: string | null;
  note: string | null;
  createdAt: string;
  /** Set on the negative entry that takes a payment back. */
  reversalOf: string | null;
  /** True on a payment that was taken back. */
  reversed: boolean;
  /** Set on the entries that deduct a negative bill from a later one: the other bill of the pair. */
  setOffBillId: string | null;
  /** Set on retention received back: the bill it was held on. */
  retentionBillId: string | null;
}

export interface BillSummary {
  id: string;
  number: number;
  status: BillStatus;
  billDate: string;
  measuredUpTo: string;
  /** Day the internal approval sent the claim to the customer. */
  claimedOn: string | null;
  certifiedOn: string | null;
  certificationReference: string | null;
  /** Certification plus the bill's credit days; null until certified. */
  dueDate: string | null;
  /** Payment terms copied from the contract when the bill was created. */
  terms: PaymentTerms;
  /** Gross up-to-date amounts, and the previous bill's certified up-to-date amount. */
  claimedAmount: string;
  certifiedAmount: string | null;
  previousAmount: string;
  /** Up-to-date minus up-to-previous, on the claim and (once certified) on the certificate. */
  thisBillClaimed: string;
  thisBillCertified: string | null;
  retention: string;
  /** Of that retention, what has been received back. */
  retentionReleased: string;
  advanceRecovery: string;
  netPayable: string;
  received: string;
  /** Net payable not received yet; zero before certification. */
  outstanding: string;
  lineCount: number;
}

export interface BillLineView {
  id: string;
  allocationId: string;
  boqItemId: string;
  itemCode: string;
  itemName: string;
  unit: string | null;
  locationName: string;
  /** The location's parent, to tell apart places with the same name (Floor 1 of two towers). */
  locationParent: string | null;
  layer: string | null;
  /** The item's approved quantity now, and what other lines of this bill claim for the same item. */
  itemApprovedQuantity: string | null;
  measuredQuantity: string;
  previousQuantity: string;
  previousAmount: string;
  claimedQuantity: string;
  claimedAmount: string;
  certifiedQuantity: string | null;
  certifiedAmount: string | null;
  /** Claimed but not certified: claimed again on the next bill. */
  uncertifiedQuantity: string | null;
  reason: string | null;
  reasonLabel: string | null;
  comment: string | null;
}

export interface BillView extends BillSummary {
  lines: BillLineView[];
  receipts: ReceiptView[];
}

/** A bill as the cash forecast (backlog C5) reads it: copied terms, dates, deductions, receipts and retention releases. */
export interface LedgerBill extends BillSummary {
  receipts: ReceiptView[];
  /** Retention held on this bill and when it comes back, from the bill's own terms. */
  retentionReleases: RetentionRelease[];
}

export interface BillLedger {
  contractId: string | null;
  /** The contract's terms today; each bill keeps the terms it was created with. */
  currentTerms: PaymentTerms | null;
  /** Completion used for retention release dates: the projected finish of the schedule, else the project's planned end. */
  completionDate: string | null;
  completionSource: "projected" | "planned" | null;
  bills: LedgerBill[];
  /** Receipts without a bill, such as a mobilisation advance. */
  otherReceipts: ReceiptView[];
}

const iso = (v: Date | null) => (v ? v.toISOString() : null);
const n = (v: string | null) => (v === null ? null : decimal.norm(v));

/**
 * Running bills on the upstream contract (domain model 13, ADR 0013): cumulative bills built from approved
 * measurements, with up-to-previous, this bill and up-to-date quantities and amounts per allocation, claimed and
 * certified separately. Payment terms are copied from the contract to each bill. Only approved quantity at approved
 * rates is billed (VariationsService.itemTerms), so pending variation lines are never billed or certified.
 */
@Injectable()
export class BillsService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly access: ProjectAccessService,
    private readonly audit: AuditService,
    private readonly approvals: ApprovalsService,
    private readonly variations: VariationsService,
    private readonly settings: SettingsService,
    private readonly forecast: ScheduleForecastService,
    private readonly gaps: GapsService,
  ) {}

  // ---------- Payment terms ----------

  async terms(ctx: RequestContext, projectId: string): Promise<{ contractId: string | null; terms: PaymentTerms | null }> {
    await this.access.get(ctx, projectId);
    const c = await upstreamContract(this.db, ctx.tenantId, projectId);
    return { contractId: c?.id ?? null, terms: c ? c.paymentTerms : null };
  }

  /** Changes the contract's payment terms. Bills already created keep the terms they were created with. */
  async updateTerms(ctx: RequestContext, projectId: string, terms: PaymentTerms) {
    await this.access.get(ctx, projectId);
    const c = await upstreamContract(this.db, ctx.tenantId, projectId);
    if (!c) throw new ConflictException("This project has no customer contract yet. Import or add the BOQ first.");
    await this.db.transaction(async (tx) => {
      await tx.update(contracts).set({ paymentTerms: terms }).where(and(eq(contracts.id, c.id), eq(contracts.tenantId, ctx.tenantId)));
      await this.audit.record(ctx, { action: "update_payment_terms", entityType: "contract", entityId: c.id, before: c.paymentTerms, after: terms }, tx);
    });
    return this.terms(ctx, projectId);
  }

  // ---------- Bills ----------

  async list(ctx: RequestContext, projectId: string): Promise<BillSummary[]> {
    await this.access.get(ctx, projectId);
    return this.summaries(this.db, ctx.tenantId, projectId);
  }

  async get(ctx: RequestContext, projectId: string, id: string): Promise<BillView> {
    const project = await this.access.get(ctx, projectId);
    const bill = await findBill(this.db, ctx.tenantId, projectId, id);
    const [summary] = await this.summaries(this.db, ctx.tenantId, projectId, bill.id);
    const settings = await this.settings.forProject(ctx, project);
    const approved = new Map((await this.variations.itemTerms(ctx, projectId)).map((t) => [t.boqItemId, t.approvedQuantity]));
    const res = await this.db.execute(sql`
      select l.*, b.code as item_code, b.name as item_name, b.unit, nd.name as location_name, pn.name as location_parent, a.layer
      from running_bill_lines l
      join allocations a on a.id = l.allocation_id and a.tenant_id = l.tenant_id
      join boq_items b on b.id = l.boq_item_id and b.tenant_id = l.tenant_id
      join location_nodes nd on nd.id = a.location_node_id and nd.tenant_id = l.tenant_id
      left join location_nodes pn on pn.id = nd.parent_id and pn.tenant_id = l.tenant_id
      where l.bill_id = ${bill.id} and l.tenant_id = ${ctx.tenantId}
      order by l.sort
    `);
    const lines: BillLineView[] = (res.rows as Record<string, unknown>[]).map((r) => {
      const s = (k: string) => (r[k] === null ? null : decimal.norm(String(r[k])));
      const certified = s("certified_quantity");
      return {
        id: String(r.id),
        allocationId: String(r.allocation_id),
        boqItemId: String(r.boq_item_id),
        itemCode: String(r.item_code),
        itemName: String(r.item_name),
        unit: (r.unit as string) ?? null,
        locationName: String(r.location_name),
        locationParent: (r.location_parent as string) ?? null,
        layer: (r.layer as string) ?? null,
        itemApprovedQuantity: approved.get(String(r.boq_item_id)) ?? null,
        measuredQuantity: s("measured_quantity")!,
        previousQuantity: s("previous_quantity")!,
        previousAmount: s("previous_amount")!,
        claimedQuantity: s("claimed_quantity")!,
        claimedAmount: s("claimed_amount")!,
        certifiedQuantity: certified,
        certifiedAmount: s("certified_amount"),
        uncertifiedQuantity: certified === null ? null : decimal.sub(s("claimed_quantity")!, certified),
        reason: (r.reason as string) ?? null,
        reasonLabel: r.reason ? certificationReasonLabel(settings, String(r.reason)) : null,
        comment: (r.comment as string) ?? null,
      };
    });
    return { ...summary!, lines, receipts: await this.receiptsOf(this.db, ctx.tenantId, projectId, bill.id) };
  }

  /**
   * Starts the next bill: every allocation of a billable item with approved measurements up to `measuredUpTo` (or
   * certified on the previous bill), claimed up to what is measured but never beyond the item's approved quantity.
   * Uncertified quantity of the previous bill is claimed again, because claims are cumulative.
   * A hard stop (ADR 0026): refused while the project has a gap that blocks billing (an item with no rate, quantity or
   * unit, or no customer on the contract), checked on the whole project.
   */
  async create(ctx: RequestContext, projectId: string, input: BillCreateInput): Promise<BillView> {
    const project = await this.access.get(ctx, projectId);
    const measuredUpTo = input.measuredUpTo ?? input.billDate;
    if (input.billDate > todayIn(project.timezone)) throw new BadRequestException("The bill date cannot be in the future");
    await this.gaps.require(ctx, projectId, "bill_create");
    const terms = await this.variations.itemTerms(ctx, projectId);
    const id = await this.db.transaction(async (tx) => {
      const contract = await upstreamContract(tx, ctx.tenantId, projectId);
      if (!contract) throw new ConflictException("This project has no customer contract to bill");
      await tx.execute(sql`select id from contracts where id = ${contract.id} and tenant_id = ${ctx.tenantId} for update`);
      const [previous] = await tx
        .select()
        .from(runningBills)
        .where(and(eq(runningBills.contractId, contract.id), eq(runningBills.tenantId, ctx.tenantId)))
        .orderBy(desc(runningBills.number))
        .limit(1);
      if (previous && previous.status !== "certified") {
        throw new ConflictException(`Bill ${previous.number} is not certified yet. Record its certification before starting the next bill.`);
      }
      if (previous && input.billDate < previous.billDate) throw new ConflictException(`The bill date cannot be before bill ${previous.number} (${previous.billDate})`);
      if (previous && measuredUpTo < previous.measuredUpTo) throw new ConflictException(`Measurements up to ${previous.measuredUpTo} are already on bill ${previous.number}`);

      const prevLines = previous ? await tx.select().from(runningBillLines).where(and(eq(runningBillLines.billId, previous.id), eq(runningBillLines.tenantId, ctx.tenantId))) : [];
      const prevBy = new Map(prevLines.map((l) => [l.allocationId, l]));
      const measured = await measuredQuantities(tx, ctx.tenantId, projectId, measuredUpTo);
      const work = await measuredWork(tx, ctx.tenantId, projectId, measuredUpTo);
      const allocs = billLineOrder(
        (
          await tx.execute(sql`
            select a.id, a.boq_item_id, b.code, a.from_chainage::text as "fromChainage", nd.name as "locationName" from allocations a
            join boq_items b on b.id = a.boq_item_id and b.tenant_id = a.tenant_id
            join location_nodes nd on nd.id = a.location_node_id and nd.tenant_id = a.tenant_id
            where a.project_id = ${projectId} and a.tenant_id = ${ctx.tenantId} and b.contract_id = ${contract.id}
          `)
        ).rows as { id: string; boq_item_id: string; code: string; fromChainage: string | null; locationName: string }[],
      );
      const termsBy = new Map(terms.map((t) => [t.boqItemId, t]));
      const byItem = new Map<string, string[]>();
      for (const a of allocs) byItem.set(a.boq_item_id, [...(byItem.get(a.boq_item_id) ?? []), a.id]);

      const lines: Omit<typeof runningBillLines.$inferInsert, "billId">[] = [];
      for (const [itemId, ids] of byItem) {
        const t = termsBy.get(itemId);
        const billable = t?.billable ?? false;
        const claims = defaultClaims(
          ids.map((a) => measured.get(a) ?? "0"),
          billable ? (t!.approvedQuantity ?? "0") : "0",
          ids.map((a) => prevBy.get(a)?.certifiedQuantity ?? "0"),
        );
        ids.forEach((a, i) => {
          const prev = prevBy.get(a);
          const m = measured.get(a) ?? "0";
          if (decimal.cmp(m, "0") === 0 && !prev) return;
          lines.push({
            tenantId: ctx.tenantId,
            allocationId: a,
            boqItemId: itemId,
            sort: lines.length,
            measuredQuantity: m,
            previousQuantity: prev?.certifiedQuantity ?? "0",
            previousAmount: prev?.certifiedAmount ?? "0",
            claimedQuantity: claims[i]!,
            claimedAmount: t ? valueOfQuantity(work.get(a) ?? [], t, claims[i]!, measuredUpTo) : "0",
          });
        });
      }
      if (!lines.length) throw new ConflictException(`Nothing to bill: there are no approved measurements up to ${measuredUpTo}`);
      const [bill] = await tx
        .insert(runningBills)
        .values({
          tenantId: ctx.tenantId,
          projectId,
          contractId: contract.id,
          number: (previous?.number ?? 0) + 1,
          billDate: input.billDate,
          measuredUpTo,
          terms: contract.paymentTerms,
          previousAmount: previous?.certifiedAmount ?? "0",
          createdBy: ctx.identityId,
        })
        .returning();
      for (let i = 0; i < lines.length; i += 500) await tx.insert(runningBillLines).values(lines.slice(i, i + 500).map((l) => ({ ...l, billId: bill!.id })));
      await recalcBill(tx, ctx.tenantId, bill!.id);
      await this.audit.record(ctx, { action: "create", entityType: "running_bill", entityId: bill!.id, after: { number: bill!.number, billDate: input.billDate, measuredUpTo, lines: lines.length } }, tx);
      return bill!.id;
    });
    return this.get(ctx, projectId, id);
  }

  /** Sets claimed up-to-date quantities on a draft bill, within what is measured and the items' approved quantities. */
  async updateClaims(ctx: RequestContext, projectId: string, id: string, input: BillClaimsInput): Promise<BillView> {
    await this.access.get(ctx, projectId);
    const terms = await this.variations.itemTerms(ctx, projectId);
    await this.db.transaction(async (tx) => {
      const bill = await findBill(tx, ctx.tenantId, projectId, id, true);
      if (bill.status !== "draft") throw new ConflictException("Only a draft bill's claims can change");
      const lines = await linesOf(tx, ctx.tenantId, bill.id);
      const byId = new Map(lines.map((l) => [l.id, l]));
      const work = await measuredWork(tx, ctx.tenantId, projectId, bill.measuredUpTo);
      const termsBy = new Map(terms.map((t) => [t.boqItemId, t]));
      const changed: { line: LineRow; claimedQuantity: string }[] = [];
      for (const c of input.lines) {
        const line = byId.get(c.lineId);
        if (!line) throw new NotFoundException("Bill line not found");
        if (decimal.cmp(c.claimedQuantity, line.measuredQuantity) > 0) {
          throw new ConflictException(`${await lineLabel(tx, ctx.tenantId, line)}: the claim cannot be more than the ${decimal.norm(line.measuredQuantity)} measured`);
        }
        changed.push({ line, claimedQuantity: c.claimedQuantity });
      }
      const next = new Map(lines.map((l) => [l.id, l.claimedQuantity]));
      for (const c of changed) next.set(c.line.id, c.claimedQuantity);
      await checkItemCaps(tx, ctx.tenantId, lines, next, termsBy);
      for (const c of changed) {
        const t = termsBy.get(c.line.boqItemId);
        const claimedAmount = t ? valueOfQuantity(work.get(c.line.allocationId) ?? [], t, c.claimedQuantity, bill.measuredUpTo) : "0";
        await tx.update(runningBillLines).set({ claimedQuantity: c.claimedQuantity, claimedAmount }).where(and(eq(runningBillLines.id, c.line.id), eq(runningBillLines.tenantId, ctx.tenantId)));
      }
      await recalcBill(tx, ctx.tenantId, bill.id);
      // Only real changes: whoever is recorded here may no longer approve the bill.
      const edited = changed.filter((c) => decimal.cmp(c.claimedQuantity, c.line.claimedQuantity) !== 0).map((c) => ({ lineId: c.line.id, claimedQuantity: c.claimedQuantity }));
      if (edited.length) await this.audit.record(ctx, { action: "update_claims", entityType: "running_bill", entityId: bill.id, after: edited }, tx);
    });
    return this.get(ctx, projectId, id);
  }

  /** Deletes a draft bill. Bills sent to the customer are records and stay. */
  async remove(ctx: RequestContext, projectId: string, id: string) {
    await this.access.get(ctx, projectId);
    await this.db.transaction(async (tx) => {
      const bill = await findBill(tx, ctx.tenantId, projectId, id, true);
      if (bill.status !== "draft") throw new ConflictException("Only a draft bill can be deleted");
      await tx.delete(runningBills).where(and(eq(runningBills.id, bill.id), eq(runningBills.tenantId, ctx.tenantId)));
      await this.audit.record(ctx, { action: "delete", entityType: "running_bill", entityId: bill.id, before: bill }, tx);
    });
  }

  /**
   * Submits a draft bill for internal approval (ADR 0011); approval sends the claim to the customer. A hard stop like
   * create (ADR 0026): a gap opened after the bill was created stops it here.
   */
  async submit(ctx: RequestContext, projectId: string, id: string, note?: string) {
    await this.access.get(ctx, projectId);
    const bill = await findBill(this.db, ctx.tenantId, projectId, id);
    await this.gaps.require(ctx, projectId, "bill_submit");
    return this.approvals.submit(ctx, { recordType: RUNNING_BILL_RECORD, projectId, recordId: bill.id, note });
  }

  /**
   * Records the customer's certification of a claimed bill. Lines not given are certified as claimed; a line
   * certified below its claim needs an active certification reason, and a comment where the reason asks for one.
   * The uncertified quantity is claimed again on the next bill.
   */
  async certify(ctx: RequestContext, projectId: string, id: string, input: BillCertifyInput): Promise<BillView> {
    const project = await this.access.get(ctx, projectId);
    if (input.certifiedOn > todayIn(project.timezone)) throw new BadRequestException("The certification date cannot be in the future");
    const settings = await this.settings.forProject(ctx, project);
    const terms = new Map((await this.variations.itemTerms(ctx, projectId)).map((t) => [t.boqItemId, t]));
    await this.db.transaction(async (tx) => {
      const bill = await findBill(tx, ctx.tenantId, projectId, id, true);
      if (bill.status !== "claimed") throw new ConflictException(bill.status === "certified" ? "This bill is already certified" : "Only a bill sent to the customer (approved) can be certified");
      if (input.certifiedOn < bill.billDate) throw new BadRequestException(`The certification date cannot be before the bill date (${bill.billDate})`);
      const lines = await linesOf(tx, ctx.tenantId, bill.id);
      const given = new Map(input.lines.map((l) => [l.lineId, l]));
      for (const lineId of given.keys()) if (!lines.some((l) => l.id === lineId)) throw new NotFoundException("Bill line not found");
      // Certified never goes past the approved quantity, even if a variation reduced it after the claim.
      await checkItemCaps(tx, ctx.tenantId, lines, new Map(lines.map((l) => [l.id, given.get(l.id)?.certifiedQuantity ?? l.claimedQuantity])), terms);
      const work = await measuredWork(tx, ctx.tenantId, projectId, bill.measuredUpTo);
      for (const line of lines) {
        const g = given.get(line.id);
        const certified = g ? g.certifiedQuantity : line.claimedQuantity;
        const label = async () => lineLabel(tx, ctx.tenantId, line);
        if (decimal.cmp(certified, line.claimedQuantity) > 0) throw new ConflictException(`${await label()}: the certified quantity cannot be more than the ${decimal.norm(line.claimedQuantity)} claimed`);
        const short = decimal.cmp(certified, line.claimedQuantity) < 0;
        let reason: string | null = null;
        let comment: string | null = g?.comment || null;
        if (short) {
          const def = settings.certificationReasons.find((r) => r.key === g?.reason && r.active);
          if (!def) throw new BadRequestException(`${await label()}: choose why less than claimed was certified`);
          if (def.needsComment && !comment) throw new BadRequestException(`${await label()}: "${def.label}" needs a comment`);
          reason = def.key;
        } else comment = null;
        const t = terms.get(line.boqItemId);
        const certifiedAmount = t ? valueOfQuantity(work.get(line.allocationId) ?? [], t, certified, bill.measuredUpTo) : "0";
        await tx
          .update(runningBillLines)
          .set({ certifiedQuantity: certified, certifiedAmount, reason, comment })
          .where(and(eq(runningBillLines.id, line.id), eq(runningBillLines.tenantId, ctx.tenantId)));
      }
      await tx
        .update(runningBills)
        .set({ status: "certified", certifiedOn: input.certifiedOn, certificationReference: input.reference || null, certifiedAt: new Date() })
        .where(and(eq(runningBills.id, bill.id), eq(runningBills.tenantId, ctx.tenantId)));
      await recalcBill(tx, ctx.tenantId, bill.id);
      await this.setOffCredits(tx, ctx, projectId, bill.id, input.certifiedOn);
      await this.audit.record(ctx, { action: "certify", entityType: "running_bill", entityId: bill.id, after: input }, tx);
    });
    return this.get(ctx, projectId, id);
  }

  /**
   * Undoes a certification recorded by mistake: the latest bill goes back to claimed, to be certified again. Refused
   * while anything rests on the certificate: a later bill, an invoice, or money received. Its set-offs are cancelled by
   * opposite entries. What was certified before stays in the audit log.
   */
  async reopen(ctx: RequestContext, projectId: string, id: string, reason: string): Promise<BillView> {
    await this.access.get(ctx, projectId);
    await this.db.transaction(async (tx) => {
      const bill = await findBill(tx, ctx.tenantId, projectId, id, true);
      if (bill.status !== "certified") throw new ConflictException("Only a certified bill has a certification to undo");
      const one = async (q: ReturnType<typeof sql>) => (await tx.execute(q)).rows[0] as { v: string } | undefined;
      if (await one(sql`select number::text as v from running_bills where contract_id = ${bill.contractId} and tenant_id = ${ctx.tenantId} and number > ${bill.number} limit 1`)) {
        throw new ConflictException("Only the latest bill's certification can be undone: a later bill is built on this one. Delete it first if it is a draft.");
      }
      if (await one(sql`select id::text as v from client_invoices where bill_id = ${bill.id} and tenant_id = ${ctx.tenantId} and status <> 'cancelled' limit 1`)) {
        throw new ConflictException("This bill has an invoice. Delete the draft or cancel the issued invoice first.");
      }
      const paid = await one(sql`select coalesce(sum(amount), 0)::text as v from cash_transactions where bill_id = ${bill.id} and tenant_id = ${ctx.tenantId} and set_off_bill_id is null`);
      if (decimal.cmp(paid!.v, "0") !== 0) throw new ConflictException("Money is recorded against this bill. Reverse those payments first.");
      const released = await one(sql`select coalesce(sum(amount), 0)::text as v from cash_transactions where retention_bill_id = ${bill.id} and tenant_id = ${ctx.tenantId}`);
      if (decimal.cmp(released!.v, "0") !== 0) throw new ConflictException("Retention of this bill has been received. Reverse that first.");

      // Both sides of each set-off made with this certification, not already cancelled.
      await tx.execute(sql`
        insert into cash_transactions (tenant_id, project_id, direction, basis, amount, txn_date, note, bill_id, set_off_bill_id, reversal_of, created_by)
        select c.tenant_id, c.project_id, c.direction, c.basis, -c.amount, c.txn_date, ${`Set-off cancelled: ${reason}`}, c.bill_id, c.set_off_bill_id, c.id, ${ctx.identityId}
        from cash_transactions c
        where c.tenant_id = ${ctx.tenantId} and c.project_id = ${projectId} and c.set_off_bill_id is not null and c.reversal_of is null
          and (c.bill_id = ${bill.id} or c.set_off_bill_id = ${bill.id})
          and not exists (select 1 from cash_transactions r where r.reversal_of = c.id and r.tenant_id = c.tenant_id)`);

      const before = await linesOf(tx, ctx.tenantId, bill.id);
      await tx
        .update(runningBillLines)
        .set({ certifiedQuantity: null, certifiedAmount: null, reason: null, comment: null })
        .where(and(eq(runningBillLines.billId, bill.id), eq(runningBillLines.tenantId, ctx.tenantId)));
      await tx
        .update(runningBills)
        .set({ status: "claimed", certifiedOn: null, certificationReference: null, certifiedAt: null })
        .where(and(eq(runningBills.id, bill.id), eq(runningBills.tenantId, ctx.tenantId)));
      await recalcBill(tx, ctx.tenantId, bill.id);
      await this.audit.record(
        ctx,
        {
          action: "reopen_certification",
          entityType: "running_bill",
          entityId: bill.id,
          before: {
            certifiedOn: bill.certifiedOn,
            certificationReference: bill.certificationReference,
            lines: before.map((l) => ({ id: l.id, certifiedQuantity: l.certifiedQuantity, reason: l.reason, comment: l.comment })),
          },
          after: { reason },
        },
        tx,
      );
    });
    return this.get(ctx, projectId, id);
  }

  // ---------- Receipts ----------

  async receipts(ctx: RequestContext, projectId: string): Promise<ReceiptView[]> {
    await this.access.get(ctx, projectId);
    return this.receiptsOf(this.db, ctx.tenantId, projectId);
  }

  /** Records money received: against a certified bill (never more than its net payable), or with a note and no bill. */
  async addReceipt(ctx: RequestContext, projectId: string, input: ReceiptInput): Promise<ReceiptView> {
    const project = await this.access.get(ctx, projectId);
    if (input.receivedOn > todayIn(project.timezone)) throw new BadRequestException("The receipt date cannot be in the future");
    const id = await this.db.transaction(async (tx) => {
      if (input.billId) {
        const bill = await findBill(tx, ctx.tenantId, projectId, input.billId, true);
        if (bill.status !== "certified") throw new ConflictException("Receipts settle certified bills. Record the bill's certification first.");
        if (input.receivedOn < bill.certifiedOn!) throw new BadRequestException(`The receipt cannot be dated before the bill was certified (${bill.certifiedOn})`);
        const received = await receivedOn(tx, ctx.tenantId, bill.id);
        const left = decimal.sub(bill.netPayable, received);
        if (decimal.cmp(input.amount, left) > 0) throw new ConflictException(`Only ${decimal.round(left, 2)} is outstanding on bill ${bill.number}`);
      }
      const [row] = await tx
        .insert(cashTransactions)
        .values({
          tenantId: ctx.tenantId,
          projectId,
          direction: "in",
          basis: "received",
          amount: input.amount,
          txnDate: input.receivedOn,
          reference: input.reference || null,
          note: input.note || null,
          billId: input.billId ?? null,
          createdBy: ctx.identityId,
        })
        .returning();
      await this.audit.record(ctx, { action: "create", entityType: "receipt", entityId: row!.id, after: row }, tx);
      return row!.id;
    });
    return (await this.receiptsOf(this.db, ctx.tenantId, projectId)).find((r) => r.id === id)!;
  }

  /**
   * Takes a wrong payment back with a negative entry of the same date, so every total corrects itself and both stay on
   * record. A payment recorded on an invoice in one go, split between the bill and the tax, is reversed as a whole.
   */
  async reverseReceipt(ctx: RequestContext, projectId: string, id: string, reason: string): Promise<ReceiptView[]> {
    await this.access.get(ctx, projectId);
    if (!isUuid(id)) throw new NotFoundException("Payment not found");
    await this.db.transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(cashTransactions)
        .where(and(eq(cashTransactions.id, id), eq(cashTransactions.projectId, projectId), eq(cashTransactions.tenantId, ctx.tenantId), eq(cashTransactions.direction, "in")))
        .for("update");
      if (!row) throw new NotFoundException("Payment not found");
      if (row.setOffBillId) throw new ConflictException("This entry deducts one bill from another and is not a payment, so it cannot be reversed");
      if (row.reversalOf) throw new ConflictException("This entry is itself a reversal. Record the payment again instead.");
      // One payment's entries were written together: same invoice, same moment, same date and reference.
      const together = row.retentionBillId
        ? sql`(c.id = ${row.id} or (c.retention_bill_id is not null and c.created_at = (select created_at from cash_transactions where id = ${row.id} and tenant_id = ${ctx.tenantId}) and c.txn_date = ${row.txnDate} and c.reference is not distinct from ${row.reference}))`
        : row.clientInvoiceId
        ? sql`(c.id = ${row.id} or (c.client_invoice_id = ${row.clientInvoiceId} and c.created_at = (select created_at from cash_transactions where id = ${row.id} and tenant_id = ${ctx.tenantId}) and c.txn_date = ${row.txnDate} and c.reference is not distinct from ${row.reference}))`
        : sql`c.id = ${row.id}`;
      const res = await tx.execute(sql`
        insert into cash_transactions (tenant_id, project_id, direction, basis, amount, txn_date, reference, note, bill_id, client_invoice_id, retention_bill_id, reversal_of, created_by)
        select c.tenant_id, c.project_id, c.direction, c.basis, -c.amount, c.txn_date, c.reference, ${`Reversal: ${reason}`}, c.bill_id, c.client_invoice_id, c.retention_bill_id, c.id, ${ctx.identityId}
        from cash_transactions c
        where c.tenant_id = ${ctx.tenantId} and c.project_id = ${projectId} and c.reversal_of is null and ${together}
          and not exists (select 1 from cash_transactions r where r.reversal_of = c.id and r.tenant_id = c.tenant_id)
        returning reversal_of`);
      if (!res.rows.length) throw new ConflictException("This payment is already reversed");
      await this.audit.record(ctx, { action: "reverse", entityType: "receipt", entityId: row.id, before: row, after: { reason, entries: res.rows.length } }, tx);
    });
    return this.receiptsOf(this.db, ctx.tenantId, projectId);
  }

  /**
   * Records retention received back, as one amount spread over the certified bills it is held on (allocateRetention).
   * Never more than is held on bills certified by that day.
   */
  async addRetentionRelease(ctx: RequestContext, projectId: string, input: RetentionReleaseInput): Promise<ReceiptView[]> {
    const project = await this.access.get(ctx, projectId);
    if (input.receivedOn > todayIn(project.timezone)) throw new BadRequestException("The receipt date cannot be in the future");
    await this.db.transaction(async (tx) => {
      const contract = await upstreamContract(tx, ctx.tenantId, projectId);
      if (!contract) throw new ConflictException("This project has no customer contract");
      // Locked, so two releases cannot both take the same retention.
      await tx.execute(sql`select id from contracts where id = ${contract.id} and tenant_id = ${ctx.tenantId} for update`);
      const res = await tx.execute(sql`
        select b.id, b.retention_amount::text as retention, b.terms, b.certified_on <= ${input.receivedOn} as due,
          coalesce((select sum(c.amount) from cash_transactions c where c.retention_bill_id = b.id and c.tenant_id = b.tenant_id), 0)::text as released
        from running_bills b where b.tenant_id = ${ctx.tenantId} and b.contract_id = ${contract.id} and b.status = 'certified' order by b.number`);
      const bills = (res.rows as { id: string; retention: string; terms: unknown; due: boolean; released: string }[])
        .filter((r) => r.due)
        .map((r) => ({ id: r.id, retention: decimal.norm(r.retention), released: decimal.norm(r.released), terms: paymentTermsSchema.parse(r.terms) }));
      const held = decimal.sub(decimal.sum(bills.map((b) => b.retention)), decimal.sum(bills.map((b) => b.released)));
      if (decimal.cmp(input.amount, held) > 0) throw new ConflictException(`Only ${decimal.round(held, 2)} of retention is held on bills certified by ${input.receivedOn}`);
      const rows = allocateRetention(bills, input.amount).map((a) => ({
        tenantId: ctx.tenantId,
        projectId,
        direction: "in",
        basis: "received",
        amount: a.amount,
        txnDate: input.receivedOn,
        reference: input.reference || null,
        note: input.note || null,
        retentionBillId: a.billId,
        createdBy: ctx.identityId,
      }));
      await tx.insert(cashTransactions).values(rows);
      await this.audit.record(ctx, { action: "create", entityType: "retention_release", entityId: contract.id, after: input }, tx);
    });
    return this.receiptsOf(this.db, ctx.tenantId, projectId);
  }

  // ---------- Ledger for the cash forecast ----------

  /**
   * Every bill of the project with its copied terms, dates, certified amounts, deductions, receipts and retention
   * release dates: what the cash forecast from terms (backlog C5) reads. Oldest first.
   */
  async ledger(ctx: RequestContext, projectId: string): Promise<BillLedger> {
    const project = await this.access.get(ctx, projectId);
    const contract = await upstreamContract(this.db, ctx.tenantId, projectId);
    const [summaries, receipts, forecast] = await Promise.all([
      this.summaries(this.db, ctx.tenantId, projectId),
      this.receiptsOf(this.db, ctx.tenantId, projectId),
      this.forecast.forProject(ctx, projectId),
    ]);
    const completionDate = forecast.projectedFinish ?? project.endDate ?? null;
    return {
      contractId: contract?.id ?? null,
      currentTerms: contract?.paymentTerms ?? null,
      completionDate,
      completionSource: forecast.projectedFinish ? "projected" : project.endDate ? "planned" : null,
      bills: summaries.reverse().map((b) => ({
        ...b,
        receipts: receipts.filter((r) => r.billId === b.id),
        retentionReleases: b.status === "certified" ? retentionReleases(b.retention, b.terms, completionDate) : [],
      })),
      otherReceipts: receipts.filter((r) => r.billId === null && r.retentionBillId === null),
    };
  }

  // ---------- internals ----------

  /**
   * A negative bill is money owed to the customer. When a later bill is certified with something to pay, what is still
   * owed is deducted from it, oldest first: an entry on each bill, adding up to nothing, so no money is counted.
   */
  private async setOffCredits(tx: Tx, ctx: RequestContext, projectId: string, billId: string, date: string) {
    const bill = await findBill(tx, ctx.tenantId, projectId, billId);
    let left = bill.netPayable;
    if (decimal.cmp(left, "0") <= 0) return;
    const res = await tx.execute(sql`
      select b.id, b.number, (b.net_payable - coalesce((select sum(c.amount) from cash_transactions c where c.bill_id = b.id and c.tenant_id = b.tenant_id), 0))::text as outstanding
      from running_bills b
      where b.tenant_id = ${ctx.tenantId} and b.contract_id = ${bill.contractId} and b.status = 'certified' and b.net_payable < 0 and b.number < ${bill.number}
      order by b.number`);
    const L = await projectLabels(tx, ctx.tenantId, projectId);
    const name = (number: number) => `${L.label("running_bill").toLowerCase()} ${number}`;
    for (const credit of res.rows as { id: string; number: number; outstanding: string }[]) {
      const owed = decimal.neg(decimal.norm(credit.outstanding));
      if (decimal.cmp(owed, "0") <= 0 || decimal.cmp(left, "0") <= 0) continue;
      const amount = decimal.cmp(owed, left) < 0 ? owed : left;
      const entry = { tenantId: ctx.tenantId, projectId, direction: "in", basis: "received", txnDate: date, createdBy: ctx.identityId };
      await tx.insert(cashTransactions).values([
        { ...entry, amount: decimal.neg(amount), billId: credit.id, setOffBillId: bill.id, note: `Set-off: deducted on ${name(bill.number)}` },
        { ...entry, amount, billId: bill.id, setOffBillId: credit.id, note: `Set-off: credit of ${name(credit.number)}` },
      ]);
      left = decimal.sub(left, amount);
    }
  }

  private async summaries(db: Conn, tenantId: string, projectId: string, billId?: string): Promise<BillSummary[]> {
    const [project] = await db.select({ timezone: projects.timezone }).from(projects).where(and(eq(projects.id, projectId), eq(projects.tenantId, tenantId)));
    // The day the claim was sent, at the site.
    const siteDay = new Intl.DateTimeFormat("en-CA", { timeZone: project?.timezone ?? "UTC", year: "numeric", month: "2-digit", day: "2-digit" });
    const rows = await db
      .select({
        bill: runningBills,
        // Qualified by hand: drizzle writes the outer table's columns unqualified, which the subquery would capture.
        lineCount: sql<number>`(select count(*)::int from running_bill_lines l where l.bill_id = "running_bills"."id" and l.tenant_id = "running_bills"."tenant_id")`,
        received: sql<string>`(select coalesce(sum(c.amount), 0)::text from cash_transactions c where c.bill_id = "running_bills"."id" and c.tenant_id = "running_bills"."tenant_id")`,
        released: sql<string>`(select coalesce(sum(c.amount), 0)::text from cash_transactions c where c.retention_bill_id = "running_bills"."id" and c.tenant_id = "running_bills"."tenant_id")`,
      })
      .from(runningBills)
      .where(and(eq(runningBills.projectId, projectId), eq(runningBills.tenantId, tenantId), billId ? eq(runningBills.id, billId) : undefined))
      .orderBy(desc(runningBills.number));
    return rows.map(({ bill: b, lineCount, received, released }) => {
      const certified = b.status === "certified";
      const recv = decimal.norm(received);
      return {
        id: b.id,
        number: b.number,
        status: b.status as BillStatus,
        billDate: b.billDate,
        measuredUpTo: b.measuredUpTo,
        claimedOn: b.claimedAt ? siteDay.format(b.claimedAt) : null,
        certifiedOn: b.certifiedOn,
        certificationReference: b.certificationReference,
        dueDate: certified && b.certifiedOn ? dueDate(b.certifiedOn, b.terms) : null,
        terms: b.terms,
        claimedAmount: decimal.norm(b.claimedAmount),
        certifiedAmount: n(b.certifiedAmount),
        previousAmount: decimal.norm(b.previousAmount),
        thisBillClaimed: decimal.sub(b.claimedAmount, b.previousAmount),
        thisBillCertified: b.certifiedAmount === null ? null : decimal.sub(b.certifiedAmount, b.previousAmount),
        retention: decimal.norm(b.retentionAmount),
        retentionReleased: decimal.norm(released),
        advanceRecovery: decimal.norm(b.advanceRecovery),
        netPayable: decimal.norm(b.netPayable),
        received: recv,
        outstanding: certified ? decimal.sub(b.netPayable, recv) : "0",
        lineCount: Number(lineCount),
      };
    });
  }

  private async receiptsOf(db: Conn, tenantId: string, projectId: string, billId?: string): Promise<ReceiptView[]> {
    const rows = await db
      .select()
      .from(cashTransactions)
      .where(
        and(
          eq(cashTransactions.projectId, projectId),
          eq(cashTransactions.tenantId, tenantId),
          eq(cashTransactions.direction, "in"),
          eq(cashTransactions.basis, "received"),
          billId ? eq(cashTransactions.billId, billId) : undefined,
        ),
      )
      .orderBy(cashTransactions.txnDate, cashTransactions.createdAt);
    const reversed = new Set(rows.map((r) => r.reversalOf));
    return rows.map((r) => ({ id: r.id, billId: r.billId, amount: decimal.norm(r.amount), receivedOn: r.txnDate, reference: r.reference, note: r.note, createdAt: iso(r.createdAt)!, reversalOf: r.reversalOf, reversed: reversed.has(r.id), setOffBillId: r.setOffBillId, retentionBillId: r.retentionBillId }));
  }
}

/** Loads one bill of a project, optionally locking it. */
export async function findBill(db: Conn, tenantId: string, projectId: string, id: string, lock = false): Promise<BillRow> {
  if (!isUuid(id)) throw new NotFoundException("Bill not found");
  const q = db
    .select()
    .from(runningBills)
    .where(and(eq(runningBills.id, id), eq(runningBills.projectId, projectId), eq(runningBills.tenantId, tenantId)));
  const [b] = lock ? await q.for("update") : await q;
  if (!b) throw new NotFoundException("Bill not found");
  return b;
}

export async function linesOf(db: Conn, tenantId: string, billId: string): Promise<LineRow[]> {
  return db
    .select()
    .from(runningBillLines)
    .where(and(eq(runningBillLines.billId, billId), eq(runningBillLines.tenantId, tenantId)))
    .orderBy(runningBillLines.sort);
}

async function receivedOn(db: Conn, tenantId: string, billId: string) {
  const res = await db.execute(sql`select coalesce(sum(amount), 0)::text as v from cash_transactions where bill_id = ${billId} and tenant_id = ${tenantId}`);
  return decimal.norm((res.rows[0] as { v: string }).v);
}

async function lineLabel(db: Conn, tenantId: string, line: LineRow) {
  const r = (
    await db.execute(sql`
      select b.code, nd.name from allocations a join boq_items b on b.id = a.boq_item_id and b.tenant_id = a.tenant_id
      join location_nodes nd on nd.id = a.location_node_id and nd.tenant_id = a.tenant_id
      where a.id = ${line.allocationId} and a.tenant_id = ${tenantId}
    `)
  ).rows[0] as { code: string; name: string };
  return `${r.code} at ${r.name}`;
}

/**
 * Claims of each item add up to at most its approved quantity: quantity waiting on a submitted variation, and items
 * still proposed, are never billed.
 */
export async function checkItemCaps(db: Conn, tenantId: string, lines: LineRow[], claims: Map<string, string>, terms: Map<string, ItemTerms>) {
  const totals = new Map<string, string>();
  for (const l of lines) totals.set(l.boqItemId, decimal.add(totals.get(l.boqItemId) ?? "0", claims.get(l.id) ?? l.claimedQuantity));
  for (const [itemId, total] of totals) {
    if (decimal.cmp(total, "0") === 0) continue;
    const t = terms.get(itemId);
    const approved = t?.billable ? (t.approvedQuantity ?? "0") : "0";
    if (decimal.cmp(total, approved) > 0) {
      const code = (await db.execute(sql`select code from boq_items where id = ${itemId} and tenant_id = ${tenantId}`)).rows[0] as { code: string };
      const pending = t && decimal.cmp(t.pendingQuantity, "0") > 0 ? `; ${t.pendingQuantity} more waits on a variation and is billed once it is approved` : "";
      throw new ConflictException(`Claims on ${code.code} add up to ${total}, more than its approved quantity of ${approved}${pending}`);
    }
  }
}

/** Recomputes a bill's gross amounts, deductions and net payable from its lines and its copied terms. */
export async function recalcBill(tx: Tx, tenantId: string, billId: string) {
  const [bill] = await tx.select().from(runningBills).where(and(eq(runningBills.id, billId), eq(runningBills.tenantId, tenantId)));
  const sums = (
    await tx.execute(sql`
      select coalesce(sum(claimed_amount), 0)::text as claimed, sum(certified_amount)::text as certified
      from running_bill_lines where bill_id = ${billId} and tenant_id = ${tenantId}
    `)
  ).rows[0] as { claimed: string; certified: string | null };
  const certified = bill!.status === "certified" ? decimal.norm(sums.certified ?? "0") : null;
  const recoveredBefore = (
    await tx.execute(sql`
      select coalesce(sum(advance_recovery), 0)::text as v from running_bills
      where contract_id = ${bill!.contractId} and tenant_id = ${tenantId} and number < ${bill!.number} and status = 'certified'
    `)
  ).rows[0] as { v: string };
  const t = billTotals({ upToDate: certified ?? sums.claimed, previous: bill!.previousAmount, terms: paymentTermsSchema.parse(bill!.terms), advanceRecoveredBefore: recoveredBefore.v });
  await tx
    .update(runningBills)
    .set({ claimedAmount: sums.claimed, certifiedAmount: certified, retentionAmount: t.retention, advanceRecovery: t.advanceRecovery, netPayable: t.netPayable })
    .where(and(eq(runningBills.id, billId), eq(runningBills.tenantId, tenantId)));
}
