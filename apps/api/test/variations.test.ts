import { type INestApplication } from "@nestjs/common";
import ExcelJS from "exceljs";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { VariationsService } from "../src/variations/variations.service";
import { createTestApp, importBoq, loginAs } from "./helpers";
import { systemAccess } from "../src/common/request-context";

type Agent = Awaited<ReturnType<typeof loginAs>>;
interface BoqRow {
  id: string;
  code: string;
  name: string;
  status: string;
  quantity: string | null;
  rate: string | null;
  originalQuantity: string | null;
  originalRate: string | null;
  nonTendered: boolean;
  pendingQuantity: string;
}
interface Line {
  id: string;
  kind: string;
  status: string;
  boqItemId: string | null;
  itemCode: string | null;
  proposedQuantity: string | null;
  proposedRate: string | null;
  approvedQuantity: string | null;
  approvedRate: string | null;
  value: string;
  approvedValue: string | null;
}
interface Variation {
  id: string;
  number: number;
  code: string;
  title: string;
  status: string;
  source: string;
  lines: Line[];
}
interface Summary {
  original: string;
  approved: string;
  pending: string;
  rejected: string;
  revised: string;
}
interface Position {
  items: { id: string; code: string; originalQuantity: number | null; currentQuantity: number | null; approvedVariationQuantity: number | null; pendingQuantity: number | null; aheadOfApproval: boolean; status: string }[];
}

/**
 * Variations (backlog C2, ADR 0012) on a fresh project. pm@navkar.demo raises and submits; qs@navkar.demo (the other
 * project manager) approves through the approval engine.
 *
 * The BOQ: 1 Concrete > 1.1 Slabs 100 m3 @ 1,000 (all placed on the site) and 1.2 Columns 50 m3 @ 2,000 (not placed).
 * Original contract value 200,000.
 */
describe("variations", () => {
  let app: INestApplication;
  let pm: Agent;
  let qs: Agent;
  let site: Agent;
  let other: Agent;
  let db: Client;
  let projectId: string;
  let siteNode: string;
  let slabs: string;
  let columns: string;
  const url = (p: string) => `/api/v1/projects/${projectId}${p}`;
  const boq = async () => (await pm.get(url("/boq")).expect(200)).body as BoqRow[];
  const item = async (code: string) => (await boq()).find((i) => i.code === code)!;
  const summary = async () => ((await pm.get(url("/variations")).expect(200)).body as { summary: Summary }).summary;
  const decide = (agent: Agent, requestId: string, action: string, comment?: string) => agent.post(`/api/v1/approvals/${requestId}/decision`).send({ action, comment });
  const raise = async (lines: object[], title = "Change") => (await pm.post(url("/variations")).send({ title, reason: "customer_instruction", lines }).expect(201)).body as Variation;
  const submit = async (id: string) => (await pm.post(url(`/variations/${id}/submit`)).send({}).expect(201)).body as { id: string; status: string; amount: string };
  const position = async () => (await pm.get(url("/item-position")).expect(200)).body as Position;
  const workbook = async (rows: (string | number)[][]) => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("BOQ");
    ws.addRow(["Item No", "Description", "Unit", "Quantity", "Rate"]);
    for (const r of rows) ws.addRow(r);
    return Buffer.from(await wb.xlsx.writeBuffer());
  };
  const importFile = (file: Buffer) => importBoq(app, pm, projectId, file, { fileName: "boq-rev.xlsx" });
  const revisions = async () => (await pm.get(url("/boq/revisions")).expect(200)).body as { number: number; mode: string; fileName: string; summary: Record<string, number>; variationId: string | null; revertedAt: string | null }[];
  const rowsOf = async (batchId: string) => (await pm.get(`/api/v1/imports/batches/${batchId}/rows`).expect(200)).body.rows as { rowNumber: number; action: string; businessKey: string; issues: { message: string; level?: string }[] }[];

  beforeAll(async () => {
    app = await createTestApp();
    pm = await loginAs(app, "pm@navkar.demo");
    qs = await loginAs(app, "qs@navkar.demo");
    site = await loginAs(app, "site@navkar.demo");
    other = await loginAs(app, "owner@otherco.demo");
    db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    projectId = (await pm.post("/api/v1/projects").send({ code: "T-VAR", name: "Variation Tower", vertical: "building" }).expect(201)).body.id;
    await db.query(
      `insert into project_members (project_id, membership_id, tenant_id) select $1, m.id, m.tenant_id from memberships m join identities i on i.id = m.identity_id where i.email = 'qs@navkar.demo'`,
      [projectId],
    );
    siteNode = (await pm.post(url("/locations")).send({ nodeType: "site", name: "Main site" }).expect(201)).body.id;

    // A draft BOQ, first imported with a wrong item that is deleted again on the BOQ screen.
    await importFile(await workbook([["1", "Concrete"], ["1.1", "Slabs", "m3", 100, 1000], ["1.2", "Columns", "m3", 50, 2000], ["9", "Wrong item", "m2", 5, 10]]));
    slabs = (await item("1.1")).id;
    columns = (await item("1.2")).id;
    await pm.post(url("/allocations")).send({ boqItemId: slabs, locationNodeId: siteNode, quantity: 100 }).expect(201);
  });

  afterAll(async () => {
    await db.end();
    await app.close();
  });

  it("keeps every import as a BOQ revision; a draft BOQ import is reverted as a whole", async () => {
    await pm.delete(url(`/boq/items/${(await item("9")).id}`)).expect(204);
    const extra = await importFile(await workbook([["1", "Concrete"], ["1.1", "Slabs", "m3", 100, 1000], ["1.2", "Columns", "m3", 50, 2000], ["1.5", "Lintels", "m3", 5, 900]]));
    expect(extra.batch.counts).toEqual({ create: 1, update: 0, skip: 3, error: 0 });
    expect((await boq()).map((i) => i.code)).toEqual(["1", "1.1", "1.2", "1.5"]);
    await pm.post(`/api/v1/imports/batches/${extra.id}/revert`).expect(200);
    expect((await boq()).map((i) => i.code)).toEqual(["1", "1.1", "1.2"]);
    const list = await revisions();
    expect(list.map((r) => [r.number, r.mode, !!r.revertedAt])).toEqual([
      [2, "merge", true],
      [1, "merge", false],
    ]);
    expect(list[0]).toMatchObject({ fileName: "boq-rev.xlsx", summary: { created: 1, updated: 0, variationLines: 0 } });
    expect(list[1]).toMatchObject({ summary: { created: 4 } });

    // Confirm the BOQ through the approval engine: its values become the original values.
    const req = (await pm.post(url("/boq/submit")).send({}).expect(201)).body as { id: string };
    await decide(qs, req.id, "approve").expect(200);
    expect(await item("1.1")).toMatchObject({ status: "confirmed", quantity: "100.0000", originalQuantity: "100.0000", originalRate: "1000.00" });
    expect(await summary()).toEqual({ original: "200000", approved: "0", pending: "0", rejected: "0", revised: "200000" });
  });

  it("confirmed items cannot be edited, deleted or added to directly: they change only through a variation", async () => {
    const edit = await pm.patch(url(`/boq/items/${slabs}`)).send({ quantity: 120 }).expect(409);
    expect(edit.body.message).toMatch(/raise a variation/i);
    await pm.patch(url(`/boq/items/${slabs}`)).send({ rate: 1100 }).expect(409);
    await pm.patch(url(`/boq/items/${slabs}`)).send({ name: "Slabs renamed" }).expect(409);
    // The internal budget is not part of the contract and stays editable.
    await pm.patch(url(`/boq/items/${slabs}`)).send({ budgetRate: 850 }).expect(200);
    await pm.delete(url(`/boq/items/${slabs}`)).expect(409);
    const add = await pm.post(url("/boq/items")).send({ name: "Parapet", unit: "m", quantity: 10, rate: 10 }).expect(409);
    expect(add.body.message).toMatch(/variation/i);
    await pm.post(url("/boq/items")).send({ parentId: slabs, name: "Sub" }).expect(409);
  });

  it("raises a variation with a quantity change and a new item; work may run ahead while it waits, flagged", async () => {
    const v = await raise(
      [
        { kind: "quantity", boqItemId: slabs, quantityChange: "20" },
        { kind: "new_item", parentItemId: (await item("1")).id, name: "Parapet wall", unit: "m", quantity: "40", rate: "500" },
      ],
      "Extra slab and parapet",
    );
    expect(v).toMatchObject({ code: "V-001", status: "draft", source: "manual" });
    expect(v.lines.map((l) => [l.kind, l.value])).toEqual([
      ["quantity", "20000"],
      ["new_item", "20000"],
    ]);
    // Site engineers cannot raise variations; other tenants do not see them.
    await site.post(url("/variations")).send({ title: "x", reason: "other" }).expect(403);
    await other.get(url(`/variations/${v.id}`)).expect(404);

    const req = await submit(v.id);
    expect(Number(req.amount)).toBe(40000);
    expect(await summary()).toMatchObject({ pending: "40000", revised: "200000" });
    const parapet = await item("1.3");
    expect(parapet).toMatchObject({ status: "proposed", nonTendered: true, quantity: "0.0000", pendingQuantity: "40" });

    // Ahead of approval: slabs can be placed up to 120, the new item up to its 40.
    await pm.post(url("/allocations")).send({ boqItemId: slabs, locationNodeId: siteNode, quantity: 10 }).expect(201);
    await pm.post(url("/allocations")).send({ boqItemId: slabs, locationNodeId: siteNode, quantity: 15 }).expect(409);
    await pm.post(url("/allocations")).send({ boqItemId: parapet.id, locationNodeId: siteNode, quantity: 40 }).expect(201);
    const pos = await position();
    expect(pos.items.find((i) => i.code === "1.1")).toMatchObject({ originalQuantity: 100, currentQuantity: 100, pendingQuantity: 20, aheadOfApproval: true });
    expect(pos.items.find((i) => i.code === "1.3")).toMatchObject({ currentQuantity: 0, pendingQuantity: 40, aheadOfApproval: true });

    // Nothing on a pending line is billable: approved terms show the current values only.
    const terms = await app.get(VariationsService).itemTerms({ tenantId: (await db.query(`select tenant_id from projects where id = $1`, [projectId])).rows[0].tenant_id, identityId: null, membershipId: null, role: "admin", source: "ui", access: systemAccess("admin") }, projectId);
    expect(terms.find((t) => t.boqItemId === slabs)).toMatchObject({ approvedQuantity: "100", rate: "1000", pendingQuantity: "20", billable: true });
    expect(terms.find((t) => t.boqItemId === parapet.id)).toMatchObject({ approvedQuantity: "0", rate: null, billable: false });

    // A submitted variation is locked.
    await pm.post(url(`/variations/${v.id}/lines`)).send({ kind: "cancel", boqItemId: columns }).expect(409);

    // The approver records a different quantity for the new item, then approves.
    const lines = ((await pm.get(url(`/variations/${v.id}`)).expect(200)).body as Variation).lines;
    await pm.patch(url(`/variations/${v.id}/lines/${lines[1]!.id}/decision`)).send({ approvedQuantity: "36" }).expect(403);
    await qs.patch(url(`/variations/${v.id}/lines/${lines[1]!.id}/decision`)).send({ approvedQuantity: "36" }).expect(200);
    // Allocations ran ahead to 40; the approval cannot take the item below what is placed.
    const blocked = await decide(qs, req.id, "approve").expect(409);
    expect(blocked.body.message).toMatch(/assigned to locations/);
    const alloc = ((await pm.get(url(`/allocations?boqItemId=${parapet.id}`)).expect(200)).body as { id: string }[])[0]!;
    await pm.patch(url(`/allocations/${alloc.id}`)).send({ quantity: 36 }).expect(200);
    await decide(qs, req.id, "approve").expect(200);

    const approved = (await pm.get(url(`/variations/${v.id}`)).expect(200)).body as Variation;
    expect(approved.status).toBe("approved");
    expect(approved.lines[1]).toMatchObject({ status: "approved", proposedQuantity: "40.0000", approvedQuantity: "36.0000", value: "20000", approvedValue: "18000" });
    expect(await item("1.1")).toMatchObject({ status: "confirmed", quantity: "120.0000", originalQuantity: "100.0000", rate: "1000.00", originalRate: "1000.00" });
    expect(await item("1.3")).toMatchObject({ status: "confirmed", nonTendered: true, quantity: "36.0000", rate: "500.00", originalQuantity: null });
    expect(await summary()).toEqual({ original: "200000", approved: "38000", pending: "0", rejected: "0", revised: "238000" });
    const after = await position();
    expect(after.items.find((i) => i.code === "1.1")).toMatchObject({ originalQuantity: 100, approvedVariationQuantity: 20, currentQuantity: 120, pendingQuantity: 0, aheadOfApproval: false });
    expect(after.items.find((i) => i.code === "1.3")).toMatchObject({ originalQuantity: 0, currentQuantity: 36, aheadOfApproval: false });
  });

  it("a rate change applies from its effective date; a rejected variation changes nothing and its proposed item goes", async () => {
    const v = await raise([
      { kind: "rate", boqItemId: columns, rate: "2200", effectiveDate: "2026-11-01" },
      { kind: "new_item", name: "Chajja", unit: "m", quantity: "10", rate: "300" },
    ]);
    expect(v.lines[0]!.value).toBe("10000");
    const req = await submit(v.id);
    const chajja = (await boq()).find((i) => i.name === "Chajja")!;
    expect(chajja.status).toBe("proposed");
    await decide(qs, req.id, "reject").expect(400);
    await decide(qs, req.id, "reject", "Customer did not agree").expect(200);
    expect(((await pm.get(url(`/variations/${v.id}`)).expect(200)).body as Variation).status).toBe("rejected");
    expect((await boq()).some((i) => i.name === "Chajja")).toBe(false);
    expect(await item("1.2")).toMatchObject({ rate: "2000.00" });
    expect(await summary()).toMatchObject({ rejected: "13000", revised: "238000" });

    // Approved this time, with an effective date.
    const v2 = await raise([{ kind: "rate", boqItemId: columns, rate: "2200", effectiveDate: "2026-11-01" }]);
    await decide(qs, (await submit(v2.id)).id, "approve").expect(200);
    expect(await item("1.2")).toMatchObject({ rate: "2200.00", originalRate: "2000.00" });
    const ctx = { tenantId: (await db.query(`select tenant_id from projects where id = $1`, [projectId])).rows[0].tenant_id, identityId: null, membershipId: null, role: "admin", source: "ui" as const, access: systemAccess("admin") };
    const service = app.get(VariationsService);
    const terms = (await service.itemTerms(ctx, projectId)).find((t) => t.boqItemId === columns)!;
    expect(service.rateOn(terms, "2026-10-31")).toBe("2000");
    expect(service.rateOn(terms, "2026-11-01")).toBe("2200");
    expect(await summary()).toMatchObject({ approved: "48000", revised: "248000" });
  });

  it("asking for changes returns a variation to draft for editing and resubmission", async () => {
    const v = await raise([{ kind: "quantity", boqItemId: columns, quantityChange: "-5" }]);
    const req = await submit(v.id);
    await decide(qs, req.id, "request_changes", "Show the re-measure").expect(200);
    const back = (await pm.get(url(`/variations/${v.id}`)).expect(200)).body as Variation;
    expect(back.status).toBe("draft");
    const edited = (await pm.delete(url(`/variations/${v.id}/lines/${back.lines[0]!.id}`)).expect(200)).body as Variation;
    expect(edited.lines).toEqual([]);
    await pm.post(url(`/variations/${v.id}/submit`)).send({}).expect(409);
    await pm.post(url(`/variations/${v.id}/lines`)).send({ kind: "quantity", boqItemId: columns, quantityChange: "-4" }).expect(201);
    await decide(qs, (await submit(v.id)).id, "approve").expect(200);
    expect(await item("1.2")).toMatchObject({ quantity: "46.0000", originalQuantity: "50.0000" });
  });

  it("cancels a confirmed item through a variation; it shows as Cancelled and is never deleted", async () => {
    const v = await raise([{ kind: "cancel", boqItemId: columns }], "Columns by others");
    expect(v.lines[0]!.value).toBe("-101200");
    await decide(qs, (await submit(v.id)).id, "approve").expect(200);
    expect(await item("1.2")).toMatchObject({ status: "cancelled", quantity: "0.0000", originalQuantity: "50.0000" });
    await pm.delete(url(`/boq/items/${columns}`)).expect(409);
    // A cancelled item cannot change again.
    const again = await pm.post(url("/variations")).send({ title: "Undo", reason: "other", lines: [{ kind: "quantity", boqItemId: columns, quantityChange: "5" }] }).expect(409);
    expect(again.body.message).toMatch(/cancelled/);
    // An item with work placed on it cannot be cancelled: reduce it instead.
    const placed = await pm.post(url("/variations")).send({ title: "Cancel slabs", reason: "other", lines: [{ kind: "cancel", boqItemId: slabs }] }).expect(201);
    expect((await pm.post(url(`/variations/${placed.body.id}/submit`)).send({}).expect(409)).body.message).toMatch(/assigned to locations/);
    await pm.delete(url(`/variations/${placed.body.id}`)).expect(204);
    // Revised: 248,000 - 8,800 (columns -4 at 2,200) - 101,200 (cancel) = 138,000, the same as the items at current values.
    expect(await summary()).toMatchObject({ original: "200000", revised: "138000" });
    const current = (await boq()).filter((i) => i.quantity !== null).reduce((t, i) => t + Number(i.quantity) * Number(i.rate), 0);
    expect(current).toBe(138000);
  });

  it("re-importing a confirmed BOQ with changed quantities creates a draft variation instead of overwriting", async () => {
    const before = await boq();
    const file = await workbook([["1", "Concrete"], ["1.1", "Slabs", "m3", 130, 1000], ["1.3", "Parapet wall", "m", 36, 520], ["1.4", "Coping", "m", 36, 150], ["1.5", "Lintel", "m", 0, 150]]);
    const res = await importFile(file);
    expect(res.batch.counts).toEqual({ create: 1, update: 2, skip: 2, error: 0 });
    const list = await revisions();
    expect(list[0]).toMatchObject({ number: 3, mode: "variation", summary: { variationLines: 3, created: 0 } });
    const variationId = list[0]!.variationId!;
    // Nothing on the contract changed.
    expect((await boq()).map((i) => [i.code, i.quantity, i.rate, i.status])).toEqual(before.map((i) => [i.code, i.quantity, i.rate, i.status]));
    const v = (await pm.get(url(`/variations/${variationId}`)).expect(200)).body as Variation;
    expect(v).toMatchObject({ status: "draft", source: "import", title: "Changes from boq-rev.xlsx" });
    expect(v.lines.map((l) => [l.kind, l.itemCode, l.proposedQuantity ?? l.proposedRate])).toEqual([
      ["quantity", "1.1", "10.0000"],
      ["rate", "1.3", "520.00"],
      ["new_item", "1.4", "36.0000"],
    ]);
    // Each row says where its change went.
    const rows = await rowsOf(res.id);
    const said = (code: string) => rows.find((r) => r.businessKey === code)!.issues.map((i) => i.message);
    expect(said("1.1")).toContain(`On the confirmed contract: the quantity change of +10 goes to draft variation ${v.code}.`);
    expect(said("1.4")).toContain(`Goes to draft variation ${v.code} as a new BOQ item: the BOQ is confirmed.`);
    expect(said("1.5")).toContain("A new BOQ item on a confirmed BOQ needs a unit, a quantity and a rate.");

    // Importing again raises another draft variation; drafts never change the contract. Reverting that import
    // removes its draft variation.
    const again = await importFile(file);
    const second = (await revisions())[0]!;
    expect(second.variationId).not.toBe(variationId);
    await pm.post(`/api/v1/imports/batches/${again.id}/revert`).expect(200);
    await pm.get(url(`/variations/${second.variationId}`)).expect(404);
    await pm.get(url(`/variations/${variationId}`)).expect(200);
  });

  it("an import whose draft variation was submitted cannot be reverted", async () => {
    const res = await importFile(await workbook([["1.1", "Slabs", "m3", 140, 1000]]));
    expect((await revisions())[0]!.mode).toBe("variation");
    const variationId = (await revisions())[0]!.variationId!;
    const req = await submit(variationId);
    const refused = await pm.post(`/api/v1/imports/batches/${res.id}/revert`).expect(409);
    expect(refused.body.message).toMatch(/draft variation V-\d+ was submitted/);
    await decide(qs, req.id, "reject", "Not needed").expect(200);
  });

  it("a re-import does not repeat changes already waiting on a submitted variation", async () => {
    const v = await raise([{ kind: "quantity", boqItemId: slabs, quantityChange: "5" }]);
    const req = await submit(v.id);
    const count = (await revisions()).length;
    // Slabs 120 + 5 pending; parapet 36 at 500 as approved.
    const file = await workbook([["1", "Concrete"], ["1.1", "Slabs", "m3", 125, 1000], ["1.3", "Parapet wall", "m", 36, 500]]);
    const res = await importFile(file);
    expect(res.batch.counts).toEqual({ create: 0, update: 0, skip: 3, error: 0 });
    expect(await revisions()).toHaveLength(count);
    await decide(qs, req.id, "reject", "Not needed").expect(200);
  });

  it("refuses to import into a BOQ waiting for approval", async () => {
    await db.query(`update boq_items set status = 'requested' where id = $1`, [columns]);
    try {
      const res = await importBoq(app, pm, projectId, await workbook([["1.6", "Sills", "m", 5, 100]]), { commit: false });
      expect(res.checked.counts).toEqual({ create: 0, update: 0, skip: 0, error: 1 });
      expect((await rowsOf(res.id))[0]!.issues[0]!.message).toMatch(/waiting for approval/);
    } finally {
      await db.query(`update boq_items set status = 'cancelled' where id = $1`, [columns]);
    }
  });

  it("the seeded building project shows an approved and a pending variation, with plaster ahead of approval", async () => {
    const building = (await db.query(`select id from projects where code = 'WFR-01'`)).rows[0].id as string;
    const list = (await pm.get(`/api/v1/projects/${building}/variations`).expect(200)).body as { summary: Summary; variations: { code: string; status: string }[] };
    expect(list.variations.map((v) => [v.code, v.status])).toEqual([
      ["V-002", "submitted"],
      ["V-001", "approved"],
    ]);
    // V-001: 350 m3 of rock at 1,150 and 1,800 m2 of waterproofing at 640. V-002: 2,400 m2 of plaster at 380.
    expect(list.summary).toMatchObject({ approved: "1554500", pending: "912000", rejected: "0" });
    expect(Number(list.summary.revised) - Number(list.summary.original)).toBe(1554500);
    const pos = (await pm.get(`/api/v1/projects/${building}/item-position`).expect(200)).body as Position;
    expect(pos.items.find((i) => i.code === "5.1")).toMatchObject({ pendingQuantity: 2400, aheadOfApproval: true });
    expect(pos.items.find((i) => i.code === "1.1.2")).toMatchObject({ originalQuantity: 2400, approvedVariationQuantity: 350, currentQuantity: 2750, aheadOfApproval: false });
  });
});
