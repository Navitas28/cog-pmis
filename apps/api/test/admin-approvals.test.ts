import { type INestApplication } from "@nestjs/common";
import bcrypt from "bcryptjs";
import { Client } from "pg";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addSystemRoles, createTestApp } from "./helpers";

type Agent = ReturnType<typeof request.agent>;
interface Request {
  id: string;
  status: string;
  canDecide: boolean;
  cannotDecideReason: string | null;
  waitingOn: { id: string; name: string }[];
  steps: { status: string; decidedBy: { name: string } | null }[];
}
interface TaskRow {
  id: string;
  title: string;
  entityId: string | null;
}

async function loginByPhone(app: INestApplication, phone: string) {
  const agent = request.agent(app.getHttpServer());
  const sent = await agent.post("/api/v1/auth/otp/request").send({ phone }).expect(200);
  await agent.post("/api/v1/auth/otp/verify").send({ phone, code: sent.body.devCode }).expect(200);
  return agent;
}

/**
 * An admin may decide any approval step (ADR 0011, ADR 0019): the admin role always has every action. A company with
 * one admin and one project manager runs the default workflow (one "Project manager" step): the project manager
 * submits and the admin approves, the admin submits and the project manager approves, and nobody decides their own
 * request. Approval tasks go to the people the step names; admins get them only when nobody else can decide.
 */
describe("an admin decides any approval step", () => {
  let app: INestApplication;
  let db: Client;
  let admin: Agent;
  let pm: Agent;
  let adminId: string;
  let pmId: string;
  /** One project per scenario: an approved BOQ is confirmed, and then takes new items only through a variation. */
  const projects: string[] = [];
  let projectId: string;
  let items = 0;

  const addItem = (agent: Agent) => agent.post(`/api/v1/projects/${projectId}/boq/items`).send({ name: `Item ${++items}`, unit: "m3", quantity: 10, rate: 100 }).expect(201);
  const submit = (agent: Agent) => agent.post(`/api/v1/projects/${projectId}/boq/submit`).send({});
  const useProject = (i: number) => {
    projectId = projects[i]!;
  };
  const decide = (agent: Agent, id: string, action: string, comment?: string) => agent.post(`/api/v1/approvals/${id}/decision`).send({ action, comment });
  const openTasks = async (agent: Agent) => (await agent.get("/api/v1/tasks?scope=mine&status=open").expect(200)).body as TaskRow[];
  const setWorkflow = (steps: unknown[]) => admin.put("/api/v1/approval-workflows/boq").send({ steps }).expect(200);

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    // The company as tenant:create leaves it: system roles, its own party and one admin with a password.
    const tenantId = (await db.query(`insert into tenants (code, name) values ('admin-approves', 'Admin Approves Ltd') returning id`)).rows[0].id;
    await addSystemRoles(db, tenantId);
    const party = (await db.query(`insert into parties (tenant_id, name, roles) values ($1, 'Admin Approves Ltd', '{own}') returning id`, [tenantId])).rows[0].id;
    adminId = (
      await db.query(`insert into identities (home_tenant_id, email, phone, name, password_hash) values ($1, 'director@approves.test', '+919822200001', 'Dina Director', $2) returning id`, [
        tenantId,
        await bcrypt.hash("approves-1", 4),
      ])
    ).rows[0].id;
    await db.query(`insert into memberships (tenant_id, identity_id, party_id, role) values ($1, $2, $3, 'admin')`, [tenantId, adminId, party]);
    admin = request.agent(app.getHttpServer());
    await admin.post("/api/v1/auth/login").send({ email: "director@approves.test", password: "approves-1" }).expect(200);
    for (let i = 1; i <= 6; i++) projects.push((await admin.post("/api/v1/projects").send({ code: `AA-${i}`, name: `Approval Tower ${i}`, vertical: "building" }).expect(201)).body.id);
    // The admin adds one project manager on the projects, as a customer would.
    await admin.post("/api/v1/members").send({ name: "Pavan Manager", phone: "+919822200002", email: "pavan@approves.test", role: "project_manager", projectIds: projects }).expect(201);
    pm = await loginByPhone(app, "+919822200002");
    pmId = (await db.query(`select id from identities where email = 'pavan@approves.test'`)).rows[0].id;
  });

  afterAll(async () => {
    await db.end();
    await app.close();
  });

  it("the project manager submits under the default workflow and the admin approves", async () => {
    useProject(0);
    await addItem(pm);
    const req = (await submit(pm).expect(201)).body as Request;
    expect(req.canDecide).toBe(false);
    // Nobody else holds the step's role, so the admin is the one it waits for, and gets the task.
    const seen = (await pm.get(`/api/v1/approvals/${req.id}`).expect(200)).body as Request;
    expect(seen).toMatchObject({ cannotDecideReason: "You submitted this request, so someone else must decide it.", waitingOn: [{ id: adminId, name: "Dina Director" }] });
    const task = (await openTasks(admin)).find((t) => t.entityId === req.id);
    expect(task?.title).toMatch(/^Approve: .*Approval Tower/);
    // The admin is told through the task, like any approver (ADR 0022).
    const inbox = (await admin.get("/api/v1/notifications?limit=100").expect(200)).body as { items: { kind: string; taskId: string | null }[] };
    expect(inbox.items.find((n) => n.taskId === task!.id)).toMatchObject({ kind: "task_assigned" });
    expect((await admin.get(`/api/v1/approvals/${req.id}`).expect(200)).body).toMatchObject({ canDecide: true, cannotDecideReason: null });
    // It is on the admin's Home list of approvals waiting for them.
    const waiting = (await admin.get(`/api/v1/projects/${projectId}/approvals?status=pending`).expect(200)).body as Request[];
    expect(waiting.find((w) => w.id === req.id)?.canDecide).toBe(true);
    // The project manager still cannot decide their own request.
    expect((await decide(pm, req.id, "approve").expect(403)).body.message).toMatch(/You submitted this request/);

    const done = (await decide(admin, req.id, "approve").expect(200)).body as Request;
    expect(done).toMatchObject({ status: "approved", steps: [{ status: "approved", decidedBy: { name: "Dina Director" } }] });
    expect((await openTasks(admin)).some((t) => t.entityId === req.id)).toBe(false);
  });

  it("the admin may reject or ask for changes too", async () => {
    useProject(1);
    await addItem(pm);
    const req = (await submit(pm).expect(201)).body as Request;
    expect((await decide(admin, req.id, "request_changes", "Add the drawing reference").expect(200)).body.status).toBe("changes_requested");
  });

  it("the admin submits and the project manager approves; the admin never decides their own submission", async () => {
    useProject(2);
    await addItem(admin);
    const req = (await submit(admin).expect(201)).body as Request;
    expect((await decide(admin, req.id, "approve").expect(403)).body.message).toMatch(/You submitted this request/);
    // The task goes to the project manager the step names, not to the admin.
    expect((await openTasks(pm)).some((t) => t.entityId === req.id)).toBe(true);
    expect((await admin.get(`/api/v1/approvals/${req.id}`).expect(200)).body.waitingOn).toEqual([{ id: pmId, name: "Pavan Manager" }]);
    expect((await decide(pm, req.id, "approve").expect(200)).body.status).toBe("approved");
  });

  it("a second admin does not get tasks for a step the project manager can decide, but may still decide it", async () => {
    await admin.post("/api/v1/members").send({ name: "Second Director", phone: "+919822200003", email: "second@approves.test", role: "admin" }).expect(201);
    const second = await loginByPhone(app, "+919822200003");
    useProject(3);
    await addItem(admin);
    const req = (await submit(admin).expect(201)).body as Request;
    expect((await openTasks(second)).some((t) => t.entityId === req.id)).toBe(false);
    expect((await second.get(`/api/v1/approvals/${req.id}`).expect(200)).body.canDecide).toBe(true);
    // The project manager's task closes with the second admin's decision.
    expect((await decide(second, req.id, "approve").expect(200)).body.status).toBe("approved");
    expect((await openTasks(pm)).some((t) => t.entityId === req.id)).toBe(false);
  });

  it("an admin may decide a step that names another person, so nothing is stuck when that person leaves", async () => {
    await setWorkflow([{ name: "Commercial head", approver: { kind: "person", identityId: pmId }, minAmount: null }]);
    useProject(4);
    await addItem(admin);
    const named = (await submit(admin).expect(201)).body as Request;
    expect((await decide(admin, named.id, "approve").expect(403)).body.message).toMatch(/You submitted this request/);
    expect((await decide(pm, named.id, "approve").expect(200)).body.status).toBe("approved");

    // The named project manager submits: nobody the step names can decide, so the admins get the task.
    useProject(5);
    await addItem(pm);
    const own = (await submit(pm).expect(201)).body as Request;
    expect((await openTasks(admin)).some((t) => t.entityId === own.id)).toBe(true);
    expect((await pm.get(`/api/v1/approvals/${own.id}`).expect(200)).body.waitingOn.map((w: { name: string }) => w.name)).toEqual(["Dina Director", "Second Director"]);
    expect((await decide(admin, own.id, "approve").expect(200)).body.status).toBe("approved");
    await admin.delete("/api/v1/approval-workflows/boq").expect(200);
  });
});
