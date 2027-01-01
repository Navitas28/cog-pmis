import { type INestApplication } from "@nestjs/common";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, loginAs, siteDay } from "./helpers";

type Agent = Awaited<ReturnType<typeof loginAs>>;
interface Invoice {
  id: string;
  match: "matched" | "short";
}

/**
 * The money limits of the order stage (ADR 0032): what an invoice may bill, what may be paid on it, how much of a purchase
 * request may be ordered, and that money going out reaches the cash records. The concurrent cases send two requests at
 * once: exactly one may pass.
 */
describe("order stage money limits", () => {
  let app: INestApplication;
  let pm: Agent;
  let qs: Agent;
  let db: Client;
  let projectId: string;
  let vendorId: string;
  const url = (p: string) => `/api/v1/projects/${projectId}${p}`;
  const day = siteDay;
  const approve = async (path: string, id: string) => {
    const req = (await pm.post(url(`/${path}/${id}/submit`)).send({}).expect(201)).body as { id: string };
    await qs.post(`/api/v1/approvals/${req.id}/decision`).send({ action: "approve" }).expect(200);
  };
  /** A sent order of one line: `quantity` bags at 1,000 with no tax. */
  const sentOrder = async (quantity: string) => {
    const order = (await pm.post(url("/vendor-orders")).send({ partyId: vendorId, issueDate: day(0), lines: [{ costCode: "CEM", description: "Cement", quantity, rate: "1000" }] }).expect(201)).body as {
      id: string;
      lines: { id: string }[];
    };
    await approve("vendor-orders", order.id);
    await pm.post(url(`/vendor-orders/${order.id}/send`)).send({}).expect(201);
    return { orderId: order.id, lineId: order.lines[0]!.id };
  };
  const invoiceBody = (orderId: string, lineId: string, quantity: string, extra: Record<string, unknown> = {}) => ({
    orderId,
    kind: "invoice",
    vendorInvoiceNumber: `V/${Math.random().toString(36).slice(2, 8)}`,
    invoiceDate: day(0),
    lines: [{ orderLineId: lineId, quantity, ...extra }],
  });
  const approvedInvoice = async (orderId: string, lineId: string, quantity: string) => {
    const made = (await pm.post(url("/vendor-invoices")).send(invoiceBody(orderId, lineId, quantity)).expect(201)).body as Invoice;
    await approve("vendor-invoices", made.id);
    return made.id;
  };
  const request = (invoiceId: string, amount: string) => pm.post(url("/vendor-payments")).send({ invoiceId, amount });
  const pay = (id: string) => pm.post(url(`/vendor-payments/${id}/payment`)).send({ paidOn: day(0) });

  beforeAll(async () => {
    app = await createTestApp();
    pm = await loginAs(app, "pm@navkar.demo");
    qs = await loginAs(app, "qs@navkar.demo");
    db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    projectId = (await pm.post("/api/v1/projects").send({ code: "T-LIMIT", name: "Limits Tower", vertical: "building" }).expect(201)).body.id;
    await db.query(
      `insert into project_members (project_id, membership_id, tenant_id) select $1, m.id, m.tenant_id from memberships m join identities i on i.id = m.identity_id where i.email = 'qs@navkar.demo' on conflict do nothing`,
      [projectId],
    );
    const vendors = (await pm.get("/api/v1/parties").expect(200)).body as { id: string; name: string }[];
    vendorId = vendors.find((v) => v.name === "Shree Ready Mix Concrete")!.id;
  });

  afterAll(async () => {
    await db.end();
    await app.close();
  });

  it("refuses an invoice or credit note line above the ordered rate, and accepts one below it", async () => {
    const { orderId, lineId } = await sentOrder("100");
    const above = await pm.post(url("/vendor-invoices")).send(invoiceBody(orderId, lineId, "10", { rate: "1500" })).expect(409);
    expect(above.body.message).toMatch(/ordered rate/);
    const credit = { ...invoiceBody(orderId, lineId, "10", { rate: "1500" }), kind: "credit_note" };
    await pm.post(url("/vendor-invoices")).send(credit).expect(409);
    const below = (await pm.post(url("/vendor-invoices")).send(invoiceBody(orderId, lineId, "10", { rate: "900" })).expect(201)).body as { total: string };
    expect(below.total).toBe("9000");
    // An edit cannot raise the rate either.
    const id = (await pm.post(url("/vendor-invoices")).send(invoiceBody(orderId, lineId, "10")).expect(201)).body.id as string;
    await pm.put(url(`/vendor-invoices/${id}`)).send(invoiceBody(orderId, lineId, "10", { rate: "1001" })).expect(409);
  });

  it("records a vendor's bill number once, until that record is cancelled", async () => {
    const { orderId, lineId } = await sentOrder("100");
    const other = await sentOrder("100");
    const body = invoiceBody(orderId, lineId, "10");
    const first = (await pm.post(url("/vendor-invoices")).send(body).expect(201)).body as Invoice;
    const again = { ...invoiceBody(other.orderId, other.lineId, "10"), vendorInvoiceNumber: ` ${body.vendorInvoiceNumber.toLowerCase()} ` };
    const refused = await pm.post(url("/vendor-invoices")).send(again).expect(409);
    expect(refused.body.message).toMatch(/already recorded as VI-\d{3} on .+\. If that record is wrong/);
    // Editing the record itself keeps its number.
    await pm.put(url(`/vendor-invoices/${first.id}`)).send(body).expect(200);
    await pm.post(url(`/vendor-invoices/${first.id}/cancel`)).send({}).expect(201);
    await pm.post(url("/vendor-invoices")).send(again).expect(201);
  });

  it("flags an invoice that bills beyond what was received or executed (three-way match)", async () => {
    const { orderId, lineId } = await sentOrder("100");
    const get = async (id: string) => ((await pm.get(url(`/vendor-invoices/${id}`)).expect(200)).body as Invoice).match;
    const first = (await pm.post(url("/vendor-invoices")).send(invoiceBody(orderId, lineId, "10")).expect(201)).body as Invoice;
    expect(first.match).toBe("short");
    await pm.post(url(`/vendor-orders/${orderId}/progress`)).send({ lineId, kind: "received", quantity: "10", recordedOn: day(0) }).expect(201);
    expect(await get(first.id)).toBe("matched");
    // The next invoice counts what was billed before it: 10 more is beyond the 10 received.
    const second = (await pm.post(url("/vendor-invoices")).send(invoiceBody(orderId, lineId, "10")).expect(201)).body as Invoice;
    await approve("vendor-invoices", first.id);
    expect(await get(second.id)).toBe("short");
    // Work executed counts as cover as well.
    await pm.post(url(`/vendor-orders/${orderId}/progress`)).send({ lineId, kind: "executed", quantity: "20", recordedOn: day(0) }).expect(201);
    expect(await get(second.id)).toBe("matched");
  });

  it("lets only one of two payment requests made together take the room left on an invoice", async () => {
    const { orderId, lineId } = await sentOrder("10");
    const invoice = await approvedInvoice(orderId, lineId, "10");
    const results = await Promise.all([request(invoice, "6000"), request(invoice, "6000")]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
  });

  it("checks the invoice itself when the money goes out, not only the whole order", async () => {
    const { orderId, lineId } = await sentOrder("20");
    const a = await approvedInvoice(orderId, lineId, "10");
    await approvedInvoice(orderId, lineId, "10");
    const full = (await request(a, "10000").expect(201)).body as { id: string };
    await approve("vendor-payments", full.id);
    // An earlier over-request on the same invoice, as the data could hold before requests were serialised.
    const row = (await db.query(`select tenant_id from vendor_invoices where id = $1`, [a])).rows[0] as { tenant_id: string };
    const extra = (
      await db.query(
        `insert into vendor_payments (tenant_id, project_id, invoice_id, number, amount, status) values ($1, $2, $3, 9000, 4000, 'approved') returning id`,
        [row.tenant_id, projectId, a],
      )
    ).rows[0] as { id: string };
    // The other invoice of the order has room, so the order-wide check alone would let this through: 14,000 against 20,000.
    const refused = await pay(full.id).expect(409);
    expect(refused.body.message).toMatch(/left to pay on this invoice/);
    // Once the over-request is cancelled the invoice can be paid in full.
    await db.query(`update vendor_payments set status = 'cancelled' where id = $1`, [extra.id]);
    await pay(full.id).expect(201);
  });

  describe("purchase request cap", () => {
    let requestId: string;
    let requestLineId: string;
    const order = (lines: Record<string, unknown>[]) =>
      pm.post(url("/vendor-orders")).send({ partyId: vendorId, issueDate: day(0), purchaseRequestId: requestId, lines });
    const line = (quantity: string, extra: Record<string, unknown> = {}) => ({ costCode: "CEM", description: "Cement", quantity, rate: "1000", ...extra });

    beforeAll(async () => {
      const made = (await pm.post(url("/purchase-requests")).send({ name: "Cement for slab", lines: [{ costCode: "CEM", description: "Cement", quantity: "10" }] }).expect(201)).body as { id: string; lines: { id: string }[] };
      requestId = made.id;
      requestLineId = made.lines[0]!.id;
      await approve("purchase-requests", requestId);
    });

    it("refuses a line that does not name its request line, and one that orders too much", async () => {
      const bare = await order([line("1")]).expect(400);
      expect(bare.body.message).toMatch(/names the request line/);
      // A line for the same item without a request line cannot slip past the cap beside one that has it.
      await order([line("9", { requestLineId }), line("5")]).expect(400);
      const over = await order([line("11", { requestLineId })]).expect(409);
      expect(over.body.message).toMatch(/more than the request approved/);
    });

    it("lets only one of two orders saved together take the last of the request", async () => {
      const results = await Promise.all([order([line("6", { requestLineId })]), order([line("6", { requestLineId })])]);
      expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    });

    it("checks the cap again when an order is submitted", async () => {
      // 6 of 10 is on the order above; a second draft of 4 fits, and then one of the drafts is edited past the cap in the database.
      const fits = (await order([line("4", { requestLineId })]).expect(201)).body as { id: string };
      await db.query(`update vendor_order_lines set quantity = 5 where order_id = $1`, [fits.id]);
      const refused = await pm.post(url(`/vendor-orders/${fits.id}/submit`)).send({}).expect(409);
      expect(refused.body.message).toMatch(/more than the request approved/);
    });
  });

  it("writes an expense payment to the cash records", async () => {
    const made = (await pm.post(url("/expenses")).send({ category: "site", description: "Site tea and water", amount: "2500", expenseDate: day(0) }).expect(201)).body as { id: string };
    await approve("expenses", made.id);
    await pm.post(url(`/expenses/${made.id}/payment`)).send({ paidOn: day(0), reference: "UPI-1" }).expect(201);
    const cash = (await db.query(`select direction, basis, amount::text, reference from cash_transactions where expense_id = $1`, [made.id])).rows;
    expect(cash).toEqual([{ direction: "out", basis: "paid", amount: "2500.00", reference: "UPI-1" }]);
  });
});
