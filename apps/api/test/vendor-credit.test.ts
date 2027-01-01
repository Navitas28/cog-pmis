import { type INestApplication } from "@nestjs/common";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, loginAs, siteDay } from "./helpers";

type Agent = Awaited<ReturnType<typeof loginAs>>;
interface Invoice {
  id: string;
  total: string;
  paid: string;
  credited: string;
  outstanding: string;
}

/**
 * Credit notes on a vendor order reduce what can be paid on its invoices (ADR 0032). An order for 100 bags at 1,000 with
 * no tax: invoice 1 bills 80, invoice 2 bills 20, a credit note takes back 5.
 */
describe("vendor credit notes and payments", () => {
  let app: INestApplication;
  let pm: Agent;
  let qs: Agent;
  let db: Client;
  let projectId: string;
  let orderId: string;
  let lineId: string;
  const url = (p: string) => `/api/v1/projects/${projectId}${p}`;
  const day = siteDay;
  const approve = async (path: string, id: string) => {
    const req = (await pm.post(url(`/${path}/${id}/submit`)).send({}).expect(201)).body as { id: string };
    await qs.post(`/api/v1/approvals/${req.id}/decision`).send({ action: "approve" }).expect(200);
  };
  const bill = async (number: string, quantity: string, kind: "invoice" | "credit_note" = "invoice") => {
    const made = (await pm.post(url("/vendor-invoices")).send({ orderId, kind, vendorInvoiceNumber: number, invoiceDate: day(0), lines: [{ orderLineId: lineId, quantity }] }).expect(201)).body as Invoice;
    await approve("vendor-invoices", made.id);
    return made.id;
  };
  const invoice = async (id: string) => (await pm.get(url(`/vendor-invoices/${id}`)).expect(200)).body as Invoice;
  const request = (invoiceId: string, amount: string) => pm.post(url("/vendor-payments")).send({ invoiceId, amount });
  const pay = (id: string) => pm.post(url(`/vendor-payments/${id}/payment`)).send({ paidOn: day(0) });

  beforeAll(async () => {
    app = await createTestApp();
    pm = await loginAs(app, "pm@navkar.demo");
    qs = await loginAs(app, "qs@navkar.demo");
    db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    projectId = (await pm.post("/api/v1/projects").send({ code: "T-CRED", name: "Credit Tower", vertical: "building" }).expect(201)).body.id;
    await db.query(
      `insert into project_members (project_id, membership_id, tenant_id) select $1, m.id, m.tenant_id from memberships m join identities i on i.id = m.identity_id where i.email = 'qs@navkar.demo' on conflict do nothing`,
      [projectId],
    );
    // An order sits beside the customer contract; a project made without one needs it for nothing here.
    const vendors = (await pm.get("/api/v1/parties").expect(200)).body as { id: string; name: string }[];
    const vendor = vendors.find((v) => v.name === "Shree Ready Mix Concrete")!;
    const order = (await pm.post(url("/vendor-orders")).send({ partyId: vendor.id, issueDate: day(0), lines: [{ costCode: "CEM", description: "Cement", quantity: "100", rate: "1000" }] }).expect(201)).body as { id: string; lines: { id: string }[] };
    orderId = order.id;
    lineId = order.lines[0]!.id;
    await approve("vendor-orders", orderId);
    await pm.post(url(`/vendor-orders/${orderId}/send`)).send({}).expect(201);
  });

  afterAll(async () => {
    await db.end();
    await app.close();
  });

  it("takes a credit note off what can be paid, and checks again when the money goes out", async () => {
    const first = await bill("A/1", "80");
    const second = await bill("A/2", "20");
    // Approved before the credit note arrives: for all of the second invoice.
    const early = (await request(second, "20000").expect(201)).body as { id: string };
    await approve("vendor-payments", early.id);
    await bill("CN/1", "5", "credit_note");

    // 5,000 comes off the oldest invoice with room left.
    expect(await invoice(first)).toMatchObject({ total: "80000", credited: "5000", outstanding: "75000" });
    const tooMuch = await request(first, "80000").expect(409);
    expect(tooMuch.body.message).toMatch(/75000/);
    const main = (await request(first, "75000").expect(201)).body as { id: string };
    await approve("vendor-payments", main.id);
    await pay(main.id).expect(201);
    await pay(early.id).expect(201);
    expect(await invoice(first)).toMatchObject({ paid: "75000", outstanding: "0" });
    expect(await invoice(second)).toMatchObject({ paid: "20000", outstanding: "0" });
    await request(first, "1").expect(409);
  });

  it("refuses to pay an approved request that a later credit note has overtaken", async () => {
    // Every unit is billed, so a second credit note frees 2 units to bill again.
    await bill("CN/2", "2", "credit_note");
    const third = await bill("A/3", "7");
    // Billed to date: 100 - 5 - 2 + 7 = 100 units; paid 95,000; the 2,000 already over-credited comes off the new invoice.
    expect(await invoice(third)).toMatchObject({ total: "7000", credited: "2000", outstanding: "5000" });
    const req = (await request(third, "5000").expect(201)).body as { id: string };
    await approve("vendor-payments", req.id);
    await bill("CN/3", "3", "credit_note");
    const refused = await pay(req.id).expect(409);
    expect(refused.body.message).toMatch(/credit note/);
  });

  it("shows approved invoices less credit notes, and approved expenses, as invoiced outflow before they are paid", async () => {
    const invoiced = async () => {
      const cf = (await pm.get(url("/cash-flow?outflowBasis=invoiced")).expect(200)).body as { periods: { outflow: { actual: string | null } }[] };
      return cf.periods.reduce((sum, p) => sum + Number(p.outflow.actual ?? 0), 0);
    };
    const expense = async (amount: string) => (await pm.post(url("/expenses")).send({ category: "site", description: "Tea", amount, expenseDate: day(0) }).expect(201)).body as { id: string };
    const rows = (await pm.get(url("/vendor-invoices")).expect(200)).body as { kind: string; status: string; total: string }[];
    const billed = rows.filter((r) => r.status === "approved").reduce((sum, r) => sum + (r.kind === "credit_note" ? -1 : 1) * Number(r.total), 0);
    expect(billed).toBeGreaterThan(0);
    expect(await invoiced()).toBe(billed);

    await expense("999"); // A draft is not a cost yet.
    await approve("expenses", (await expense("1500")).id);
    expect(await invoiced()).toBe(billed + 1500);
  });

  it("leaves tax out of the cost set against the budget, both when invoiced and when paid", async () => {
    const admin = await loginAs(app, "admin@navkar.demo");
    const cost = async () => {
      const home = (await admin.get("/api/v1/portfolio").expect(200)).body as { costRisk: { projectId: string; costToDate: string }[] };
      return Number(home.costRisk.find((p) => p.projectId === projectId)!.costToDate);
    };
    const vendors = (await pm.get("/api/v1/parties").expect(200)).body as { id: string; name: string }[];
    const vendor = vendors.find((v) => v.name === "Shree Ready Mix Concrete")!;
    const before = await cost();
    const order = (await pm.post(url("/vendor-orders")).send({ partyId: vendor.id, issueDate: day(0), lines: [{ costCode: "CEM", description: "Taxed cement", quantity: "1000", rate: "1000", gstPercent: "18" }] }).expect(201)).body as { id: string; lines: { id: string }[] };
    await approve("vendor-orders", order.id);
    await pm.post(url(`/vendor-orders/${order.id}/send`)).send({}).expect(201);
    const made = (await pm.post(url("/vendor-invoices")).send({ orderId: order.id, kind: "invoice", vendorInvoiceNumber: "TAX/1", invoiceDate: day(0), lines: [{ orderLineId: order.lines[0]!.id, quantity: "1000" }] }).expect(201)).body as Invoice;
    await approve("vendor-invoices", made.id);
    expect(await cost()).toBe(before + 1_000_000);

    const payment = (await request(made.id, "1180000").expect(201)).body as { id: string };
    await approve("vendor-payments", payment.id);
    await pay(payment.id).expect(201);
    expect(await cost()).toBe(before + 1_000_000);
  });
});
