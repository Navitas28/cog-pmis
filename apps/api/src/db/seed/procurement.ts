/**
 * Order stage and client billing on the building project (ADR 0032), written as the API would leave them, so the
 * screens show every status of both chains:
 * - Buy side: a request approved and ordered, a vendor's proposal, an order sent to the concrete vendor with goods
 *   received, one invoice approved and part paid (money out in the cash records), a second invoice billed ahead of
 *   receipt and waiting for approval, a work order still a draft, and two expenses.
 * - Sell side: a proposal the customer accepted, the customer's order, and invoices raised for certified running
 *   bills: the first paid in full with tax, the second with its tax still to be paid, the third a draft.
 * Staff record everything: no vendor or customer signs in.
 */
import { decimal, lineAmounts } from "@pmis/shared";
import { sql } from "drizzle-orm";
import { newId } from "../../common/tree";
import { addDays, iso, todayUtc, type Tx } from "./helpers";

interface Ctx {
  tenantId: string;
  projectCode: string;
  pm: string;
  qs: string;
  site: string;
}

type Row = Record<string, unknown>;

export async function seedProcurement(tx: Tx, ctx: Ctx) {
  const { tenantId } = ctx;
  const one = async (q: ReturnType<typeof sql>) => (await tx.execute(q)).rows[0] as Row;
  const project = await one(sql`select id from projects where tenant_id = ${tenantId} and code = ${ctx.projectCode}`);
  const projectId = String(project.id);
  const today = iso(todayUtc());
  const d = (n: number) => iso(addDays(todayUtc(), n));
  const at = (day: string, h: number) => `${day}T${String(h).padStart(2, "0")}:00:00Z`;

  const party = async (name: string) => String((await one(sql`select id from parties where tenant_id = ${tenantId} and name = ${name}`)).id);
  const item = async (code: string) => (await one(sql`select id, name, unit, budget_rate::text as budget_rate from boq_items where tenant_id = ${tenantId} and project_id = ${projectId} and code = ${code}`)) as { id: string; name: string; unit: string | null; budget_rate: string | null };
  const readyMix = await party("Shree Ready Mix Concrete");
  const earthmovers = await party("Kaveri Earthmovers");
  const slabs = await item("2.4");
  const steel = await item("3");
  const blocks = await item("4.1");

  /** An approval request and its one step, as the engine leaves them. */
  const approval = async (recordType: string, recordId: string, title: string, amount: string | null, by: string, submitted: string, decided: string | null) => {
    const requestId = newId();
    await tx.execute(sql`
      insert into approval_requests (id, tenant_id, project_id, record_type, record_id, title, amount, status, submitted_by, submitted_at, decided_at)
      values (${requestId}, ${tenantId}, ${projectId}, ${recordType}, ${recordId}, ${title}, ${amount}, ${decided ? "approved" : "pending"}, ${by}, ${at(submitted, 6)}, ${decided ? at(decided, 10) : null})`);
    await tx.execute(sql`
      insert into approval_steps (tenant_id, request_id, position, name, approver_role, status, decided_by, decided_at, comment)
      values (${tenantId}, ${requestId}, 1, 'Project manager', 'project_manager', ${decided ? "approved" : "pending"}, ${decided ? ctx.pm : null}, ${decided ? at(decided, 10) : null}, ${decided ? "Checked" : null})`);
  };
  const id = async (q: ReturnType<typeof sql>) => String((await one(q)).id);

  // ---------- Buy side ----------

  // PR-001: approved, and ordered against below.
  const pr1 = await id(sql`
    insert into purchase_requests (tenant_id, project_id, number, name, status, due_date, note, created_by, submitted_at)
    values (${tenantId}, ${projectId}, 1, 'Concrete and steel for the next slab pour', 'approved', ${d(-20)}, 'Raised by site after the pour plan was fixed', ${ctx.site}, ${at(d(-40), 6)}) returning id`);
  const pr1Slab = await id(sql`insert into purchase_request_lines (tenant_id, request_id, sort, boq_item_id, description, unit, quantity) values (${tenantId}, ${pr1}, 0, ${slabs.id}, 'RMC M25 for slabs and beams', 'm3', 120) returning id`);
  await tx.execute(sql`insert into purchase_request_lines (tenant_id, request_id, sort, boq_item_id, description, unit, quantity) values (${tenantId}, ${pr1}, 1, ${steel.id}, 'Fe500D reinforcement', 't', 20)`);
  await approval("purchase_request", pr1, "PR-001 Concrete and steel for the next slab pour", null, ctx.site, d(-40), d(-38));

  // PR-002: a draft, to submit from the screen.
  const pr2 = await id(sql`
    insert into purchase_requests (tenant_id, project_id, number, name, status, due_date, created_by)
    values (${tenantId}, ${projectId}, 2, 'AAC blocks for level 5', 'draft', ${d(14)}, ${ctx.site}) returning id`);
  await tx.execute(sql`insert into purchase_request_lines (tenant_id, request_id, sort, boq_item_id, description, unit, quantity) values (${tenantId}, ${pr2}, 0, ${blocks.id}, '200 mm AAC blocks', 'm3', 85)`);

  // Vendor proposals: one approved (the order below is placed on it), one waiting for approval.
  const vp1 = await id(sql`
    insert into vendor_proposals (tenant_id, project_id, number, party_id, request_id, title, amount, gst_percent, received_on, valid_until, reference, status, created_by)
    values (${tenantId}, ${projectId}, 1, ${readyMix}, ${pr1}, 'M25 concrete supply, 120 m3', 744000, 18, ${d(-36)}, ${d(-6)}, 'SRMC/Q/2291', 'approved', ${ctx.pm}) returning id`);
  await approval("vendor_proposal", vp1, "VP-001 M25 concrete supply, 120 m3", "877920", ctx.pm, d(-35), d(-34));
  const vp2 = await id(sql`
    insert into vendor_proposals (tenant_id, project_id, number, party_id, title, amount, gst_percent, received_on, valid_until, reference, status, created_by)
    values (${tenantId}, ${projectId}, 2, ${earthmovers}, 'Excavation and disposal, tower B', 1250000, 18, ${d(-4)}, ${d(26)}, 'KE/0412', 'submitted', ${ctx.pm}) returning id`);
  await approval("vendor_proposal", vp2, "VP-002 Excavation and disposal, tower B", "1475000", ctx.pm, d(-3), null);

  // PO-001: sent to the concrete vendor on its downstream contract.
  const contract1 = await id(sql`insert into contracts (tenant_id, project_id, party_id, direction, contract_type, code, name) values (${tenantId}, ${projectId}, ${readyMix}, 'downstream', 'item_rate', 'V1', 'Shree Ready Mix Concrete') returning id`);
  const po1 = await id(sql`
    insert into vendor_orders (tenant_id, project_id, contract_id, number, party_id, status, issue_date, due_date, request_id, proposal_id, billing_entity, contact_name, credit_days, created_by, sent_at)
    values (${tenantId}, ${projectId}, ${contract1}, 1, ${readyMix}, 'sent', ${d(-33)}, ${d(-5)}, ${pr1}, ${vp1}, 'Navkar Infra Builders, Whitefield Residences', 'Mahesh (plant)', 30, ${ctx.pm}, ${at(d(-32), 9)}) returning id`);
  const po1Line = await id(sql`
    insert into vendor_order_lines (tenant_id, order_id, sort, request_line_id, boq_item_id, description, unit, quantity, rate, gst_percent)
    values (${tenantId}, ${po1}, 0, ${pr1Slab}, ${slabs.id}, 'RMC M25 for slabs and beams', 'm3', 120, 6200, 18) returning id`);
  const po1Amounts = lineAmounts("120", "6200", "18");
  await approval("vendor_order", po1, "PO-001 Shree Ready Mix Concrete", po1Amounts.total, ctx.pm, d(-34), d(-33));
  // Goods received in three deliveries: 80 m3 so far, of 120 ordered.
  for (const [n, on] of [[30, -28], [30, -21], [20, -14]] as const) {
    await tx.execute(sql`insert into vendor_order_progress (tenant_id, project_id, line_id, kind, quantity, recorded_on, note, created_by) values (${tenantId}, ${projectId}, ${po1Line}, 'received', ${n}, ${d(on)}, 'Delivery challan checked at gate', ${ctx.site})`);
  }

  // VI-001: invoice for the first 60 m3, matched to receipts, approved and part paid.
  const vi1Amounts = lineAmounts("60", "6200", "18");
  const vi1 = await id(sql`
    insert into vendor_invoices (tenant_id, project_id, order_id, number, kind, vendor_invoice_number, invoice_date, due_date, status, amount, gst, created_by)
    values (${tenantId}, ${projectId}, ${po1}, 1, 'invoice', 'SRMC/1187', ${d(-20)}, ${d(10)}, 'approved', ${vi1Amounts.base}, ${vi1Amounts.gst}, ${ctx.pm}) returning id`);
  await tx.execute(sql`insert into vendor_invoice_lines (tenant_id, invoice_id, order_line_id, quantity, rate, gst_percent) values (${tenantId}, ${vi1}, ${po1Line}, 60, 6200, 18)`);
  await approval("vendor_invoice", vi1, "VI-001 Invoice SRMC/1187", vi1Amounts.total, ctx.pm, d(-19), d(-18));

  // VPAY-001 paid (200,000 of 438,960), VPAY-002 approved and waiting to be paid.
  const pay1 = await id(sql`
    insert into vendor_payments (tenant_id, project_id, invoice_id, number, amount, status, paid_on, reference, note, created_by)
    values (${tenantId}, ${projectId}, ${vi1}, 1, 200000, 'paid', ${d(-12)}, 'UTR 7741902', 'First instalment', ${ctx.pm}) returning id`);
  await approval("vendor_payment", pay1, "VPAY-001", "200000", ctx.pm, d(-15), d(-14));
  await tx.execute(sql`
    insert into cash_transactions (tenant_id, project_id, direction, basis, amount, txn_date, reference, note, vendor_payment_id, created_by)
    values (${tenantId}, ${projectId}, 'out', 'paid', 200000, ${d(-12)}, 'UTR 7741902', 'Vendor payment VPAY-001', ${pay1}, ${ctx.pm})`);
  const pay2 = await id(sql`
    insert into vendor_payments (tenant_id, project_id, invoice_id, number, amount, status, note, created_by)
    values (${tenantId}, ${projectId}, ${vi1}, 2, 150000, 'approved', 'Second instalment', ${ctx.pm}) returning id`);
  await approval("vendor_payment", pay2, "VPAY-002", "150000", ctx.pm, d(-3), d(-2));

  // VI-002: bills 40 m3 more though only 20 m3 more was received: flagged "billed ahead", waiting for approval.
  const vi2Amounts = lineAmounts("40", "6200", "18");
  const vi2 = await id(sql`
    insert into vendor_invoices (tenant_id, project_id, order_id, number, kind, vendor_invoice_number, invoice_date, due_date, status, amount, gst, created_by)
    values (${tenantId}, ${projectId}, ${po1}, 2, 'invoice', 'SRMC/1203', ${d(-2)}, ${d(28)}, 'submitted', ${vi2Amounts.base}, ${vi2Amounts.gst}, ${ctx.pm}) returning id`);
  await tx.execute(sql`insert into vendor_invoice_lines (tenant_id, invoice_id, order_line_id, quantity, rate, gst_percent) values (${tenantId}, ${vi2}, ${po1Line}, 40, 6200, 18)`);
  await approval("vendor_invoice", vi2, "VI-002 Invoice SRMC/1203 (billed beyond what was received)", vi2Amounts.total, ctx.pm, d(-1), null);

  // PO-002: a work order to the earthmovers, still a draft.
  const contract2 = await id(sql`insert into contracts (tenant_id, project_id, party_id, direction, contract_type, code, name) values (${tenantId}, ${projectId}, ${earthmovers}, 'downstream', 'item_rate', 'V2', 'Kaveri Earthmovers') returning id`);
  const po2 = await id(sql`
    insert into vendor_orders (tenant_id, project_id, contract_id, number, party_id, type, status, issue_date, proposal_id, credit_days, created_by)
    values (${tenantId}, ${projectId}, ${contract2}, 2, ${earthmovers}, 'regular', 'draft', ${today}, ${vp2}, 30, ${ctx.pm}) returning id`);
  await tx.execute(sql`
    insert into vendor_order_lines (tenant_id, order_id, sort, cost_code, description, unit, quantity, rate, gst_percent)
    values (${tenantId}, ${po2}, 0, 'EARTH-01', 'Excavation and disposal, tower B', 'm3', 2500, 500, 18)`);

  // Expenses: one paid, one a draft.
  const ex1 = await id(sql`
    insert into expenses (tenant_id, project_id, number, category, description, amount, expense_date, status, paid_on, reference, created_by)
    values (${tenantId}, ${projectId}, 1, 'site', 'Site office water and tea, month end', 8400, ${d(-10)}, 'paid', ${d(-6)}, 'Petty cash voucher 31', ${ctx.site}) returning id`);
  await approval("expense", ex1, "EX-001 Site office water and tea, month end", "8400", ctx.site, d(-9), d(-8));
  await tx.execute(sql`
    insert into cash_transactions (tenant_id, project_id, direction, basis, amount, txn_date, reference, note, expense_id, created_by)
    values (${tenantId}, ${projectId}, 'out', 'paid', 8400, ${d(-6)}, 'Petty cash voucher 31', 'Expense EX-001', ${ex1}, ${ctx.pm})`);
  await tx.execute(sql`
    insert into expenses (tenant_id, project_id, number, category, description, amount, expense_date, status, created_by)
    values (${tenantId}, ${projectId}, 2, 'transport', 'Courier of drawings to the architect', 1850, ${d(-1)}, 'draft', ${ctx.site})`);

  // The seeded history already books every vendor and own cost as invoiced and paid (history.ts). What the records
  // above add is taken off one of those monthly entries, so that each cost is counted once.
  const counted = [
    { basis: "invoiced", history: "VI-%", amount: decimal.add(vi1Amounts.total, "8400") },
    { basis: "paid", history: "VP-%", amount: decimal.add("200000", "8400") },
  ];
  for (const c of counted) {
    await tx.execute(sql`
      update cash_transactions set amount = amount - ${c.amount}
      where id = (select id from cash_transactions where tenant_id = ${tenantId} and project_id = ${projectId} and direction = 'out' and basis = ${c.basis}
        and reference like ${c.history} and vendor_payment_id is null and expense_id is null and amount > ${c.amount} order by txn_date desc limit 1)`);
  }

  // ---------- Sell side ----------

  const cp1 = await id(sql`
    insert into client_proposals (tenant_id, project_id, number, title, status, valid_until, sent_on, decided_on, decision_note, created_by)
    values (${tenantId}, ${projectId}, 1, 'Additional terrace waterproofing', 'accepted', ${d(-60)}, ${d(-85)}, ${d(-80)}, 'Accepted by the customer''s project head', ${ctx.pm}) returning id`);
  const waterproofing = await item("5.3");
  await tx.execute(sql`insert into client_proposal_lines (tenant_id, proposal_id, sort, boq_item_id, quantity, rate, gst_percent) values (${tenantId}, ${cp1}, 0, ${waterproofing.id}, 1200, 650, 18)`);
  const cp1Amounts = lineAmounts("1200", "650", "18");
  await approval("client_proposal", cp1, "CP-001 Additional terrace waterproofing", cp1Amounts.total, ctx.pm, d(-90), d(-88));
  await tx.execute(sql`
    insert into client_proposals (tenant_id, project_id, number, title, status, valid_until, created_by)
    values (${tenantId}, ${projectId}, 2, 'Upgraded paving for the podium', 'draft', ${d(30)}, ${ctx.pm})`);

  const upstream = await id(sql`select id from contracts where tenant_id = ${tenantId} and project_id = ${projectId} and direction = 'upstream' limit 1`);
  const co1 = await id(sql`
    insert into client_orders (tenant_id, project_id, contract_id, number, proposal_id, reference, order_date, amount, note, created_by)
    values (${tenantId}, ${projectId}, ${upstream}, 1, ${cp1}, 'WO/SKY/2026/118', ${d(-78)}, ${cp1Amounts.base}, 'Customer work order for the waterproofing scope', ${ctx.pm}) returning id`);

  // Invoices for certified bills: the first paid in full, the second with tax still to be paid, the third a draft.
  const bills = (await tx.execute(sql`
    select id, number, certified_on, (certified_amount - previous_amount)::text as taxable, net_payable::text as net, terms
    from running_bills where tenant_id = ${tenantId} and project_id = ${projectId} and status = 'certified' order by number`)).rows as Row[];
  const layout = [
    { bill: bills[0], status: "issued", taxPaid: true },
    { bill: bills[1], status: "issued", taxPaid: false },
    { bill: bills[bills.length - 1], status: "draft", taxPaid: false },
  ].filter((x, i, all) => x.bill && all.findIndex((y) => y.bill === x.bill) === i);
  let n = 0;
  for (const l of layout) {
    n += 1;
    const b = l.bill!;
    const taxable = decimal.norm(String(b.taxable));
    const gst = decimal.round(decimal.percentOf(taxable, "18"), 2);
    const invDate = iso(addDays(new Date(`${String(b.certified_on).slice(0, 10)}T00:00:00Z`), 2));
    const creditDays = Number((b.terms as { creditDays?: number }).creditDays ?? 30);
    const inv = await id(sql`
      insert into client_invoices (tenant_id, project_id, number, bill_id, client_order_id, invoice_date, due_date, taxable, gst_percent, gst, status, created_by)
      values (${tenantId}, ${projectId}, ${n}, ${String(b.id)}, ${n === 1 ? co1 : null}, ${invDate}, ${iso(addDays(new Date(`${invDate}T00:00:00Z`), creditDays))}, ${taxable}, 18, ${gst}, ${l.status}, ${ctx.qs}) returning id`);
    if (l.status !== "issued") continue;
    // The bill's net payable was received when the bills were seeded: link that receipt to the invoice.
    await tx.execute(sql`update cash_transactions set client_invoice_id = ${inv} where tenant_id = ${tenantId} and bill_id = ${String(b.id)} and direction = 'in'`);
    if (l.taxPaid) {
      await tx.execute(sql`
        insert into cash_transactions (tenant_id, project_id, direction, basis, amount, txn_date, reference, note, client_invoice_id, created_by)
        values (${tenantId}, ${projectId}, 'in', 'received', ${gst}, ${today}, 'UTR tax of invoice ' || ${String(n)}, ${"Tax on " + "CI-" + String(n).padStart(3, "0")}, ${inv}, ${ctx.pm})`);
    }
  }
}
