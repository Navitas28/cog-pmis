/**
 * Measurement book, running bills and receipts on a seeded project (backlog C3, ADR 0013), written as the API would
 * leave them:
 * - Every complete month the site's reported work is measured at month end (approved by the project manager), and a
 *   bill is made three days later from those measurements, approved inside the company and certified ten days on.
 * - The bill before last was certified short on its largest line (the reason is configurable per project), so the
 *   uncertified quantity is claimed again on the last bill, which waits for the customer's certification.
 * - Bills are received in full at their due date (certification plus credit days), except the bill before last,
 *   which is receivable. A mobilisation advance, if the terms have one, is received early on and recovered per bill.
 * - This month, a few measurements wait for approval, one is a draft with dimensions, and one approved correction
 *   leaves an allocation certified beyond what is now measured, so the item position view flags it. Two more are
 *   approved already, so the cash forecast has work measured but not billed (ADR 0015).
 */
import { decimal, measurementCode, measurementQuantity, type MeasurementRowInput, type PaymentTerms } from "@pmis/shared";
import { and, eq, sql } from "drizzle-orm";
import { projectLabels } from "../../common/labels";
import { newId } from "../../common/tree";
import { billLineOrder, billTotals, defaultClaims, dueDate, valueOfQuantity } from "../../billing/bill-math";
import * as s from "../schema";
import { addDays, iso, todayUtc, type Tx } from "./helpers";

interface BillingSeed {
  tenantId: string;
  projectCode: string;
  /** Who measures (maker), who prepares bills, and who approves both (checker). */
  site: string;
  qs: string;
  pm: string;
  /** Certification reason of the short-certified line. */
  shortReason: { key: string; comment: string };
  /** Line of the item (by code) whose measurement is corrected after certification. */
  correctionItemCode: string;
}

const day = (d: string, n: number) => iso(addDays(new Date(`${d}T00:00:00Z`), n));
const monthEnd = (month: string) => iso(new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)));
const q4 = (n: number) => (Math.round(n * 1000) / 1000).toFixed(3);

export async function seedBilling(tx: Tx, ctx: BillingSeed) {
  const { tenantId } = ctx;
  const [project] = await tx.select().from(s.projects).where(and(eq(s.projects.tenantId, tenantId), eq(s.projects.code, ctx.projectCode)));
  const projectId = project!.id;
  const [contract] = await tx.select().from(s.contracts).where(and(eq(s.contracts.tenantId, tenantId), eq(s.contracts.projectId, projectId), eq(s.contracts.direction, "upstream")));
  const terms: PaymentTerms = contract!.paymentTerms;
  const today = iso(todayUtc());
  const L = await projectLabels(tx, tenantId, projectId);
  const currentMonth = today.slice(0, 7);

  // Allocations in bill order, with their item's approved quantity and rate.
  const allocs = billLineOrder(
    (
      await tx.execute(sql`
        select a.id, a.boq_item_id, b.code, b.quantity::text as approved, b.rate::text as rate, b.unit, b.status, a.from_chainage::text as "fromChainage", nd.name as "locationName"
        from allocations a join boq_items b on b.id = a.boq_item_id join location_nodes nd on nd.id = a.location_node_id
        where a.project_id = ${projectId} and a.tenant_id = ${tenantId}
      `)
    ).rows as { id: string; boq_item_id: string; code: string; approved: string; rate: string; unit: string | null; status: string; fromChainage: string | null; locationName: string }[],
  );
  const progress = (
    await tx.execute(sql`
      select allocation_id, to_char(work_date, 'YYYY-MM') as month, sum(quantity)::float8 as q
      from progress_entries where project_id = ${projectId} and tenant_id = ${tenantId} group by 1, 2
    `)
  ).rows as { allocation_id: string; month: string; q: number }[];
  const months = [...new Set(progress.map((p) => p.month))].filter((m) => m < currentMonth).sort();
  const doneIn = new Map<string, number>();
  for (const p of progress) doneIn.set(`${p.allocation_id}|${p.month}`, p.q);

  // ---------- Measurement book ----------
  let number = 0;
  const measurementRows: (typeof s.measurements.$inferInsert)[] = [];
  const measuredBy = new Map<string, { date: string; quantity: string }[]>();
  const requests: (typeof s.approvalRequests.$inferInsert)[] = [];
  const steps: (typeof s.approvalSteps.$inferInsert)[] = [];
  const at = (d: string, hours: number) => new Date(`${d}T${String(hours).padStart(2, "0")}:00:00Z`);
  const approved = (recordType: string, recordId: string, title: string, amount: string | null, submittedBy: string, submitted: string, decided: string, comment: string | null = null) => {
    const requestId = newId();
    requests.push({ id: requestId, tenantId, projectId, recordType, recordId, title, amount, status: "approved", submittedBy, submittedAt: at(submitted, 6), decidedAt: at(decided, 10) });
    steps.push({ tenantId, requestId, position: 1, name: "Project manager", approverRole: "project_manager", status: "approved", decidedBy: ctx.pm, decidedAt: at(decided, 10), comment });
  };
  const addMeasurement = (allocationId: string, measuredOn: string, rows: MeasurementRowInput[], status: string, note: string | null = null) => {
    const id = newId();
    number += 1;
    const quantity = measurementQuantity(rows);
    measurementRows.push({ id, tenantId, projectId, allocationId, number, measuredOn, rows, quantity, note, status, createdBy: ctx.site, createdAt: at(measuredOn, 5), submittedAt: status === "draft" ? null : at(measuredOn, 6), decidedAt: status === "approved" ? at(measuredOn, 10) : null });
    if (status === "approved") measuredBy.set(allocationId, [...(measuredBy.get(allocationId) ?? []), { date: measuredOn, quantity }]);
    return { id, number, quantity };
  };
  const alloc = new Map(allocs.map((a) => [a.id, a]));
  /** The title the engine gives a measurement submission (measurement-approval.ts). */
  const measurementTitle = (number: number, allocationId: string, quantity: string) => {
    const a = alloc.get(allocationId)!;
    return `${L.label("measurement")} ${measurementCode(number)}: ${a.code} at ${a.locationName}, ${decimal.norm(quantity)}${a.unit ? ` ${a.unit}` : ""}`;
  };
  // Each month measures the rounded cumulative progress less what was measured before, so rounding never drifts
  // (a finished allocation measures exactly its quantity, not 9,199.999).
  const measuredSoFar = new Map<string, number>();
  for (const month of months) {
    const end = monthEnd(month);
    for (const a of allocs) {
      const done = doneIn.get(`${a.id}|${month}`) ?? 0;
      if (done < 0.0005) continue;
      const cumulative = (measuredSoFar.get(a.id) ?? 0) + done;
      const qty = Math.round(cumulative * 1000) / 1000 - Math.round((measuredSoFar.get(a.id) ?? 0) * 1000) / 1000;
      measuredSoFar.set(a.id, cumulative);
      if (qty < 0.0005) continue;
      const m = addMeasurement(a.id, end, [{ description: "Measured jointly with the customer's engineer", quantity: q4(qty) }], "approved");
      approved("measurement", m.id, measurementTitle(m.number, a.id, m.quantity), decimal.round(decimal.mul(m.quantity, a.rate), 2), ctx.site, end, end);
    }
  }

  // ---------- Running bills ----------
  const measuredUpTo = (allocationId: string, date: string) => decimal.sum((measuredBy.get(allocationId) ?? []).filter((m) => m.date <= date).map((m) => m.quantity));
  const rates = (a: { rate: string }) => ({ baseRate: decimal.norm(a.rate), rateChanges: [] });
  const byItem = new Map<string, typeof allocs>();
  for (const a of allocs) byItem.set(a.boq_item_id, [...(byItem.get(a.boq_item_id) ?? []), a]);
  const billMonths = months.filter((m) => allocs.some((a) => decimal.cmp(measuredUpTo(a.id, monthEnd(m)), "0") > 0));
  let previous: { lines: Map<string, { quantity: string; amount: string }>; certifiedAmount: string; claimedAmount: string } | null = null;
  let recovered = "0";
  const bills: { id: string; number: number; certifiedOn: string | null; netPayable: string }[] = [];
  const lineRows: (typeof s.runningBillLines.$inferInsert)[] = [];
  for (const [i, month] of billMonths.entries()) {
    const number = i + 1;
    const last = i === billMonths.length - 1;
    const short = i === billMonths.length - 2;
    const upTo = monthEnd(month);
    // Never after today: in the first days of a month a later date could not be certified and would not count yet.
    const billDate = day(upTo, 3) < today ? day(upTo, 3) : today;
    const certifiedOn = last ? null : day(billDate, 10);
    const billId = newId();
    const lines: (typeof s.runningBillLines.$inferInsert & { claimedQuantity: string; claimedAmount: string })[] = [];
    for (const [itemId, list] of byItem) {
      const billable = list[0]!.status === "confirmed";
      const claims = defaultClaims(
        list.map((a) => measuredUpTo(a.id, upTo)),
        billable ? list[0]!.approved : "0",
        list.map((a) => previous?.lines.get(a.id)?.quantity ?? "0"),
      );
      list.forEach((a, k) => {
        const measured = measuredUpTo(a.id, upTo);
        const prev = previous?.lines.get(a.id);
        if (decimal.cmp(measured, "0") === 0 && !prev) return;
        lines.push({
          tenantId,
          billId,
          allocationId: a.id,
          boqItemId: itemId,
          sort: lines.length,
          measuredQuantity: measured,
          previousQuantity: prev?.quantity ?? "0",
          previousAmount: prev?.amount ?? "0",
          claimedQuantity: claims[k]!,
          claimedAmount: valueOfQuantity(measuredBy.get(a.id) ?? [], rates(a), claims[k]!, upTo),
        });
      });
    }
    // The customer certifies everything as claimed, except 40% of this bill's largest line on the bill before last.
    const shortLine = short ? [...lines].sort((x, y) => decimal.cmp(decimal.sub(y.claimedAmount, y.previousAmount!), decimal.sub(x.claimedAmount, x.previousAmount!)))[0] : undefined;
    for (const l of lines) {
      if (last) continue;
      let quantity = l.claimedQuantity;
      if (l === shortLine) {
        quantity = decimal.round(decimal.add(l.previousQuantity!, decimal.percentOf(decimal.sub(l.claimedQuantity, l.previousQuantity!), "60", 4)), 3);
        l.reason = ctx.shortReason.key;
        l.comment = ctx.shortReason.comment;
      }
      l.certifiedQuantity = quantity;
      l.certifiedAmount = valueOfQuantity(measuredBy.get(l.allocationId) ?? [], rates(alloc.get(l.allocationId)!), quantity, upTo);
    }
    const claimedAmount = decimal.sum(lines.map((l) => l.claimedAmount));
    const certifiedAmount = last ? null : decimal.sum(lines.map((l) => l.certifiedAmount!));
    const previousAmount = previous?.certifiedAmount ?? "0";
    const t = billTotals({ upToDate: certifiedAmount ?? claimedAmount, previous: previousAmount, terms, advanceRecoveredBefore: recovered });
    if (!last) recovered = decimal.add(recovered, t.advanceRecovery);
    await tx.insert(s.runningBills).values({
      id: billId,
      tenantId,
      projectId,
      contractId: contract!.id,
      number,
      billDate,
      measuredUpTo: upTo,
      status: last ? "claimed" : "certified",
      terms,
      claimedAmount,
      certifiedAmount,
      previousAmount,
      retentionAmount: t.retention,
      advanceRecovery: t.advanceRecovery,
      netPayable: t.netPayable,
      certifiedOn,
      certificationReference: certifiedOn ? `Certificate ${number} of ${certifiedOn}` : null,
      createdBy: ctx.qs,
      createdAt: at(billDate, 5),
      submittedAt: at(billDate, 6),
      claimedAt: at(day(billDate, 1), 10),
      certifiedAt: certifiedOn ? at(certifiedOn, 12) : null,
    });
    lineRows.push(...lines);
    approved("running_bill", billId, `${L.label("running_bill")} ${number}`, decimal.abs(decimal.sub(claimedAmount, previousAmount)), ctx.qs, billDate, day(billDate, 1), "Checked against the measurement book.");
    bills.push({ id: billId, number, certifiedOn, netPayable: t.netPayable });
    previous = { lines: new Map(lines.map((l) => [l.allocationId, { quantity: l.certifiedQuantity ?? "0", amount: l.certifiedAmount ?? "0" }])), certifiedAmount: certifiedAmount ?? "0", claimedAmount };
  }
  for (let i = 0; i < lineRows.length; i += 500) await tx.insert(s.runningBillLines).values(lineRows.slice(i, i + 500));

  // ---------- Receipts ----------
  const receipts: (typeof s.cashTransactions.$inferInsert)[] = [];
  if (decimal.cmp(terms.advanceAmount, "0") > 0 && project!.startDate) {
    receipts.push({ tenantId, projectId, direction: "in", basis: "received", amount: terms.advanceAmount, txnDate: day(project!.startDate, 20), reference: "Mobilisation advance", note: "Mobilisation advance against bank guarantee", createdBy: ctx.qs });
  }
  for (const b of bills.slice(0, -2)) {
    const due = dueDate(b.certifiedOn!, terms);
    receipts.push({ tenantId, projectId, direction: "in", basis: "received", amount: b.netPayable, txnDate: due < today ? due : day(today, -1), reference: `UTR for bill ${b.number}`, billId: b.id, createdBy: ctx.qs });
  }
  if (receipts.length) await tx.insert(s.cashTransactions).values(receipts);

  // ---------- This month: a correction, measurements waiting for approval, and a draft ----------
  const lastCertified = bills.length >= 2 ? bills[bills.length - 2]! : null;
  if (lastCertified) {
    // A finished allocation whose measured quantity was fully certified: a joint re-measurement takes a little off.
    const done = lineRows.find(
      (l) => l.billId === lastCertified.id && alloc.get(l.allocationId)!.code === ctx.correctionItemCode && !l.reason && decimal.cmp(l.certifiedQuantity!, l.measuredQuantity) === 0 && decimal.cmp(l.measuredQuantity, "1") > 0 && (doneIn.get(`${l.allocationId}|${currentMonth}`) ?? 0) === 0,
    );
    if (done) {
      const cut = decimal.round(decimal.percentOf(done.measuredQuantity, "3", 4), 2);
      const m = addMeasurement(done.allocationId, today, [{ description: "Re-measured jointly: deduction for openings missed earlier", quantity: decimal.neg(cut) }], "approved", "Joint re-measurement with the customer's engineer");
      approved("measurement", m.id, measurementTitle(m.number, done.allocationId, m.quantity), decimal.round(decimal.abs(decimal.mul(m.quantity, alloc.get(done.allocationId)!.rate)), 2), ctx.site, today, today);
    }
  }
  const current = allocs.filter((a) => (doneIn.get(`${a.id}|${currentMonth}`) ?? 0) > 0.001).slice(0, 6);
  const pending: { id: string; number: number; quantity: string; code: string; allocationId: string }[] = [];
  for (const [i, a] of current.entries()) {
    const qty = doneIn.get(`${a.id}|${currentMonth}`)!;
    if (i < 3) {
      const m = addMeasurement(a.id, today, [{ description: "Measured with the site team", quantity: q4(qty) }], "submitted");
      pending.push({ ...m, code: a.code, allocationId: a.id });
    } else if (i > 3) {
      // Checked already: measured, not billed yet.
      const m = addMeasurement(a.id, today, [{ description: "Measured with the site team", quantity: q4(qty) }], "approved");
      approved("measurement", m.id, measurementTitle(m.number, a.id, m.quantity), decimal.round(decimal.mul(m.quantity, a.rate), 2), ctx.site, today, today);
    } else {
      // A draft with dimensions: two bays, less one opening.
      const third = Math.max(0.1, Math.round((qty / 2) * 100) / 100);
      addMeasurement(a.id, today, [{ description: "Bay 1", nos: "1", length: String(third), breadth: "1" }, { description: "Bay 2", nos: "1", length: String(third), breadth: "1" }, { description: "Opening", nos: "-1", length: "0.1", breadth: "1" }], "draft");
    }
  }
  await tx.insert(s.measurements).values(measurementRows);
  for (let i = 0; i < requests.length; i += 500) await tx.insert(s.approvalRequests).values(requests.slice(i, i + 500));
  for (let i = 0; i < steps.length; i += 500) await tx.insert(s.approvalSteps).values(steps.slice(i, i + 500));

  // Pending checks, as the engine leaves them: a pending request, its step and a task per approver.
  const approvers = [ctx.pm, ctx.qs];
  for (const m of pending) {
    const requestId = newId();
    const title = measurementTitle(m.number, m.allocationId, m.quantity);
    const rate = alloc.get(m.allocationId)!.rate;
    await tx.insert(s.approvalRequests).values({ id: requestId, tenantId, projectId, recordType: "measurement", recordId: m.id, title, amount: decimal.round(decimal.mul(m.quantity, rate), 2), status: "pending", submittedBy: ctx.site, submittedAt: at(today, 6) });
    await tx.insert(s.approvalSteps).values({ tenantId, requestId, position: 1, name: "Project manager", approverRole: "project_manager", status: "pending" });
    await tx.insert(s.tasks).values(approvers.map((assigneeId) => ({ tenantId, projectId, title: `Approve: ${title}`, assigneeId, entityType: "approval_request", entityId: requestId, createdBy: ctx.site })));
  }
}
