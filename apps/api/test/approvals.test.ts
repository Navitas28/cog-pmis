import { type INestApplication } from "@nestjs/common";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, loginAs } from "./helpers";

type Agent = Awaited<ReturnType<typeof loginAs>>;
interface Step {
  position: number;
  name: string;
  status: string;
  approver: { kind: "role"; role: string } | { kind: "person"; identityId: string; name: string };
  decidedBy: { id: string; name: string } | null;
  comment: string | null;
}
interface Request {
  id: string;
  recordType: string;
  status: string;
  amount: string | null;
  title: string;
  submittedBy: { id: string; name: string };
  steps: Step[];
  canDecide: boolean;
}
interface BoqRow {
  id: string;
  code: string;
  status: string;
  isLeaf: boolean;
}
interface TaskRow {
  id: string;
  title: string;
  status: string;
  entityType: string | null;
  entityId: string | null;
}

/**
 * Approval engine (backlog C1, ADR 0011) on the seeded building project. The seed leaves the external development
 * section of its BOQ in draft. qs@navkar.demo (a second project manager) submits; pm@navkar.demo approves.
 */
describe("approvals", () => {
  let app: INestApplication;
  let pm: Agent;
  let qs: Agent;
  let site: Agent;
  let admin: Agent;
  let other: Agent;
  let db: Client;
  let building: string;
  let adminId: string;
  let qsId: string;
  const added: string[] = [];

  const boq = async () => (await pm.get(`/api/v1/projects/${building}/boq`).expect(200)).body as BoqRow[];
  const statusOf = async (codes: string[]) => {
    const rows = await boq();
    return codes.map((c) => rows.find((r) => r.code === c)!.status);
  };
  const submit = (agent: Agent = qs, note?: string) => agent.post(`/api/v1/projects/${building}/boq/submit`).send(note ? { note } : {});
  const decide = (agent: Agent, id: string, action: string, comment?: string) => agent.post(`/api/v1/approvals/${id}/decision`).send({ action, comment });
  const myOpenTasks = async (agent: Agent) => (await agent.get("/api/v1/tasks?scope=mine&status=open").expect(200)).body as TaskRow[];
  /**
   * A draft item in a BOQ that is already confirmed. The screens add items to a confirmed BOQ only through a
   * variation (ADR 0012); draft items left from before confirmation, like the seed's external development section,
   * still go through BOQ submission. Inserted directly, so these tests stay about the engine.
   */
  let drafts = 0;
  const addItem = async (name: string, quantity: number, rate: number | null, projectId = building) => {
    const code = `T${++drafts}`;
    const res = await db.query(
      `insert into boq_items (tenant_id, project_id, contract_id, path, code, name, unit, quantity, rate, status, sort)
       select c.tenant_id, c.project_id, c.id, replace(gen_random_uuid()::text, '-', '')::ltree, $2, $3, 'm2', $4, $5, 'draft', 1000 + $6
       from contracts c where c.project_id = $1 and c.direction = 'upstream' order by c.created_at limit 1
       returning id, code`,
      [projectId, code, name, quantity, rate, drafts],
    );
    added.push(res.rows[0].id);
    return res.rows[0] as { id: string; code: string };
  };

  beforeAll(async () => {
    app = await createTestApp();
    pm = await loginAs(app, "pm@navkar.demo");
    qs = await loginAs(app, "qs@navkar.demo");
    site = await loginAs(app, "site@navkar.demo");
    admin = await loginAs(app, "admin@navkar.demo");
    other = await loginAs(app, "owner@otherco.demo");
    db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    building = (await db.query(`select id from projects where code = 'WFR-01'`)).rows[0].id;
    adminId = (await db.query(`select id from identities where email = 'admin@navkar.demo'`)).rows[0].id;
    qsId = (await db.query(`select id from identities where email = 'qs@navkar.demo'`)).rows[0].id;
  });

  afterAll(async () => {
    await admin.delete("/api/v1/approval-workflows/boq");
    for (const id of added.reverse()) {
      await db.query(`update boq_items set status = 'draft' where id = $1`, [id]);
      await pm.delete(`/api/v1/projects/${building}/boq/items/${id}`);
    }
    await db.end();
    await app.close();
  });

  it("submits the building BOQ; the approver sees it in My tasks, approves it, and the items become Confirmed", async () => {
    expect(await statusOf(["6", "6.1", "6.2"])).toEqual(["draft", "draft", "draft"]);
    const res = await submit(qs, "External development as agreed on site").expect(201);
    const req = res.body as Request;
    expect(req).toMatchObject({ recordType: "boq", status: "pending", submittedBy: { id: qsId } });
    expect(req.title).toMatch(/Whitefield Residences/);
    expect(Number(req.amount)).toBe(4200 * 1150 + 640 * 4800);
    expect(req.steps).toMatchObject([{ position: 1, status: "pending", approver: { kind: "role", role: "project_manager" } }]);
    expect(await statusOf(["6", "6.1", "6.2", "1.1.1"])).toEqual(["requested", "requested", "requested", "confirmed"]);

    // The submitter cannot approve their own submission, and has no task for it.
    const own = await decide(qs, req.id, "approve").expect(403);
    expect(own.body.message).toMatch(/You submitted this request/);
    expect((await myOpenTasks(qs)).some((t) => t.entityId === req.id)).toBe(false);
    // Nor can a site engineer.
    await decide(site, req.id, "approve").expect(403);

    const task = (await myOpenTasks(pm)).find((t) => t.entityId === req.id);
    expect(task).toMatchObject({ entityType: "approval_request", status: "open" });
    expect(task!.title).toMatch(/^Approve/);
    // The approver is told through the task (ADR 0022).
    const inbox = (await pm.get("/api/v1/notifications?limit=100").expect(200)).body as { items: { kind: string; taskId: string | null; title: string }[] };
    expect(inbox.items.find((n) => n.taskId === task!.id)).toMatchObject({ kind: "task_assigned", title: `Meera Iyer gave you a task: ${task!.title}` });
    // An approval task closes with the decision, not by hand.
    await pm.patch(`/api/v1/tasks/${task!.id}`).send({ status: "done" }).expect(409);

    const detail = (await pm.get(`/api/v1/approvals/${req.id}`).expect(200)).body as Request;
    expect(detail.canDecide).toBe(true);

    const approved = (await decide(pm, req.id, "approve").expect(200)).body as Request;
    expect(approved.status).toBe("approved");
    expect(approved.steps[0]).toMatchObject({ status: "approved", decidedBy: { name: "Vikram Shetty" } });
    expect(await statusOf(["6", "6.1", "6.2"])).toEqual(["confirmed", "confirmed", "confirmed"]);
    expect((await myOpenTasks(pm)).some((t) => t.entityId === req.id)).toBe(false);
    await decide(pm, req.id, "reject", "too late").expect(409);
  });

  it("a rejection with a comment returns the BOQ to Draft and the comment is in the history", async () => {
    const item = await addItem("Landscaping and turfing", 1800, 450);
    const req = (await submit().expect(201)).body as Request;
    expect(Number(req.amount)).toBe(1800 * 450);
    expect(await statusOf([item.code])).toEqual(["requested"]);

    // Items under approval are locked until the decision.
    await submit().expect(409);
    await pm.patch(`/api/v1/projects/${building}/boq/items/${item.id}`).send({ quantity: 2000 }).expect(409);
    await pm.delete(`/api/v1/projects/${building}/boq/items/${item.id}`).expect(409);
    expect((await pm.post(`/api/v1/projects/${building}/boq/items`).send({ parentId: item.id, name: "Turf" }).expect(409)).body.message).toMatch(/variation/);

    // Rejecting needs a comment.
    await decide(pm, req.id, "reject").expect(400);
    const rejected = (await decide(pm, req.id, "reject", "Turf area is wrong; check against drawing L-02").expect(200)).body as Request;
    expect(rejected.status).toBe("rejected");
    expect(await statusOf([item.code])).toEqual(["draft"]);

    const history = (await pm.get(`/api/v1/projects/${building}/approvals?recordType=boq`).expect(200)).body as Request[];
    expect(history[0]).toMatchObject({ id: req.id, status: "rejected" });
    expect(history[0]!.steps[0]).toMatchObject({ status: "rejected", comment: "Turf area is wrong; check against drawing L-02", decidedBy: { name: "Vikram Shetty" } });
    expect(history.some((h) => h.status === "approved")).toBe(true);

    // The draft can be edited and submitted again; asking for changes also returns it to draft.
    await pm.patch(`/api/v1/projects/${building}/boq/items/${item.id}`).send({ quantity: 1650 }).expect(200);
    const again = (await submit().expect(201)).body as Request;
    const changes = (await decide(pm, again.id, "request_changes", "Add the drawing reference").expect(200)).body as Request;
    expect(changes.status).toBe("changes_requested");
    expect(await statusOf([item.code])).toEqual(["draft"]);
  });

  it("refuses a submission with nothing to approve, or while an item is missing its rate", async () => {
    const rows = await boq();
    const draft = rows.filter((r) => r.status === "draft");
    await db.query(`update boq_items set status = 'confirmed' where id = any($1)`, [draft.map((d) => d.id)]);
    const none = await submit().expect(409);
    expect(none.body.message).toMatch(/nothing to submit/i);
    await db.query(`update boq_items set status = 'draft' where id = any($1)`, [draft.map((d) => d.id)]);

    // An item with no rate is a blocking data gap (ADR 0026): the refusal lists it.
    const noRate = await addItem("Signage", 12, null);
    const res = await submit().expect(409);
    expect(res.body).toMatchObject({ code: "data_gaps", action: "boq_submit", gaps: [{ rule: "boq_item_no_rate", count: 1 }] });
    await pm.patch(`/api/v1/projects/${building}/boq/items/${noRate.id}`).send({ rate: 2500 }).expect(200);
  });

  it("a tenant workflow adds a director step above an amount; each step's approvers get a task in turn", async () => {
    await pm.put("/api/v1/approval-workflows/boq").send({ steps: [] }).expect(403);
    await admin.put("/api/v1/approval-workflows/boq").send({ steps: [] }).expect(400);
    const saved = await admin
      .put("/api/v1/approval-workflows/boq")
      .send({
        steps: [
          { name: "Project manager", approver: { kind: "role", role: "project_manager" }, minAmount: null },
          { name: "Director", approver: { kind: "role", role: "admin" }, minAmount: "1000000" },
        ],
      })
      .expect(200);
    expect(saved.body).toMatchObject({ recordType: "boq", isDefault: false });

    // Everything still in draft is under the threshold: one step only.
    const small = (await submit().expect(201)).body as Request;
    expect(Number(small.amount)).toBeLessThan(1000000);
    expect(small.steps.map((s) => s.name)).toEqual(["Project manager"]);
    await decide(pm, small.id, "approve").expect(200);

    await addItem("Compound wall", 2600, 1900);
    const big = (await submit().expect(201)).body as Request;
    expect(big.steps.map((s) => [s.name, s.status])).toEqual([
      ["Project manager", "pending"],
      ["Director", "waiting"],
    ]);
    // The admin may decide any step, but is asked only for the step that names them.
    expect((await myOpenTasks(admin)).some((t) => t.entityId === big.id)).toBe(false);
    expect((await admin.get(`/api/v1/approvals/${big.id}`).expect(200)).body.canDecide).toBe(true);

    const afterPm = (await decide(pm, big.id, "approve").expect(200)).body as Request;
    expect(afterPm.status).toBe("pending");
    expect(afterPm.steps.map((s) => s.status)).toEqual(["approved", "pending"]);
    expect((await myOpenTasks(pm)).some((t) => t.entityId === big.id)).toBe(false);
    expect((await myOpenTasks(admin)).find((t) => t.entityId === big.id)?.title).toMatch(/Director/);

    const done = (await decide(admin, big.id, "approve", "Within budget").expect(200)).body as Request;
    expect(done.status).toBe("approved");
    expect(done.steps[1]).toMatchObject({ status: "approved", comment: "Within budget", decidedBy: { name: "Anita Rao" } });
  });

  it("a person step is decided by that person or an admin; when the step names nobody else, the admins are asked", async () => {
    await admin
      .put("/api/v1/approval-workflows/boq")
      .send({ steps: [{ name: "Commercial head", approver: { kind: "person", identityId: adminId }, minAmount: null }] })
      .expect(200);
    await addItem("Entrance arch", 1, 450000);
    const req = (await submit().expect(201)).body as Request;
    expect(req.steps[0]).toMatchObject({ approver: { kind: "person", identityId: adminId, name: "Anita Rao" } });
    expect((await decide(pm, req.id, "approve").expect(403)).body.message).toBe("Only the named approver or an admin can decide this step.");
    await decide(admin, req.id, "approve").expect(200);

    await admin
      .put("/api/v1/approval-workflows/boq")
      .send({ steps: [{ name: "Self", approver: { kind: "person", identityId: qsId }, minAmount: null }] })
      .expect(200);
    await addItem("Bollards", 20, 3500);
    // The step names only the submitter, so the admins are asked instead: an admin may decide every step.
    const self = (await submit(qs).expect(201)).body as Request;
    const selfView = (await qs.get(`/api/v1/approvals/${self.id}`).expect(200)).body as { waitingOn: { id: string }[] };
    expect(selfView.waitingOn.map((w) => w.id)).toEqual([adminId]);
    expect((await myOpenTasks(admin)).some((t) => t.entityId === self.id)).toBe(true);
    await decide(admin, self.id, "approve").expect(200);

    // A named person must be able to open the project: take qs off the road project, and the admins are asked.
    const road = (await db.query(`select id from projects where code = 'SH17-W'`)).rows[0].id;
    const qsMembership = `(select m.id from memberships m join identities i on i.id = m.identity_id where i.email = 'qs@navkar.demo')`;
    await db.query(`delete from project_members where project_id = $1 and membership_id = ${qsMembership}`, [road]);
    const onRoad = await addItem("Kerb stones", 100, 400, road);
    const notMember = (await pm.post(`/api/v1/projects/${road}/boq/submit`).send({}).expect(201)).body as Request;
    expect(((await pm.get(`/api/v1/approvals/${notMember.id}`).expect(200)).body as { waitingOn: { id: string }[] }).waitingOn.map((w) => w.id)).toEqual([adminId]);
    await decide(admin, notMember.id, "reject", "Not needed").expect(200);
    await pm.delete(`/api/v1/projects/${road}/boq/items/${onRoad.id}`).expect(204);
    await db.query(`insert into project_members (project_id, membership_id, tenant_id) select $1, m.id, m.tenant_id from memberships m where m.id = ${qsMembership}`, [road]);

    // Every workflow keeps a step for every amount, so nothing is approved without a second person.
    const thresholdOnly = await admin
      .put("/api/v1/approval-workflows/boq")
      .send({ steps: [{ name: "Director", approver: { kind: "role", role: "admin" }, minAmount: "1000000" }] })
      .expect(400);
    expect(JSON.stringify(thresholdOnly.body)).toContain("At least one step must apply to every amount");

    // Back to the default: one step by a project manager.
    const reset = await admin.delete("/api/v1/approval-workflows/boq").expect(200);
    expect(reset.body).toMatchObject({ isDefault: true, steps: [{ approver: { kind: "role", role: "project_manager" } }] });
    const workflows = (await pm.get("/api/v1/approval-workflows").expect(200)).body as { recordType: string; isDefault: boolean }[];
    expect(workflows.find((w) => w.recordType === "boq")?.isDefault).toBe(true);
    await addItem("Flag post", 1, 85000);
    const req2 = (await submit().expect(201)).body as Request;
    await decide(pm, req2.id, "approve").expect(200);
  });

  it("keeps approvals inside the tenant and the project", async () => {
    const [latest] = (await pm.get(`/api/v1/projects/${building}/approvals`).expect(200)).body as Request[];
    await other.get(`/api/v1/approvals/${latest!.id}`).expect(404);
    await decide(other, latest!.id, "approve").expect(404);
    await other.get(`/api/v1/projects/${building}/approvals`).expect(404);
    await pm.get("/api/v1/approvals/not-a-uuid").expect(404);
  });
});
