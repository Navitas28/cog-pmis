import { type INestApplication } from "@nestjs/common";
import ExcelJS from "exceljs";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BillsService } from "../src/billing/bills.service";
import { measuredQuantities } from "../src/billing/measured";
import { createTestApp, importBoq, loginAs, siteDay } from "./helpers";
import { systemAccess } from "../src/common/request-context";

type Agent = Awaited<ReturnType<typeof loginAs>>;
interface Measurement {
  id: string;
  code: string;
  status: string;
  quantity: string;
}
interface Line {
  id: string;
  allocationId: string;
  itemCode: string;
  locationName: string;
  measuredQuantity: string;
  previousQuantity: string;
  claimedQuantity: string;
  claimedAmount: string;
  certifiedQuantity: string | null;
  uncertifiedQuantity: string | null;
  reason: string | null;
  reasonLabel: string | null;
}
interface Bill {
  id: string;
  number: number;
  status: string;
  certifiedOn: string | null;
  dueDate: string | null;
  terms: { creditDays: number };
  claimedAmount: string;
  certifiedAmount: string | null;
  previousAmount: string;
  thisBillClaimed: string;
  thisBillCertified: string | null;
  retention: string;
  netPayable: string;
  received: string;
  outstanding: string;
  lines: Line[];
}
interface Money {
  received: number;
  receivable: number;
}
interface PositionAlloc {
  id: string;
  measuredQuantity: number;
  claimedQuantity: number;
  certifiedQuantity: number;
  certifiedOverMeasured: boolean;
}

const day = siteDay;
const TERMS = { certificationDays: 14, creditDays: 30, retentionPercent: "5", retentionRelease: [{ percent: "50", event: "completion" }, { percent: "50", event: "defect_liability_end" }], defectLiabilityMonths: 12, advanceAmount: "0", advanceRecoveryPercent: "0" };

/**
 * Measurement book and running bills (backlog C3, ADR 0013) on a fresh project. The site engineer measures, the
 * project manager checks measurements and prepares bills, the quantity surveyor (the other project manager) approves
 * bills before they go to the customer.
 *
 * BOQ: 1 Concrete > 1.1 Slabs 100 m3 @ 1,000 (60 at block A, 40 at block B) and 1.2 Columns 50 m3 @ 2,000 (at A).
 */
describe("measurement book and running bills", () => {
  let app: INestApplication;
  let pm: Agent;
  let qs: Agent;
  let site: Agent;
  let other: Agent;
  let db: Client;
  let projectId: string;
  let slabsA: string;
  let slabsB: string;
  let slabsC: string;
  let columnsA: string;
  let slabs: string;
  let blockA: string;
  let siteNode: string;
  let bill1: Bill;
  const url = (p: string) => `/api/v1/projects/${projectId}${p}`;
  const decide = (agent: Agent, requestId: string, action: string, comment?: string) => agent.post(`/api/v1/approvals/${requestId}/decision`).send({ action, comment });
  const bill = async (id: string) => (await pm.get(url(`/bills/${id}`)).expect(200)).body as Bill;
  const money = async () => ((await pm.get("/api/v1/portfolio").expect(200)).body as { money: Money }).money;
  /** Site measures, project manager approves. */
  const measure = async (allocationId: string, quantity: string, measuredOn: string, note?: string) => {
    const m = (await site.post(url("/measurements")).send({ allocationId, measuredOn, rows: [{ quantity }], note }).expect(201)).body as Measurement;
    const req = (await site.post(url(`/measurements/${m.id}/submit`)).send({}).expect(201)).body as { id: string };
    await decide(pm, req.id, "approve").expect(200);
    return m;
  };
  const allocate = async (boqItemId: string, locationNodeId: string, quantity: number) => (await pm.post(url("/allocations")).send({ boqItemId, locationNodeId, quantity }).expect(201)).body.id as string;

  beforeAll(async () => {
    app = await createTestApp();
    pm = await loginAs(app, "pm@navkar.demo");
    qs = await loginAs(app, "qs@navkar.demo");
    site = await loginAs(app, "site@navkar.demo");
    other = await loginAs(app, "owner@otherco.demo");
    db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    projectId = (await pm.post("/api/v1/projects").send({ code: "T-BILL", name: "Billing Tower", vertical: "building", newCustomerName: "Billing Developers" }).expect(201)).body.id;
    await db.query(
      `insert into project_members (project_id, membership_id, tenant_id) select $1, m.id, m.tenant_id from memberships m join identities i on i.id = m.identity_id where i.email in ('qs@navkar.demo', 'site@navkar.demo')
       on conflict do nothing`,
      [projectId],
    );
    siteNode = (await pm.post(url("/locations")).send({ nodeType: "site", name: "Main site" }).expect(201)).body.id;
    blockA = (await pm.post(url("/locations")).send({ nodeType: "building", name: "Block A", parentId: siteNode }).expect(201)).body.id;
    const blockB = (await pm.post(url("/locations")).send({ nodeType: "building", name: "Block B", parentId: siteNode }).expect(201)).body.id;
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("BOQ");
    ws.addRow(["Item No", "Description", "Unit", "Quantity", "Rate"]);
    for (const r of [["1", "Concrete"], ["1.1", "Slabs", "m3", 100, 1000], ["1.2", "Columns", "m3", 50, 2000]]) ws.addRow(r);
    const file = Buffer.from(await wb.xlsx.writeBuffer());
    await importBoq(app, pm, projectId, file);
    const items = (await pm.get(url("/boq")).expect(200)).body as { id: string; code: string }[];
    slabs = items.find((i) => i.code === "1.1")!.id;
    const columns = items.find((i) => i.code === "1.2")!.id;
    slabsA = await allocate(slabs, blockA, 60);
    slabsB = await allocate(slabs, blockB, 40);
    columnsA = await allocate(columns, blockA, 50);
    const req = (await pm.post(url("/boq/submit")).send({}).expect(201)).body as { id: string };
    await decide(qs, req.id, "approve").expect(200);
  });

  afterAll(async () => {
    await db.end();
    await app.close();
  });

  it("refuses to measure where no progress is reported, or more than is reported", async () => {
    const send = (allocationId: string, quantity: string) => site.post(url("/measurements")).send({ allocationId, measuredOn: day(-30), rows: [{ quantity }] });
    expect((await send(slabsA, "1").expect(409)).body.message).toMatch(/No progress is reported/);
    const report = (allocationId: string, quantity: number) => site.post(url("/progress-entries")).send({ mode: "allocations", workDate: day(-31), entries: [{ allocationId, quantity }] }).expect(201);
    await report(slabsA, 60);
    await report(slabsB, 40);
    await report(columnsA, 50);
    expect((await send(slabsB, "41").expect(409)).body.message).toMatch(/Only 40 m3 is reported here, so 41 m3 cannot be measured/);
  });

  it("records measurements with dimensions and counts them only once a checker approves (maker-checker)", async () => {
    // Two panels of 5 x 3: 30 m3.
    const m = (await site.post(url("/measurements")).send({ allocationId: slabsA, measuredOn: day(-30), rows: [{ description: "Panels", nos: "2", length: "5", breadth: "3" }] }).expect(201)).body as Measurement;
    expect(m).toMatchObject({ code: "M-001", status: "draft", quantity: "30" });
    await site.post(url("/measurements")).send({ allocationId: slabsA, measuredOn: day(1), rows: [{ quantity: "1" }] }).expect(400);
    await site.post(url("/measurements")).send({ allocationId: slabsA, measuredOn: day(-1), rows: [{ quantity: "-1" }] }).expect(400);
    await other.get(url(`/measurements/${m.id}`)).expect(404);

    const req = (await site.post(url(`/measurements/${m.id}/submit`)).send({}).expect(201)).body as { id: string; title: string };
    expect(req.title).toMatch(/M-001: 1.1 at Block A, 30 m3/);
    // Submitted entries are locked; the person who measured cannot check their own work.
    await site.put(url(`/measurements/${m.id}`)).send({ allocationId: slabsA, measuredOn: day(-30), rows: [{ quantity: "31" }] }).expect(409);
    await decide(site, req.id, "approve").expect(403);
    const before = (await pm.get(url("/item-position")).expect(200)).body as { allocations: PositionAlloc[] };
    expect(before.allocations.find((a) => a.id === slabsA)!.measuredQuantity).toBe(0);
    await decide(pm, req.id, "approve").expect(200);
    expect(((await pm.get(url(`/measurements/${m.id}`)).expect(200)).body as Measurement).status).toBe("approved");

    await measure(slabsA, "20", day(-30));
    await measure(slabsB, "40", day(-30));
    await measure(columnsA, "10", day(-30));
    // A rejected entry is kept and never counts.
    const bad = (await site.post(url("/measurements")).send({ allocationId: columnsA, measuredOn: day(-30), rows: [{ quantity: "5" }] }).expect(201)).body as Measurement;
    const badReq = (await site.post(url(`/measurements/${bad.id}/submit`)).send({}).expect(201)).body as { id: string };
    await decide(pm, badReq.id, "reject", "Measured twice").expect(200);
    expect(((await pm.get(url(`/measurements/${bad.id}`)).expect(200)).body as Measurement).status).toBe("rejected");

    const pos = (await pm.get(url("/item-position")).expect(200)).body as { allocations: PositionAlloc[] };
    expect(pos.allocations.find((a) => a.id === slabsA)!.measuredQuantity).toBe(50);
    expect(pos.allocations.find((a) => a.id === columnsA)!.measuredQuantity).toBe(10);
  });

  it("never lets the person who measured approve it, also when a colleague submits it", async () => {
    const m = (await pm.post(url("/measurements")).send({ allocationId: columnsA, measuredOn: day(-30), rows: [{ quantity: "3" }] }).expect(201)).body as Measurement;
    const submit = async () => (await qs.post(url(`/measurements/${m.id}/submit`)).send({}).expect(201)).body as { id: string; waitingOn: { id: string }[] };
    const req = await submit();
    const pmId = (await db.query<{ id: string }>("select id from identities where email = 'pm@navkar.demo'")).rows[0]!.id;
    // Not offered on screen, not asked, and refused by the API for every decision.
    expect((await pm.get(`/api/v1/approvals/${req.id}`).expect(200)).body).toMatchObject({ canDecide: false, cannotDecideReason: "You recorded this measurement or changed its quantity, so someone else must check it." });
    expect(req.waitingOn.length).toBeGreaterThan(0);
    expect(req.waitingOn.map((p) => p.id)).not.toContain(pmId);
    expect((await db.query("select 1 from tasks where entity_id = $1 and assignee_id = $2", [req.id, pmId])).rowCount).toBe(0);
    for (const action of ["approve", "reject", "request_changes"]) expect((await decide(pm, req.id, action, "Checked").expect(403)).body.message).toMatch(/You recorded this measurement/);
    await decide(qs, req.id, "approve").expect(403);
    // Both project managers are out, so an admin was asked. Rejected, so it changes no figure of the tests below.
    const admin = await loginAs(app, "admin@navkar.demo");
    await decide(admin, req.id, "reject", "Only a test").expect(200);
  });

  it("never lets someone who changed the quantity approve it", async () => {
    const body = (quantity: string) => ({ allocationId: columnsA, measuredOn: day(-30), rows: [{ quantity }] });
    const m = (await site.post(url("/measurements")).send(body("1")).expect(201)).body as Measurement;
    await pm.put(url(`/measurements/${m.id}`)).send(body("2")).expect(200);
    const req = (await site.post(url(`/measurements/${m.id}/submit`)).send({}).expect(201)).body as { id: string };
    expect((await decide(pm, req.id, "approve").expect(403)).body.message).toMatch(/changed its quantity/);
    // Rejected, so it changes no figure of the tests below.
    await decide(qs, req.id, "reject", "Only a test").expect(200);
  });

  it("keeps payment terms on the contract, set by a project manager", async () => {
    await site.put(url("/payment-terms")).send(TERMS).expect(403);
    const bad = await pm.put(url("/payment-terms")).send({ ...TERMS, retentionRelease: [{ percent: "50", event: "completion" }] }).expect(400);
    expect(JSON.stringify(bad.body)).toMatch(/add up to 100/);
    const res = (await pm.put(url("/payment-terms")).send(TERMS).expect(200)).body as { terms: typeof TERMS };
    expect(res.terms).toEqual(TERMS);
  });

  it("bill 1: claims what is approved and measured, goes through approval, and is certified less on one line with a reason", async () => {
    bill1 = (await pm.post(url("/bills")).send({ billDate: day(-20), measuredUpTo: day(-25) }).expect(201)).body as Bill;
    expect(bill1).toMatchObject({ number: 1, status: "draft", claimedAmount: "110000", previousAmount: "0", thisBillClaimed: "110000", terms: { creditDays: 30 } });
    expect(bill1.lines.map((l) => [l.itemCode, l.locationName, l.measuredQuantity, l.previousQuantity, l.claimedQuantity])).toEqual([
      ["1.1", "Block A", "50", "0", "50"],
      ["1.1", "Block B", "40", "0", "40"],
      ["1.2", "Block A", "10", "0", "10"],
    ]);
    const lineB = bill1.lines.find((l) => l.allocationId === slabsB)!;
    const beyond = await pm.patch(url(`/bills/${bill1.id}/claims`)).send({ lines: [{ lineId: lineB.id, claimedQuantity: "41" }] }).expect(409);
    expect(beyond.body.message).toMatch(/40 measured/);
    await site.post(url("/bills")).send({ billDate: day(-20) }).expect(403);

    // The person who prepared the bill never approves it, also when a colleague submits it; an admin is asked instead.
    const byColleague = (await qs.post(url(`/bills/${bill1.id}/submit`)).send({}).expect(201)).body as { id: string; waitingOn: { id: string }[] };
    expect((await pm.get(`/api/v1/approvals/${byColleague.id}`).expect(200)).body).toMatchObject({ canDecide: false, cannotDecideReason: "You prepared this bill or changed its claim, so someone else must approve it." });
    const pmId = (await db.query<{ id: string }>("select id from identities where email = 'pm@navkar.demo'")).rows[0]!.id;
    expect(byColleague.waitingOn.length).toBeGreaterThan(0);
    expect(byColleague.waitingOn.map((p) => p.id)).not.toContain(pmId);
    expect((await decide(pm, byColleague.id, "approve").expect(403)).body.message).toMatch(/You prepared this bill/);
    await decide(await loginAs(app, "admin@navkar.demo"), byColleague.id, "request_changes", "Submit it yourself").expect(200);
    expect((await bill(bill1.id)).status).toBe("draft");

    const req = (await pm.post(url(`/bills/${bill1.id}/submit`)).send({}).expect(201)).body as { id: string; amount: string };
    expect(Number(req.amount)).toBe(110000);
    await pm.patch(url(`/bills/${bill1.id}/claims`)).send({ lines: [{ lineId: lineB.id, claimedQuantity: "30" }] }).expect(409);
    await decide(pm, req.id, "approve").expect(403);
    await decide(qs, req.id, "approve").expect(200);
    expect((await bill(bill1.id)).status).toBe("claimed");
    // The next bill waits until this one is certified.
    await pm.post(url("/bills")).send({ billDate: day(-5) }).expect(409);

    const certify = (lines: object[]) => pm.post(url(`/bills/${bill1.id}/certify`)).send({ certifiedOn: day(-15), reference: "Cert 1", lines });
    expect((await certify([{ lineId: lineB.id, certifiedQuantity: "30" }]).expect(400)).body.message).toMatch(/choose why/i);
    expect((await certify([{ lineId: lineB.id, certifiedQuantity: "30", reason: "other" }]).expect(400)).body.message).toMatch(/needs a comment/);
    await certify([{ lineId: lineB.id, certifiedQuantity: "41", reason: "other", comment: "x" }]).expect(409);
    await certify([{ lineId: lineB.id, certifiedQuantity: "30", reason: "not_jointly_measured" }]).expect(201);

    bill1 = await bill(bill1.id);
    expect(bill1).toMatchObject({ status: "certified", certifiedAmount: "100000", thisBillCertified: "100000", retention: "5000", netPayable: "95000", outstanding: "95000", dueDate: day(15) });
    expect(bill1.lines.find((l) => l.allocationId === slabsB)).toMatchObject({ certifiedQuantity: "30", uncertifiedQuantity: "10", reason: "not_jointly_measured", reasonLabel: "Not jointly measured" });
    expect(bill1.lines.find((l) => l.allocationId === slabsA)).toMatchObject({ certifiedQuantity: "50", reason: null });
  });

  it("a receipt against bill 1 settles it in part; receivable and the money position update", async () => {
    const before = await money();
    await pm.post(url("/receipts")).send({ billId: bill1.id, amount: "95000.01", receivedOn: day(-3) }).expect(409);
    await pm.post(url("/receipts")).send({ amount: "10", receivedOn: day(-3) }).expect(400);
    await pm.post(url("/receipts")).send({ billId: bill1.id, amount: "10", receivedOn: day(-16) }).expect(400);
    const r = (await pm.post(url("/receipts")).send({ billId: bill1.id, amount: "50000", receivedOn: day(-3), reference: "UTR 123" }).expect(201)).body as { billId: string; amount: string };
    expect(r).toMatchObject({ billId: bill1.id, amount: "50000" });
    expect(await bill(bill1.id)).toMatchObject({ received: "50000", outstanding: "45000" });
    const after = await money();
    expect(after.received - before.received).toBeCloseTo(50000, 2);
    expect(before.receivable - after.receivable).toBeCloseTo(50000, 2);
  });

  it("bill 2 claims the uncertified quantity again; quantity on a pending variation is never billed", async () => {
    // Terms change for later bills; bill 1 keeps the terms it was created with.
    await pm.put(url("/payment-terms")).send({ ...TERMS, creditDays: 60 }).expect(200);
    expect(await bill(bill1.id)).toMatchObject({ terms: { creditDays: 30 }, dueDate: day(15) });

    // +20 m3 of slabs waits on a submitted variation; 20 m3 is placed and measured at block C ahead of it.
    const v = (await pm.post(url("/variations")).send({ title: "More slab", reason: "customer_instruction", lines: [{ kind: "quantity", boqItemId: slabs, quantityChange: "20" }] }).expect(201)).body as { id: string };
    await pm.post(url(`/variations/${v.id}/submit`)).send({}).expect(201);
    slabsC = await allocate(slabs, (await pm.post(url("/locations")).send({ nodeType: "building", name: "Block C", parentId: siteNode }).expect(201)).body.id, 20);
    await site.post(url("/progress-entries")).send({ mode: "allocations", workDate: day(-11), entries: [{ allocationId: slabsC, quantity: 20 }] }).expect(201);
    await measure(slabsC, "20", day(-10));

    let bill2 = (await pm.post(url("/bills")).send({ billDate: day(-5) }).expect(201)).body as Bill;
    const line = (alloc: string) => bill2.lines.find((l) => l.allocationId === alloc)!;
    expect([slabsA, slabsB, slabsC, columnsA].map((a) => [line(a).previousQuantity, line(a).claimedQuantity])).toEqual([
      ["50", "50"],
      // 10 m3 not certified on bill 1 is claimed again.
      ["30", "40"],
      // Slabs are approved at 100 m3: 90 is claimed elsewhere, so only 10 of the 20 measured here.
      ["0", "10"],
      ["10", "10"],
    ]);
    expect(bill2).toMatchObject({ number: 2, previousAmount: "100000", claimedAmount: "120000", thisBillClaimed: "20000", terms: { creditDays: 60 } });
    const capped = await pm.patch(url(`/bills/${bill2.id}/claims`)).send({ lines: [{ lineId: line(slabsC).id, claimedQuantity: "20" }] }).expect(409);
    expect(capped.body.message).toMatch(/approved quantity of 100; 20 more waits on a variation/);

    const claim = (agent: Agent, claimedQuantity: string) => agent.patch(url(`/bills/${bill2.id}/claims`)).send({ lines: [{ lineId: line(slabsB).id, claimedQuantity }] }).expect(200);
    const submitBill = async () => (await pm.post(url(`/bills/${bill2.id}/submit`)).send({}).expect(201)).body as { id: string };
    const admin = await loginAs(app, "admin@navkar.demo");
    // Saving the figure that is already there changes nothing, so the colleague may still approve.
    await claim(qs, "40");
    const unchanged = await submitBill();
    expect((await qs.get(`/api/v1/approvals/${unchanged.id}`).expect(200)).body).toMatchObject({ canDecide: true });
    await decide(admin, unchanged.id, "request_changes", "Only a test").expect(200);

    // A real change bars the colleague, even after the preparer puts the figure back.
    await claim(qs, "39");
    await claim(pm, "40");
    const req = await submitBill();
    expect((await decide(qs, req.id, "approve").expect(403)).body.message).toMatch(/changed its claim/);
    await decide(admin, req.id, "approve").expect(200);
    await pm.post(url(`/receipts`)).send({ billId: bill2.id, amount: "1", receivedOn: day(-3) }).expect(409);
    await pm.post(url(`/bills/${bill2.id}/certify`)).send({ certifiedOn: day(-2) }).expect(201);
    bill2 = await bill(bill2.id);
    expect(bill2).toMatchObject({ status: "certified", certifiedAmount: "120000", thisBillCertified: "20000", retention: "1000", netPayable: "19000", dueDate: day(58) });
    expect(line(slabsB)).toMatchObject({ certifiedQuantity: "40", uncertifiedQuantity: "0" });
  });

  it("item position: reported, measured, claimed and certified match the records, and certified beyond measured is flagged", async () => {
    // A joint re-measurement takes 10 m3 off block A after it was certified at 50.
    await site.post(url("/measurements")).send({ allocationId: slabsA, measuredOn: day(0), rows: [{ quantity: "-10" }] }).expect(400);
    await measure(slabsA, "-10", day(0), "Re-measured jointly");
    const pos = (await pm.get(url("/item-position")).expect(200)).body as { items: { code: string; measuredQuantity: number; certifiedQuantity: number; certifiedValue: number; certifiedOverMeasured: boolean }[]; allocations: PositionAlloc[] };
    const alloc = (id: string) => pos.allocations.find((a) => a.id === id)!;
    expect(alloc(slabsA)).toMatchObject({ measuredQuantity: 40, claimedQuantity: 50, certifiedQuantity: 50, certifiedOverMeasured: true });
    expect(alloc(slabsB)).toMatchObject({ measuredQuantity: 40, claimedQuantity: 40, certifiedQuantity: 40, certifiedOverMeasured: false });
    expect(alloc(slabsC)).toMatchObject({ measuredQuantity: 20, claimedQuantity: 10, certifiedQuantity: 10 });
    expect(pos.items.find((i) => i.code === "1.1")).toMatchObject({ measuredQuantity: 100, certifiedQuantity: 100, certifiedValue: 100000, certifiedOverMeasured: true });
    expect(pos.items.find((i) => i.code === "1.2")).toMatchObject({ certifiedOverMeasured: false });
    // As at an earlier date: measured before the correction, certified only by bill 1.
    const earlier = (await pm.get(url(`/item-position?asOf=${day(-12)}`)).expect(200)).body as { allocations: PositionAlloc[] };
    expect(earlier.allocations.find((a) => a.id === slabsA)).toMatchObject({ measuredQuantity: 50, certifiedQuantity: 50, certifiedOverMeasured: false });
    expect(earlier.allocations.find((a) => a.id === slabsB)).toMatchObject({ certifiedQuantity: 30 });
  });

  it("gives the cash forecast every bill with its copied terms, due date, retention, receipts and release dates", async () => {
    const tenantId = (await db.query(`select tenant_id from projects where id = $1`, [projectId])).rows[0].tenant_id as string;
    const ledger = await app.get(BillsService).ledger({ tenantId, identityId: null, membershipId: null, role: "admin", source: "ui", access: systemAccess("admin") }, projectId);
    expect(ledger.currentTerms).toMatchObject({ creditDays: 60 });
    expect(ledger.bills.map((b) => [b.number, b.terms.creditDays, b.dueDate, b.netPayable, b.received])).toEqual([
      [1, 30, day(15), "95000", "50000"],
      [2, 60, day(58), "19000", "0"],
    ]);
    expect(ledger.bills[0]!.receipts.map((r) => r.amount)).toEqual(["50000"]);
    expect(ledger.bills[0]!.retentionReleases.map((r) => [r.event, r.amount])).toEqual([
      ["completion", "2500"],
      ["defect_liability_end", "2500"],
    ]);
    await other.get(url("/bills/ledger")).expect(404);
    // Measured quantity per allocation as at a date, for period snapshots (C7): before the correction, and after it.
    const db2 = app.get(BillsService)["db"] as Parameters<typeof measuredQuantities>[0];
    expect((await measuredQuantities(db2, tenantId, projectId, day(-12))).get(slabsA)).toBe("50");
    expect((await measuredQuantities(db2, tenantId, projectId, day(0))).get(slabsA)).toBe("40");
  });

  it("a certification reason used on a bill cannot be removed from the list, only retired", async () => {
    const admin = await loginAs(app, "admin@navkar.demo");
    const current = (await admin.get("/api/v1/settings").expect(200)).body as { overrides: object; effective: { certificationReasons: { key: string; label: string; active: boolean; needsComment: boolean }[] } };
    expect(current.effective.certificationReasons.map((r) => r.label)).toEqual(["Not jointly measured", "Quality issue or rework", "Exceeds approved quantity", "Rate under dispute", "Documents pending", "Other"]);
    const without = current.effective.certificationReasons.filter((r) => r.key !== "not_jointly_measured");
    expect((await admin.put("/api/v1/settings").send({ certificationReasons: without }).expect(400)).body.message).toMatch(/certification reason not_jointly_measured/);
    const retired = current.effective.certificationReasons.map((r) => (r.key === "not_jointly_measured" ? { ...r, active: false } : r));
    await admin.put("/api/v1/settings").send({ certificationReasons: [...retired, { label: "Awaiting drawings", active: true, needsComment: false }] }).expect(200);
    const after = (await admin.get("/api/v1/settings").expect(200)).body as { effective: { certificationReasons: { key: string }[] } };
    expect(after.effective.certificationReasons.map((r) => r.key)).toContain("awaiting_drawings");
    await admin.put("/api/v1/settings").send(current.overrides).expect(200);
  });

  it("counts a receipt on the running bill toward its client invoice, so the same money is not taken twice", async () => {
    interface Invoice {
      id: string;
      billNumber: number;
      payable: string;
      received: string;
      outstanding: string;
    }
    const bills = (await pm.get(url("/bills")).expect(200)).body as Bill[];
    const idOf = (n: number) => bills.find((b) => b.number === n)!.id;
    const invoices = async () => (await pm.get(url("/client-invoices")).expect(200)).body as Invoice[];
    const invoiceOf = async (n: number) => (await invoices()).find((i) => i.billNumber === n)!;
    const raise = async (n: number) => {
      const made = (await pm.post(url("/client-invoices")).send({ billId: idOf(n), invoiceDate: day(-1), gstPercent: "18" }).expect(201)).body as Invoice;
      await pm.post(url(`/client-invoices/${made.id}/issue`)).send({}).expect(201);
    };
    const receive = (n: number, amount: string) => pm.post(url("/receipts")).send({ billId: idOf(n), amount, receivedOn: day(-1) }).expect(201);
    const pay = (invoiceId: string, amount: string) => pm.post(url("/client-payments")).send({ invoiceId, amount, receivedOn: day(-1) });

    // Received on the bill before its invoice exists: 19,000 net payable, then 18% tax on 20,000 is still due.
    await receive(2, "19000");
    await raise(2);
    expect(await invoiceOf(2)).toMatchObject({ payable: "22600", received: "19000", outstanding: "3600" });

    // Received on the bill after its invoice was issued (50,000 came in before it).
    await raise(1);
    await receive(1, "45000");
    const first = await invoiceOf(1);
    expect(first).toMatchObject({ payable: "113000", received: "95000", outstanding: "18000" });
    await pay(first.id, "95000").expect(409);
    await pay(first.id, "18000").expect(201);
    expect(await invoiceOf(1)).toMatchObject({ received: "113000", outstanding: "0" });
    // The tax is not counted against the bill.
    expect(await bill(idOf(1))).toMatchObject({ received: "95000", outstanding: "0" });
  });

  it("reverses a wrong payment with a reason, keeping both entries, and corrects every total", async () => {
    interface Entry {
      id: string;
      amount: string;
      receivedOn: string;
      billId: string | null;
      reversalOf: string | null;
      reversed: boolean;
    }
    const bills = (await pm.get(url("/bills")).expect(200)).body as Bill[];
    const first = bills.find((b) => b.number === 1)!.id;
    const invoice = async () => ((await pm.get(url("/client-invoices")).expect(200)).body as { id: string; billId: string; received: string; outstanding: string }[]).find((i) => i.billId === first)!;
    const entries = async () => (await pm.get(url("/receipts")).expect(200)).body as Entry[];
    const reverse = (agent: Agent, id: string, reason = "Typed one zero too many") => agent.post(url(`/receipts/${id}/reverse`)).send({ reason });
    const before = await money();

    // The last payment on invoice 1 was the tax alone.
    const tax = (await entries()).find((e) => e.amount === "18000" && e.billId === null)!;
    await reverse(site, tax.id).expect(403);
    await reverse(pm, tax.id, "  ").expect(400);
    await reverse(pm, tax.id).expect(201);
    expect(await invoice()).toMatchObject({ received: "95000", outstanding: "18000" });
    expect((await money()).received).toBeCloseTo(before.received - 18000, 2);
    const after = await entries();
    expect(after.find((e) => e.id === tax.id)).toMatchObject({ reversed: true, reversalOf: null });
    expect(after.find((e) => e.reversalOf === tax.id)).toMatchObject({ amount: "-18000", receivedOn: tax.receivedOn });
    // Once only, and a reversal is not itself reversed.
    await reverse(pm, tax.id).expect(409);
    await reverse(pm, after.find((e) => e.reversalOf === tax.id)!.id).expect(409);

    // A receipt on the bill: the bill is owed again, and the same amount can be recorded correctly.
    const wrong = after.find((e) => e.amount === "45000" && e.billId === first)!;
    await reverse(pm, wrong.id).expect(201);
    expect(await bill(first)).toMatchObject({ received: "50000", outstanding: "45000" });
    expect(await invoice()).toMatchObject({ received: "50000", outstanding: "63000" });

    // One payment split between the bill and the tax is reversed as a whole.
    await pm.post(url("/client-payments")).send({ invoiceId: (await invoice()).id, amount: "63000", receivedOn: day(-1) }).expect(201);
    const split = (await entries()).filter((e) => !e.reversed && !e.reversalOf && (e.amount === "45000" || e.amount === "18000"));
    expect(split).toHaveLength(2);
    await reverse(pm, split.find((e) => e.billId === null)!.id).expect(201);
    expect(await invoice()).toMatchObject({ received: "50000", outstanding: "63000" });
    expect(await bill(first)).toMatchObject({ received: "50000", outstanding: "45000" });
  });

  it("deducts a negative bill from the following ones, and raises no invoice for it", async () => {
    /** Measures a change on the columns (2,000 each, 5% retention), then makes, approves and certifies the next bill. */
    const next = async (quantity: string) => {
      await measure(columnsA, quantity, day(0), "Re-measured jointly");
      const made = (await pm.post(url("/bills")).send({ billDate: day(0) }).expect(201)).body as Bill;
      const req = (await pm.post(url(`/bills/${made.id}/submit`)).send({}).expect(201)).body as { id: string };
      await decide(qs, req.id, "approve").expect(200);
      await pm.post(url(`/bills/${made.id}/certify`)).send({ certifiedOn: day(0) }).expect(201);
      return bill(made.id);
    };
    const before = await money();

    const credit = await next("-5");
    expect(credit).toMatchObject({ thisBillCertified: "-10000", netPayable: "-9500", received: "0", outstanding: "-9500" });
    const refused = await pm.post(url("/client-invoices")).send({ billId: credit.id, invoiceDate: day(0), gstPercent: "18" }).expect(409);
    expect(refused.body.message).toMatch(/credit note/);

    // Smaller than what is owed: it is taken up whole, and the rest waits.
    const small = await next("2");
    expect(small).toMatchObject({ netPayable: "3800", received: "3800", outstanding: "0" });
    expect(await bill(credit.id)).toMatchObject({ received: "-3800", outstanding: "-5700" });

    const large = await next("13");
    expect(large).toMatchObject({ netPayable: "24700", received: "5700", outstanding: "19000" });
    expect(await bill(credit.id)).toMatchObject({ received: "-9500", outstanding: "0" });

    // No money moved; what is receivable is the three bills taken together.
    const after = await money();
    expect(after.received).toBeCloseTo(before.received, 2);
    expect(after.receivable - before.receivable).toBeCloseTo(-9500 + 3800 + 24700, 2);
    const entries = (await pm.get(url("/receipts")).expect(200)).body as { id: string; setOffBillId: string | null }[];
    const setOffs = entries.filter((e) => e.setOffBillId);
    expect(setOffs).toHaveLength(4);
    await pm.post(url(`/receipts/${setOffs[0]!.id}/reverse`)).send({ reason: "Try it" }).expect(409);
  });

  it("undoes the certification of the latest bill, once its invoice and payments are cleared", async () => {
    const all = async () => (await pm.get(url("/bills")).expect(200)).body as Bill[];
    const bills = await all();
    const of = (n: number) => bills.find((b) => b.number === n)!.id;
    const [credit, earlier, latest] = [of(3), of(4), of(5)];
    const undo = (agent: Agent, id: string, reason = "Certificate typed wrongly") => agent.post(url(`/bills/${id}/reopen`)).send({ reason });
    const before = await money();

    await undo(site, latest).expect(403);
    await undo(pm, latest, " ").expect(400);
    expect((await undo(pm, earlier).expect(409)).body.message).toMatch(/latest/);

    const receipt = (await pm.post(url("/receipts")).send({ billId: latest, amount: "1000", receivedOn: day(0) }).expect(201)).body as { id: string };
    expect((await undo(pm, latest).expect(409)).body.message).toMatch(/[Rr]everse/);
    await pm.post(url(`/receipts/${receipt.id}/reverse`)).send({ reason: "Not received" }).expect(201);
    const invoice = (await pm.post(url("/client-invoices")).send({ billId: latest, invoiceDate: day(0), gstPercent: "18" }).expect(201)).body as { id: string };
    expect((await undo(pm, latest).expect(409)).body.message).toMatch(/invoice/);
    await pm.delete(url(`/client-invoices/${invoice.id}`)).expect(204);

    await undo(pm, latest).expect(201);
    const open = await bill(latest);
    expect(open).toMatchObject({ status: "claimed", certifiedOn: null, certifiedAmount: null, received: "0", outstanding: "0" });
    expect(open.lines.every((l) => l.certifiedQuantity === null && l.reason === null)).toBe(true);
    // What it took off the negative bill is owed to the customer again.
    expect(await bill(credit)).toMatchObject({ outstanding: "-5700" });
    expect((await money()).received).toBeCloseTo(before.received, 2);
    await undo(pm, latest).expect(409);

    await pm.post(url(`/bills/${latest}/certify`)).send({ certifiedOn: day(0) }).expect(201);
    expect(await bill(latest)).toMatchObject({ status: "certified", received: "5700", outstanding: "19000" });
    expect(await bill(credit)).toMatchObject({ outstanding: "0" });
  });

  it("records retention received, against the completion tranches first, and stops expecting it", async () => {
    interface ForecastLine {
      billId: string | null;
      releaseEvent: string | null;
      amount: string;
    }
    const bills = (await pm.get(url("/bills")).expect(200)).body as Bill[];
    const held = bills.filter((b) => b.status === "certified").reduce((s, b) => s + Number(b.retention), 0);
    const half = held / 2;
    const expected = async (event: string) => ((await pm.get(url("/cash-flow/forecast")).expect(200)).body as { lines: ForecastLine[] }).lines.filter((l) => l.billId && l.releaseEvent === event).reduce((s, l) => s + Number(l.amount), 0);
    const position = async () => (await money()) as Money & { retentionHeld: number };
    const before = await position();
    expect(await expected("completion")).toBeCloseTo(half, 2);
    const release = (agent: Agent, amount: number, receivedOn = day(0)) => agent.post(url("/retention-releases")).send({ amount: amount.toFixed(2), receivedOn, reference: "RET 1" });

    await release(site, half).expect(403);
    expect((await release(pm, held + 1).expect(409)).body.message).toMatch(/held/);
    await release(pm, half, day(-100)).expect(409);
    const entries = (await release(pm, half).expect(201)).body as { id: string; retentionBillId: string | null; amount: string; billId: string | null }[];
    const mine = entries.filter((e) => e.retentionBillId);
    expect(mine.every((e) => e.billId === null)).toBe(true);
    expect(mine.reduce((s, e) => s + Number(e.amount), 0)).toBeCloseTo(half, 2);

    const after = await position();
    expect(before.retentionHeld - after.retentionHeld).toBeCloseTo(half, 2);
    expect(after.received - before.received).toBeCloseTo(half, 2);
    // Retention is not part of any bill's net payable.
    expect(after.receivable).toBeCloseTo(before.receivable, 2);
    expect(await expected("completion")).toBeCloseTo(0, 2);
    expect(await expected("defect_liability_end")).toBeCloseTo(half, 2);

    await pm.post(url(`/receipts/${mine[0]!.id}/reverse`)).send({ reason: "Wrong project" }).expect(201);
    expect((await position()).retentionHeld).toBeCloseTo(before.retentionHeld, 2);
    expect(await expected("completion")).toBeCloseTo(half, 2);
  });

  it("dates an invoice between certification and today, and keeps the bill's due date on it", async () => {
    const bills = (await pm.get(url("/bills")).expect(200)).body as Bill[];
    // Bill 4 was certified today with 60 credit days.
    const b = await bill(bills.find((x) => x.number === 4)!.id);
    const raise = (invoiceDate: string) => pm.post(url("/client-invoices")).send({ billId: b.id, invoiceDate, gstPercent: "18" });
    expect((await raise(day(-1)).expect(400)).body.message).toMatch(/before the bill was certified/);
    expect((await raise(day(1)).expect(400)).body.message).toMatch(/future/);
    const made = (await raise(day(0)).expect(201)).body as { id: string; dueDate: string };
    expect(made.dueDate).toBe(b.dueDate);
    await pm.put(url(`/client-invoices/${made.id}`)).send({ billId: b.id, invoiceDate: day(-1), gstPercent: "18" }).expect(400);

    // An invoice raised well after certification is due when its bill is, not later.
    const first = ((await pm.get(url("/client-invoices")).expect(200)).body as { billNumber: number; dueDate: string }[]).find((i) => i.billNumber === 1)!;
    expect(first.dueDate).toBe((await bill(bills.find((x) => x.number === 1)!.id)).dueDate);
  });
});
