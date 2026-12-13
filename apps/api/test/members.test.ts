import { type INestApplication } from "@nestjs/common";
import bcrypt from "bcryptjs";
import { Client } from "pg";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addSystemRoles, createTestApp, loginAs } from "./helpers";

type Agent = ReturnType<typeof request.agent>;

/** Signs in with a phone code, as a person an admin added would (ADR 0016). */
async function loginByPhone(app: INestApplication, phone: string) {
  const agent = request.agent(app.getHttpServer());
  const sent = await agent.post("/api/v1/auth/otp/request").send({ phone }).expect(200);
  await agent.post("/api/v1/auth/otp/verify").send({ phone, code: sent.body.devCode }).expect(200);
  return agent;
}

/**
 * People management (shortcut 68). A company onboarded with `npm run tenant:create` has one admin and nobody else, so
 * a BOQ they submit has no one to approve it (maker-checker, ADR 0011). The admin adds a project manager to the
 * project, who signs in with a phone code and approves it.
 */
describe("people management", () => {
  let app: INestApplication;
  let db: Client;
  let tenantId: string;
  let owner: Agent;
  let ownerMembership: string;
  let projectId: string;
  let otherProject: string;

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    // The company as tenant:create leaves it: system roles, its own party and one admin with a password.
    tenantId = (await db.query(`insert into tenants (code, name) values ('solo-members', 'Solo Builders') returning id`)).rows[0].id;
    await addSystemRoles(db, tenantId);
    const party = (await db.query(`insert into parties (tenant_id, name, roles) values ($1, 'Solo Builders', '{own}') returning id`, [tenantId])).rows[0].id;
    const identity = (
      await db.query(`insert into identities (home_tenant_id, email, phone, name, password_hash) values ($1, 'owner@solo.test', '+919811100001', 'Sole Owner', $2) returning id`, [
        tenantId,
        await bcrypt.hash("solo-pass-1", 4),
      ])
    ).rows[0].id;
    ownerMembership = (await db.query(`insert into memberships (tenant_id, identity_id, party_id, role) values ($1, $2, $3, 'admin') returning id`, [tenantId, identity, party])).rows[0].id;
    owner = request.agent(app.getHttpServer());
    await owner.post("/api/v1/auth/login").send({ email: "owner@solo.test", password: "solo-pass-1" }).expect(200);
    projectId = (await owner.post("/api/v1/projects").send({ code: "SOLO-1", name: "Solo Tower", vertical: "building" }).expect(201)).body.id;
    otherProject = (await owner.post("/api/v1/projects").send({ code: "SOLO-2", name: "Solo Annexe", vertical: "building" }).expect(201)).body.id;
  });

  afterAll(async () => {
    await db.end();
    await app.close();
  });

  const members = async (agent: Agent = owner) => (await agent.get("/api/v1/members").expect(200)).body as { id: string; name: string; phone: string; role: string; active: boolean; projectIds: string[] }[];

  describe("the first approver of a company with one admin", () => {
    let pm: Agent;
    let pmMembership: string;
    let requestId: string;

    it("refuses the admin's own BOQ submission until someone else can approve it", async () => {
      await owner.post(`/api/v1/projects/${projectId}/boq/items`).send({ name: "Excavation", unit: "m3", quantity: 120, rate: 450 }).expect(201);
      const refused = await owner.post(`/api/v1/projects/${projectId}/boq/submit`).send({}).expect(409);
      expect(refused.body.message).toMatch(/No one other than you can approve/);
    });

    it("adds a project manager on the project, who signs in with a code sent to their phone", async () => {
      const added = await owner
        .post("/api/v1/members")
        .send({ name: "Priya Menon", phone: "098111 00002", email: "Priya@Solo.test ", role: "project_manager", projectIds: [projectId] })
        .expect(201);
      expect(added.body).toMatchObject({ name: "Priya Menon", phone: "+919811100002", email: "priya@solo.test", role: "project_manager", active: true, projectIds: [projectId] });
      pmMembership = added.body.id;
      pm = await loginByPhone(app, "+919811100002");
      const me = (await pm.get("/api/v1/auth/me").expect(200)).body;
      expect(me).toMatchObject({ identity: { name: "Priya Menon" }, tenant: { code: "solo-members" }, role: "project_manager" });
      // They see the project they were added to, and not the other one.
      const visible = ((await pm.get("/api/v1/projects").expect(200)).body as { id: string }[]).map((p) => p.id);
      expect(visible).toEqual([projectId]);
      const audit = await db.query(`select after from audit_log where tenant_id = $1 and action = 'add_member' and entity_id = $2`, [tenantId, pmMembership]);
      expect(audit.rows[0].after).toMatchObject({ role: "project_manager", projectIds: [projectId] });
    });

    it("then lets the admin submit, shows whom it waits for, and the new project manager approves", async () => {
      requestId = (await owner.post(`/api/v1/projects/${projectId}/boq/submit`).send({}).expect(201)).body.id;
      const seen = (await owner.get(`/api/v1/approvals/${requestId}`).expect(200)).body;
      expect(seen).toMatchObject({ canDecide: false, cannotDecideReason: "You submitted this request, so someone else must decide it.", waitingOn: [{ name: "Priya Menon" }] });
      const tasks = (await pm.get("/api/v1/tasks?scope=mine&status=open").expect(200)).body as { title: string }[];
      expect(tasks.map((t) => t.title)).toEqual([expect.stringMatching(/^Approve: .*Solo Tower/)]);
      const done = (await pm.post(`/api/v1/approvals/${requestId}/decision`).send({ action: "approve" }).expect(200)).body;
      expect(done).toMatchObject({ status: "approved", waitingOn: [] });
    });

    it("moves a member between projects, and takes them off a project", async () => {
      expect((await owner.put(`/api/v1/members/${pmMembership}/projects`).send({ projectIds: [projectId, otherProject] }).expect(200)).body.projectIds.sort()).toEqual(
        [projectId, otherProject].sort(),
      );
      expect(((await pm.get("/api/v1/projects").expect(200)).body as unknown[]).length).toBe(2);
      expect((await owner.put(`/api/v1/members/${pmMembership}/projects`).send({ projectIds: [otherProject] }).expect(200)).body.projectIds).toEqual([otherProject]);
      await pm.get(`/api/v1/projects/${projectId}`).expect(403);
    });

    it("deactivates a member, who is refused at once and is no approver, and reactivates them", async () => {
      await owner.put(`/api/v1/members/${pmMembership}/active`).send({ active: false }).expect(200);
      await pm.get("/api/v1/auth/me").expect(401);
      await owner.post(`/api/v1/projects/${otherProject}/boq/items`).send({ name: "Piling", unit: "m", quantity: 40, rate: 2000 }).expect(201);
      expect((await owner.post(`/api/v1/projects/${otherProject}/boq/submit`).send({}).expect(409)).body.message).toMatch(/No one other than you/);
      expect((await members()).find((m) => m.id === pmMembership)).toMatchObject({ active: false });

      await owner.put(`/api/v1/members/${pmMembership}/active`).send({ active: true }).expect(200);
      pm = await loginByPhone(app, "+919811100002");
      await pm.get("/api/v1/auth/me").expect(200);
    });
  });

  describe("rules", () => {
    it("refuses a phone or email someone in the company already has, naming them", async () => {
      const phone = await owner.post("/api/v1/members").send({ name: "Copy", phone: "+91 98111 00002", email: "new@solo.test", role: "site_engineer" }).expect(409);
      expect(phone.body.message).toBe("Priya Menon already has this phone number.");
      const email = await owner.post("/api/v1/members").send({ name: "Copy", phone: "+919811100009", email: "PRIYA@solo.test", role: "site_engineer" }).expect(409);
      expect(email.body.message).toBe("Priya Menon already has this email.");
    });

    it("validates the phone, the email, the role and the projects", async () => {
      const body = { name: "Ravi", phone: "+919811100010", email: "ravi@solo.test", role: "site_engineer", projectIds: [] as string[] };
      expect((await owner.post("/api/v1/members").send({ ...body, phone: "12345" }).expect(400)).body.issues).toEqual([{ path: "phone", message: expect.stringMatching(/not a phone number/) }]);
      expect((await owner.post("/api/v1/members").send({ ...body, email: "ravi" }).expect(400)).body.issues).toEqual([{ path: "email", message: "This is not an email address" }]);
      expect((await owner.post("/api/v1/members").send({ ...body, role: "no_such_role" }).expect(400)).body.message).toMatch(/role does not exist/);
      // A project of another company.
      const navkarProject = (await db.query(`select id from projects where code = 'WFR-01'`)).rows[0].id;
      expect((await owner.post("/api/v1/members").send({ ...body, projectIds: [navkarProject] }).expect(400)).body.message).toMatch(/does not exist/);
      expect((await members()).some((m) => m.name === "Ravi")).toBe(false);
    });

    it("keeps the last admin: nobody deactivates themselves, and an admin is deactivated only while another is active", async () => {
      expect((await owner.put(`/api/v1/members/${ownerMembership}/active`).send({ active: false }).expect(403)).body.message).toMatch(/Nobody deactivates themselves/);
      const second = (await owner.post("/api/v1/members").send({ name: "Second Admin", phone: "+919811100003", email: "second@solo.test", role: "admin" }).expect(201)).body;
      const secondAgent = await loginByPhone(app, "+919811100003");
      await secondAgent.put(`/api/v1/members/${ownerMembership}/active`).send({ active: false }).expect(200);
      expect((await owner.get("/api/v1/auth/me")).status).toBe(401);
      expect((await secondAgent.put(`/api/v1/members/${second.id}/active`).send({ active: false }).expect(403)).body.message).toMatch(/themselves/);
      await secondAgent.put(`/api/v1/members/${ownerMembership}/active`).send({ active: true }).expect(200);
      await owner.post("/api/v1/auth/login").send({ email: "owner@solo.test", password: "solo-pass-1" }).expect(200);
      await owner.put(`/api/v1/members/${second.id}/active`).send({ active: false }).expect(200);
    });

    it("lets a user manager who is not an admin add people only within their own access, on their own projects", async () => {
      // A custom role that manages users and sees only its own projects, like a project manager.
      const pmRole = (await owner.get("/api/v1/roles/project_manager").expect(200)).body;
      const hr = (
        await owner
          .post("/api/v1/roles")
          .send({ name: "Site HR", allProjects: false, permissions: { ...pmRole.permissions, users: ["view", "create", "edit"] }, fields: pmRole.fields })
          .expect(201)
      ).body;
      const manager = (await owner.post("/api/v1/members").send({ name: "Hari", phone: "+919811100004", email: "hari@solo.test", role: hr.key, projectIds: [projectId] }).expect(201)).body;
      const hari = await loginByPhone(app, "+919811100004");
      const body = { name: "Lata", phone: "+919811100005", email: "lata@solo.test", role: "site_engineer" };
      expect((await hari.post("/api/v1/members").send({ ...body, role: "admin" }).expect(403)).body.message).toMatch(/Only an admin/);
      expect((await hari.post("/api/v1/members").send({ ...body, projectIds: [otherProject] }).expect(400)).body.message).toMatch(/not a member/);
      const lata = (await hari.post("/api/v1/members").send({ ...body, projectIds: [projectId] }).expect(201)).body;
      // The admin puts Lata on a project Hari cannot see; Hari's change leaves that one alone.
      await owner.put(`/api/v1/members/${lata.id}/projects`).send({ projectIds: [projectId, otherProject] }).expect(200);
      expect((await hari.put(`/api/v1/members/${lata.id}/projects`).send({ projectIds: [] }).expect(200)).body.projectIds).toEqual([otherProject]);
      // Nor can they deactivate an admin.
      expect((await hari.put(`/api/v1/members/${ownerMembership}/active`).send({ active: false }).expect(403)).body.message).toMatch(/Only an admin/);
      expect(manager.role).toBe(hr.key);
    });

    it("is for roles with the users module, and only within the company", async () => {
      const site = await loginAs(app, "site@navkar.demo");
      await site.post("/api/v1/members").send({ name: "X", phone: "+919811100006", email: "x@solo.test", role: "site_engineer" }).expect(403);
      const navkarAdmin = await loginAs(app, "admin@navkar.demo");
      await navkarAdmin.put(`/api/v1/members/${ownerMembership}/active`).send({ active: false }).expect(404);
      await navkarAdmin.put(`/api/v1/members/${ownerMembership}/projects`).send({ projectIds: [] }).expect(404);
      expect((await members(navkarAdmin)).some((m) => m.id === ownerMembership)).toBe(false);
    });
  });
});
