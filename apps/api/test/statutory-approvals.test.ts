import { type INestApplication } from "@nestjs/common";
import { Client } from "pg";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { DEMO_STATUTORY, demoPdf } from "../src/db/seed/statutory";
import { NotificationsService } from "../src/notifications/notifications.service";
import { StatutoryService } from "../src/statutory/statutory.service";
import { StorageService } from "../src/storage/storage.service";
import { createTestApp, loginAs } from "./helpers";

type Agent = Awaited<ReturnType<typeof loginAs>>;

const put = (u: { url: string; headers: Record<string, string> }, body: Buffer) => fetch(u.url, { method: "PUT", body, headers: u.headers });

describe("statutory approvals and their verified documents (ADR 0044)", () => {
  let app: INestApplication;
  let pm: Agent;
  let site: Agent;
  let planner: Agent;
  let other: Agent;
  let projectId: string;
  const url = (p = "") => `/api/v1/projects/${projectId}/statutory-approvals${p}`;

  /** Uploads `bytes` as a document of `approvalId` and completes it. */
  async function upload(agent: Agent, approvalId: string, bytes: Buffer, opts: { fileName?: string; contentType?: string; size?: number; replacesId?: string; referenceNo?: string } = {}) {
    const r = await agent
      .post(url(`/${approvalId}/documents/uploads`))
      .send({ kind: "application", fileName: opts.fileName ?? "application.pdf", size: opts.size ?? bytes.length, contentType: opts.contentType ?? "application/pdf", replacesId: opts.replacesId ?? null, referenceNo: opts.referenceNo })
      .expect(201);
    expect(r.body.url).toMatch(/^http:\/\/localhost:9010\/pmis-files-test\//);
    expect(r.body.url).toContain(`/statutory/${approvalId}/${r.body.documentId}/upload`);
    return { id: r.body.documentId as string, upload: r.body as { url: string; headers: Record<string, string> } };
  }

  async function addApproval(name: string) {
    const r = await pm.post(url()).send({ name, authority: "Test authority", dueDate: "2027-01-31", note: "For the test" }).expect(201);
    return r.body.id as string;
  }

  beforeAll(async () => {
    app = await createTestApp();
    pm = await loginAs(app, "pm@navkar.demo");
    site = await loginAs(app, "site@navkar.demo");
    planner = await loginAs(app, "planner@navkar.demo");
    other = await loginAs(app, "owner@otherco.demo");
    const projects = (await pm.get("/api/v1/projects").expect(200)).body as { id: string; vertical: string }[];
    projectId = projects.find((p) => p.vertical === "building")!.id;
  });
  afterAll(async () => {
    await app.close();
  });

  it("lists the seeded register with document counts, to everyone on the project", async () => {
    const list = (await planner.get(url()).expect(200)).body as { name: string; status: string; documents: Record<string, number> }[];
    expect(list.map((a) => a.name).slice(0, 3)).toEqual(["Building plan sanction", "Fire NOC", "Environmental consent"]);
    expect(list.find((a) => a.name === "Fire NOC")).toMatchObject({ status: "in_review", documents: { submitted: 1, verified: 1, rejected: 0 } });
    // Another company sees nothing of it.
    await other.get(url()).expect(404);
  });

  it("adds, edits and deletes approvals with the module's actions", async () => {
    const id = await addApproval("Lift licence");
    await pm.post(url()).send({ name: "lift LICENCE", authority: "Lift inspectorate" }).expect(409);
    const edited = await site.patch(url(`/${id}`)).send({ status: "submitted", referenceNo: "LIFT/42" }).expect(200);
    expect(edited.body).toMatchObject({ name: "Lift licence", status: "submitted", referenceNo: "LIFT/42", dueDate: "2027-01-31" });
    await site.patch(url(`/${id}`)).send({}).expect(400);
    await site.patch(url(`/${id}`)).send({ status: "granted" }).expect(400);
    // The planning engineer only views; the site engineer cannot delete.
    await planner.post(url()).send({ name: "Hoarding permit", authority: "City" }).expect(403);
    await planner.patch(url(`/${id}`)).send({ status: "approved" }).expect(403);
    await site.delete(url(`/${id}`)).expect(403);
    await other.patch(url(`/${id}`)).send({ status: "approved" }).expect(404);
    await pm.delete(url(`/${id}`)).expect(204);
    await pm.patch(url(`/${id}`)).send({ status: "approved" }).expect(404);
  });

  it("uploads, checks the bytes, and lets a second person verify; never the uploader", async () => {
    const approvalId = await addApproval("Hoarding permit");
    const pdf = demoPdf("Hoarding permit application");
    const { id, upload: u } = await upload(site, approvalId, pdf, { referenceNo: " INW/2026/77 " });
    // Hidden until completed.
    expect((await pm.get(url(`/${approvalId}/documents`)).expect(200)).body).toEqual([]);
    expect((await put(u, pdf)).status).toBe(200);
    // Only the uploader submits their upload.
    await pm.post(url(`/documents/${id}/complete`)).expect(403);
    const done = await site.post(url(`/documents/${id}/complete`)).expect(200);
    expect(done.body).toMatchObject({ id, status: "submitted", referenceNo: "INW/2026/77", contentType: "application/pdf", uploadedBy: { name: "Ravi Kumar" }, reviewedBy: null });
    // Completing again is harmless.
    await site.post(url(`/documents/${id}/complete`)).expect(200);
    // The upload was copied to the document's own key and is gone from where the browser put it.
    const storage = app.get(StorageService);
    const uploadKey = u.url.split("/pmis-files-test/")[1]!.split("?")[0]!;
    expect(await storage.head(uploadKey)).toBeNull();

    await site.post(url(`/documents/${id}/verify`)).send({}).expect(403);
    await planner.post(url(`/documents/${id}/verify`)).send({}).expect(403);
    const verified = await pm.post(url(`/documents/${id}/verify`)).send({ comment: "Checked against the drawings" }).expect(200);
    expect(verified.body).toMatchObject({ status: "verified", reviewedBy: { name: "Vikram Shetty" }, reviewComment: "Checked against the drawings" });
    expect(verified.body.reviewedAt).toBeTruthy();
    await pm.post(url(`/documents/${id}/reject`)).send({ comment: "Too late" }).expect(409);

    // The upload link is still valid, but writing through it again cannot change the verified file.
    const forged = Buffer.from(pdf);
    forged.write("FORGED", pdf.length - 20, "latin1");
    expect((await put(u, forged)).status).toBe(200);
    // Everyone on the project opens it through a short-lived link.
    const file = await planner.get(url(`/documents/${id}/file?download=1`)).expect(302);
    const bytes = Buffer.from(await (await fetch(file.headers.location!)).arrayBuffer());
    expect(bytes.equals(pdf)).toBe(true);
    await other.get(url(`/documents/${id}/file`)).expect(404);

    // Verified documents are evidence: neither they nor their approval can be deleted.
    await site.delete(url(`/documents/${id}`)).expect(409);
    await pm.delete(url(`/documents/${id}`)).expect(409);
    await pm.delete(url(`/${approvalId}`)).expect(409);
    const list = (await pm.get(url()).expect(200)).body as { id: string; documents: Record<string, number> }[];
    expect(list.find((a) => a.id === approvalId)!.documents).toEqual({ submitted: 0, verified: 1, rejected: 0 });
  });

  it("rejects with a reason, and takes a replacement for a rejected document", async () => {
    const approvalId = await addApproval("Labour licence");
    const pdf = demoPdf("Labour licence form");
    const first = await upload(pm, approvalId, pdf);
    await put(first.upload, pdf);
    await pm.post(url(`/documents/${first.id}/complete`)).expect(200);
    await site.post(url(`/documents/${first.id}/reject`)).send({}).expect(400);
    await site.post(url(`/documents/${first.id}/reject`)).send({ comment: "  " }).expect(400);
    const rejected = await site.post(url(`/documents/${first.id}/reject`)).send({ comment: "Unsigned form" }).expect(200);
    expect(rejected.body).toMatchObject({ status: "rejected", reviewedBy: { name: "Ravi Kumar" }, reviewComment: "Unsigned form" });

    const second = await upload(pm, approvalId, pdf, { replacesId: first.id, fileName: "labour licence signed.pdf" });
    await put(second.upload, pdf);
    const done = await pm.post(url(`/documents/${second.id}/complete`)).expect(200);
    expect(done.body).toMatchObject({ status: "submitted", replacesId: first.id, referenceNo: null });
    // The rejected document is settled by its replacement: it shows the link, leaves the counts, and is not replaced twice.
    const byId = new Map(((await site.get(url(`/${approvalId}/documents`)).expect(200)).body as { id: string; replacedBy: unknown }[]).map((d) => [d.id, d]));
    expect(byId.get(first.id)!.replacedBy).toEqual({ id: second.id, fileName: "labour licence signed.pdf" });
    expect(byId.get(second.id)!.replacedBy).toBeNull();
    const counts = ((await pm.get(url()).expect(200)).body as { id: string; documents: Record<string, number> }[]).find((a) => a.id === approvalId)!.documents;
    expect(counts).toEqual({ submitted: 1, verified: 0, rejected: 0 });
    await pm
      .post(url(`/${approvalId}/documents/uploads`))
      .send({ kind: "application", fileName: "again.pdf", size: 10, contentType: "application/pdf", replacesId: first.id })
      .expect(409);
    // Only a rejected document is replaced.
    await pm
      .post(url(`/${approvalId}/documents/uploads`))
      .send({ kind: "application", fileName: "x.pdf", size: 10, contentType: "application/pdf", replacesId: second.id })
      .expect(400);

    const docs = (await site.get(url(`/${approvalId}/documents`)).expect(200)).body as { id: string; status: string }[];
    expect(docs.map((d) => d.status).sort()).toEqual(["rejected", "submitted"]);
    // An unverified document: the uploader may delete it; anyone else needs delete on the module.
    await site.delete(url(`/documents/${second.id}`)).expect(403);
    await pm.delete(url(`/documents/${second.id}`)).expect(204);
    await site.get(url(`/documents/${second.id}/file`)).expect(404);
    // With no verified documents the approval goes, with its files.
    await pm.delete(url(`/${approvalId}`)).expect(204);
    const storage = app.get(StorageService);
    expect(await storage.head(`${first.upload.url.split("/pmis-files-test/")[1]!.split("?")[0]}`)).toBeNull();
  });

  it("refuses files that are not what they claim, and removes their bytes", async () => {
    const approvalId = await addApproval("Road cutting permission");
    const fake = Buffer.from("<html><script>alert(1)</script></html>".padEnd(200, " "));
    const a = await upload(site, approvalId, fake, { fileName: "letter.pdf" });
    await put(a.upload, fake);
    const r = await site.post(url(`/documents/${a.id}/complete`)).expect(400);
    expect(r.body.message).toMatch(/not a PDF, JPEG, PNG or WebP file/);
    await site.post(url(`/documents/${a.id}/complete`)).expect(404);

    // A real PDF announced as a JPEG.
    const pdf = demoPdf("Mislabelled");
    const b = await upload(site, approvalId, pdf, { fileName: "photo.jpg", contentType: "image/jpeg" });
    await put(b.upload, pdf);
    expect((await site.post(url(`/documents/${b.id}/complete`)).expect(400)).body.message).toMatch(/do not match its type/);

    // Never uploaded.
    const c = await upload(site, approvalId, pdf);
    expect((await site.post(url(`/documents/${c.id}/complete`)).expect(400)).body.message).toMatch(/did not finish/);

    // Types and sizes outside the rules are refused before any link is signed.
    await site
      .post(url(`/${approvalId}/documents/uploads`))
      .send({ kind: "application", fileName: "a.docx", size: 100, contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" })
      .expect(400);
    await site
      .post(url(`/${approvalId}/documents/uploads`))
      .send({ kind: "application", fileName: "a.pdf", size: 26 * 1024 * 1024, contentType: "application/pdf" })
      .expect(400);
    await planner
      .post(url(`/${approvalId}/documents/uploads`))
      .send({ kind: "application", fileName: "a.pdf", size: 100, contentType: "application/pdf" })
      .expect(403);
    expect((await site.get(url(`/${approvalId}/documents`)).expect(200)).body).toEqual([]);
  });

  it("sweeps uploads that were never completed", async () => {
    const approvalId = await addApproval("Borewell permission");
    const pdf = demoPdf("Borewell");
    const { id, upload: u } = await upload(site, approvalId, pdf);
    await put(u, pdf);
    const svc = app.get(StatutoryService);
    expect(await svc.sweepUploading(new Date(Date.now() + 1000))).toBeGreaterThanOrEqual(1);
    await site.post(url(`/documents/${id}/complete`)).expect(404);
    expect(await app.get(StorageService).head(u.url.split("/pmis-files-test/")[1]!.split("?")[0]!)).toBeNull();
  });
  describe("notifications", () => {
    type Note = { kind: string; entityType: string | null; entityId: string | null; read: boolean; title: string; body: string | null };
    const notes = async (agent: Agent, entityId: string) => ((await agent.get("/api/v1/notifications?limit=100").expect(200)).body.items as Note[]).filter((n) => n.entityId === entityId);

    /** Uploads and submits a document as `agent`; returns its id. */
    async function submitted(agent: Agent, approvalId: string, name: string) {
      const pdf = demoPdf(name);
      const { id, upload: u } = await upload(agent, approvalId, pdf, { fileName: `${name}.pdf`, referenceNo: "INW/9" });
      await put(u, pdf);
      await agent.post(url(`/documents/${id}/complete`)).expect(200);
      return id;
    }

    it("tells reviewers of a submitted document, and takes the notification back when it is deleted", async () => {
      const approvalId = await addApproval("Signage permit");
      const id = await submitted(site, approvalId, "Signage application");
      const [note] = await notes(pm, id);
      expect(note).toMatchObject({ kind: "statutory_document_submitted", entityType: "statutory_document", read: false });
      expect(note!.title).toContain("Signage application.pdf for Signage permit");
      expect(note!.body).toContain("Ref INW/9");
      // Never the uploader, and not a view-only role.
      expect(await notes(site, id)).toEqual([]);
      expect(await notes(planner, id)).toEqual([]);

      await site.delete(url(`/documents/${id}`)).expect(204);
      expect(await notes(pm, id)).toEqual([]);
    });

    it("tells the uploader of a rejection or a verification, and marks the reviewers' notifications read", async () => {
      const approvalId = await addApproval("Road cutting permit");
      const rejected = await submitted(site, approvalId, "Road cutting form");
      await pm.post(url(`/documents/${rejected}/reject`)).send({ comment: "Unsigned" }).expect(200);
      expect(await notes(site, rejected)).toEqual([expect.objectContaining({ kind: "statutory_document_reviewed", body: "Unsigned", read: false })]);
      expect((await notes(site, rejected))[0]!.title).toMatch(/rejected Road cutting form\.pdf \(Road cutting permit\)/);
      expect(await notes(pm, rejected)).toEqual([expect.objectContaining({ kind: "statutory_document_submitted", read: true })]);

      const verified = await submitted(site, approvalId, "Road cutting form signed");
      await pm.post(url(`/documents/${verified}/verify`)).send({}).expect(200);
      expect(await notes(site, verified)).toEqual([expect.objectContaining({ kind: "statutory_document_reviewed" })]);
      expect((await notes(site, verified))[0]!.title).toMatch(/verified/);
      // The reviewer is not told of their own decision.
      expect((await notes(pm, verified)).map((n) => n.kind)).toEqual(["statutory_document_submitted"]);

      // A document opens through its own link, to everyone on the project and nobody else.
      expect((await planner.get(url(`/documents/${verified}`)).expect(200)).body).toMatchObject({ id: verified, approvalId, status: "verified" });
      await other.get(url(`/documents/${verified}`)).expect(404);
    });

    it("tells everyone on the project once when an approval is granted, but not the person who set it", async () => {
      const approvalId = await addApproval("Sewer connection");
      await pm.patch(url(`/${approvalId}`)).send({ status: "approved", referenceNo: "SEW/1", validUntil: "2030-12-31" }).expect(200);
      const [toSite] = await notes(site, approvalId);
      expect(toSite).toMatchObject({ kind: "statutory_approved", entityType: "statutory_approval", title: "Sewer connection approved by Test authority" });
      expect(toSite!.body).toContain("Ref SEW/1");
      expect(await notes(planner, approvalId)).toHaveLength(1);
      expect(await notes(pm, approvalId)).toEqual([]);
      // Saving it again as approved is no news.
      await pm.patch(url(`/${approvalId}`)).send({ status: "approved", note: "Connection made" }).expect(200);
      expect(await notes(site, approvalId)).toHaveLength(1);
    });

    it("forgets the notifications of an approval and its documents when the approval is deleted", async () => {
      const approvalId = await addApproval("Hoarding renewal");
      const id = await submitted(site, approvalId, "Hoarding renewal form");
      await pm.patch(url(`/${approvalId}`)).send({ status: "approved" }).expect(200);
      expect(await notes(pm, id)).toHaveLength(1);
      expect(await notes(site, approvalId)).toHaveLength(1);
      await pm.delete(url(`/${approvalId}`)).expect(204);
      expect(await notes(pm, id)).toEqual([]);
      expect(await notes(site, approvalId)).toEqual([]);
    });
  });

  describe("status follows the documents", () => {
    const status = async (approvalId: string) => ((await pm.get(url()).expect(200)).body as { id: string; status: string }[]).find((a) => a.id === approvalId)!.status;
    async function sent(approvalId: string, name: string) {
      const pdf = demoPdf(name);
      const { id, upload: u } = await upload(site, approvalId, pdf, { fileName: `${name}.pdf` });
      await put(u, pdf);
      await site.post(url(`/documents/${id}/complete`)).expect(200);
      return id;
    }

    it("is not submitted without documents, submitted with one, in review once one is decided", async () => {
      const approvalId = await addApproval("Water connection");
      expect(await status(approvalId)).toBe("not_submitted");
      const first = await sent(approvalId, "Water form");
      expect(await status(approvalId)).toBe("submitted");
      await pm.post(url(`/documents/${first}/reject`)).send({ comment: "Wrong page" }).expect(200);
      expect(await status(approvalId)).toBe("in_review");
      // A new document is sent in again; deciding it puts the approval back in review.
      const second = await sent(approvalId, "Water form again");
      expect(await status(approvalId)).toBe("submitted");
      await pm.post(url(`/documents/${second}/verify`)).send({}).expect(200);
      expect(await status(approvalId)).toBe("in_review");
      // The changes are in the audit log as automatic, by the person whose action caused them.
      const db = new Client({ connectionString: process.env.DATABASE_URL });
      await db.connect();
      try {
        const rows = (await db.query(`select a.after->>'status' as status, a.source, i.email from audit_log a join identities i on i.id = a.actor_id where a.entity_id = $1 and a.source = 'auto' order by a.at`, [approvalId])).rows;
        expect(rows).toEqual([
          { status: "submitted", source: "auto", email: "site@navkar.demo" },
          { status: "in_review", source: "auto", email: "pm@navkar.demo" },
          { status: "submitted", source: "auto", email: "site@navkar.demo" },
          { status: "in_review", source: "auto", email: "pm@navkar.demo" },
        ]);
      } finally {
        await db.end();
      }
    });

    it("never undoes approved, and goes back to not submitted when its only document is deleted", async () => {
      const approvalId = await addApproval("Tree cutting permit");
      const doc = await sent(approvalId, "Tree form");
      await site.delete(url(`/documents/${doc}`)).expect(204);
      expect(await status(approvalId)).toBe("not_submitted");

      await pm.patch(url(`/${approvalId}`)).send({ status: "approved" }).expect(200);
      const late = await sent(approvalId, "Tree form late");
      await pm.post(url(`/documents/${late}/verify`)).send({}).expect(200);
      expect(await status(approvalId)).toBe("approved");
    });
  });

  describe("review fixes", () => {
    let db: Client;
    beforeAll(async () => {
      db = new Client({ connectionString: process.env.DATABASE_URL });
      await db.connect();
    });
    afterAll(async () => {
      await db.end();
    });

    /** A new member of the demo company with a role made for the test, on `onProject`, signed in by phone code. */
    async function memberWithRole(key: string, permissions: Record<string, string[]>, onProject: string) {
      const tenant = (await db.query(`select id from tenants where code = 'navkar'`)).rows[0].id;
      await db.query(`insert into roles (tenant_id, key, name, permissions, fields) values ($1, $2, $2, $3, '[]') on conflict (tenant_id, key) do update set permissions = excluded.permissions`, [tenant, key, JSON.stringify(permissions)]);
      const phone = `+9191${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`;
      const identity = (await db.query(`insert into identities (home_tenant_id, email, phone, name) values ($1, $2, $3, 'Statutory tester') returning id`, [tenant, `${phone.slice(1)}@navkar.test`, phone])).rows[0].id;
      const membership = (await db.query(`insert into memberships (tenant_id, identity_id, role) values ($1, $2, $3) returning id`, [tenant, identity, key])).rows[0].id;
      await db.query(`insert into project_members (project_id, membership_id, tenant_id) values ($1, $2, $3)`, [onProject, membership, tenant]);
      const agent = request.agent(app.getHttpServer());
      const sent = await agent.post("/api/v1/auth/otp/request").send({ phone }).expect(200);
      await agent.post("/api/v1/auth/otp/verify").send({ phone, code: sent.body.devCode }).expect(200);
      return agent;
    }
    const notesAbout = async (agent: Agent, entityId: string) => ((await agent.get("/api/v1/notifications?limit=100").expect(200)).body.items as { entityId: string | null; kind: string }[]).filter((n) => n.entityId === entityId);
    async function sentBy(agent: Agent, approvalId: string, name: string, base = url) {
      const pdf = demoPdf(name);
      const r = await agent.post(base(`/${approvalId}/documents/uploads`)).send({ kind: "application", fileName: `${name}.pdf`, size: pdf.length, contentType: "application/pdf" }).expect(201);
      await put(r.body, pdf);
      return r.body.documentId as string;
    }

    it("tells the admins when the uploader is the only one on the project who may verify", async () => {
      const admin = await loginAs(app, "admin@navkar.demo");
      const soloProject = (await admin.post("/api/v1/projects").send({ code: `SA-${Date.now() % 100000}`, name: "Solo statutory", vertical: "building" }).expect(201)).body.id as string;
      const solo = await memberWithRole("statutory_solo", { statutory: ["view", "create", "edit", "approve", "reject"] }, soloProject);
      const soloUrl = (p = "") => `/api/v1/projects/${soloProject}/statutory-approvals${p}`;
      const approvalId = (await solo.post(soloUrl()).send({ name: "Solo NOC", authority: "City" }).expect(201)).body.id as string;
      const id = await sentBy(solo, approvalId, "Solo form", soloUrl);
      await solo.post(soloUrl(`/documents/${id}/complete`)).expect(200);
      expect((await notesAbout(admin, id)).map((n) => n.kind)).toEqual(["statutory_document_submitted"]);
      expect(await notesAbout(solo, id)).toEqual([]);
    });

    it("tells the project when an approval is added already approved", async () => {
      const r = await pm.post(url()).send({ name: "Old lift licence", authority: "Lift inspectorate", status: "approved", referenceNo: "LIFT/1" }).expect(201);
      expect((await notesAbout(site, r.body.id)).map((n) => n.kind)).toEqual(["statutory_approved"]);
      expect(await notesAbout(pm, r.body.id)).toEqual([]);
    });

    it("lets a role with delete but not create remove another person's unverified document", async () => {
      const cleaner = await memberWithRole("statutory_cleaner", { statutory: ["view", "delete"] }, projectId);
      const approvalId = await addApproval("Scaffolding permit");
      const id = await sentBy(site, approvalId, "Scaffolding form");
      await site.post(url(`/documents/${id}/complete`)).expect(200);
      await cleaner.post(url(`/${approvalId}/documents/uploads`)).send({ kind: "application", fileName: "x.pdf", size: 10, contentType: "application/pdf" }).expect(403);
      // A view-only role deletes nothing.
      await planner.delete(url(`/documents/${id}`)).expect(403);
      await cleaner.delete(url(`/documents/${id}`)).expect(204);
    });

    it("submits a document once when completing twice at the same time", async () => {
      const approvalId = await addApproval("Hoarding licence");
      const id = await sentBy(site, approvalId, "Hoarding licence form");
      const [a, b] = await Promise.all([site.post(url(`/documents/${id}/complete`)), site.post(url(`/documents/${id}/complete`))]);
      expect([a.status, b.status]).toEqual([200, 200]);
      const submits = (await db.query(`select count(*)::int as n from audit_log where entity_id = $1 and action = 'submit_statutory_document'`, [id])).rows[0].n;
      expect(submits).toBe(1);
      expect(await notesAbout(pm, id)).toHaveLength(1);
    });

    it("sweeps only uploads still unfinished", async () => {
      const approvalId = await addApproval("Water tanker licence");
      const id = await sentBy(site, approvalId, "Tanker form");
      await site.post(url(`/documents/${id}/complete`)).expect(200);
      await app.get(StatutoryService).sweepUploading(new Date(Date.now() + 1000));
      await planner.get(url(`/documents/${id}`)).expect(200);
      await planner.get(url(`/documents/${id}/file`)).expect(302);
    });

    const status = async (approvalId: string) => ((await pm.get(url()).expect(200)).body as { id: string; status: string }[]).find((a) => a.id === approvalId)!.status;
    const keyOf = (u: { url: string }) => u.url.split("/pmis-files-test/")[1]!.split("?")[0]!;

    it("goes back to not submitted when its only, rejected, document is deleted", async () => {
      const approvalId = await addApproval("Drain connection");
      const id = await sentBy(site, approvalId, "Drain form");
      await site.post(url(`/documents/${id}/complete`)).expect(200);
      await pm.post(url(`/documents/${id}/reject`)).send({ comment: "Wrong drawing" }).expect(200);
      expect(await status(approvalId)).toBe("in_review");
      await site.delete(url(`/documents/${id}`)).expect(204);
      expect(await status(approvalId)).toBe("not_submitted");
    });

    it("keeps the upload when completing fails partway, so a retry still submits it", async () => {
      const approvalId = await addApproval("Hoarding extension");
      const pdf = demoPdf("Hoarding extension form");
      const { id, upload: u } = await upload(site, approvalId, pdf, { fileName: "extension.pdf" });
      await put(u, pdf);
      const storage = app.get(StorageService);
      const spy = vi.spyOn(app.get(NotificationsService), "notify").mockRejectedValueOnce(new Error("connection lost"));
      try {
        await site.post(url(`/documents/${id}/complete`)).expect(500);
      } finally {
        spy.mockRestore();
      }
      expect(await storage.head(keyOf(u))).not.toBeNull();
      const done = await site.post(url(`/documents/${id}/complete`)).expect(200);
      expect(done.body).toMatchObject({ id, status: "submitted" });
      expect(await storage.head(keyOf(u))).toBeNull();
      await pm.get(url(`/documents/${id}/file`)).expect(302);
    });

    it("submits only one of two replacements of the same document started at once", async () => {
      const approvalId = await addApproval("Compound wall permit");
      const id = await sentBy(site, approvalId, "Compound wall form");
      await site.post(url(`/documents/${id}/complete`)).expect(200);
      await pm.post(url(`/documents/${id}/reject`)).send({ comment: "Unsigned" }).expect(200);
      const pdfA = demoPdf("Compound wall form signed");
      const pdfB = demoPdf("Compound wall form signed again");
      const a = await upload(site, approvalId, pdfA, { fileName: "signed.pdf", replacesId: id });
      const b = await upload(site, approvalId, pdfB, { fileName: "signed-again.pdf", replacesId: id });
      await put(a.upload, pdfA);
      await put(b.upload, pdfB);
      await site.post(url(`/documents/${a.id}/complete`)).expect(200);
      const r = await site.post(url(`/documents/${b.id}/complete`)).expect(409);
      expect(r.body.message).toMatch(/already replaced by signed\.pdf/);
      const docs = (await pm.get(url(`/${approvalId}/documents`)).expect(200)).body as { id: string; replacedBy: { fileName: string } | null }[];
      expect(docs.map((d) => d.id).sort()).toEqual([id, a.id].sort());
      expect(docs.find((d) => d.id === id)!.replacedBy).toMatchObject({ fileName: "signed.pdf" });
      expect(await app.get(StorageService).head(keyOf(b.upload))).toBeNull();
    });

    it("tells the project once when two people approve at the same time", async () => {
      const approvalId = await addApproval("Rooftop solar approval");
      const [x, y] = await Promise.all([pm.patch(url(`/${approvalId}`)).send({ status: "approved" }), site.patch(url(`/${approvalId}`)).send({ status: "approved" })]);
      expect([x.status, y.status]).toEqual([200, 200]);
      expect(await notesAbout(planner, approvalId)).toHaveLength(1);
      const fresh = (await db.query(`select count(*)::int as n from audit_log where entity_id = $1 and action = 'update_statutory_approval' and before->>'status' <> 'approved'`, [approvalId])).rows[0].n;
      expect(fresh).toBe(1);
    });

    async function sentDoc(approvalId: string, name: string, kind = "application") {
      const pdf = demoPdf(name);
      const r = await site.post(url(`/${approvalId}/documents/uploads`)).send({ kind, fileName: `${name}.pdf`, size: pdf.length, contentType: "application/pdf" }).expect(201);
      await put(r.body, pdf);
      await site.post(url(`/documents/${r.body.documentId}/complete`)).expect(200);
      return r.body.documentId as string;
    }

    it("goes back to not submitted when its last two documents are deleted at the same time", async () => {
      const approvalId = await addApproval("Batching plant consent");
      const a = await sentDoc(approvalId, "Batching plant form");
      const b = await sentDoc(approvalId, "Batching plant layout");
      expect(await status(approvalId)).toBe("submitted");
      const [x, y] = await Promise.all([site.delete(url(`/documents/${a}`)), pm.delete(url(`/documents/${b}`))]);
      expect([x.status, y.status]).toEqual([204, 204]);
      expect(await status(approvalId)).toBe("not_submitted");
    });

    it("keeps a rejected approval rejected when the authority's letter is filed", async () => {
      const r = await pm.post(url()).send({ name: "Hoarding at junction", authority: "City", status: "rejected" }).expect(201);
      await sentDoc(r.body.id, "Refusal letter", "authority_letter");
      expect(await status(r.body.id)).toBe("rejected");
    });

    it("tells only people who can view the register that an approval was granted", async () => {
      const blind = await memberWithRole("statutory_blind", { projects: ["view"] }, projectId);
      const approvalId = await addApproval("Debris disposal permit");
      await pm.patch(url(`/${approvalId}`)).send({ status: "approved" }).expect(200);
      expect(((await blind.get("/api/v1/notifications?limit=100").expect(200)).body.items as { entityId: string }[]).filter((n) => n.entityId === approvalId)).toEqual([]);
      expect(((await planner.get("/api/v1/notifications?limit=100").expect(200)).body.items as { entityId: string }[]).filter((n) => n.entityId === approvalId)).toHaveLength(1);
    });

    it("refuses a date that does not exist", async () => {
      await pm.post(url()).send({ name: "Impossible date permit", authority: "City", dueDate: "2027-02-31" }).expect(400);
    });

    it("seeds every approval with documents that match its status", () => {
      for (const a of [...DEMO_STATUTORY.building, ...DEMO_STATUTORY.road]) {
        const states = (a.documents ?? []).map((d) => d.state);
        if (a.status === "not_submitted") expect(states, a.name).toEqual([]);
        if (a.status === "submitted") expect(states.length > 0 && states.every((x) => x === "submitted"), a.name).toBe(true);
        if (a.status === "in_review") expect(states.some((x) => x !== "submitted"), a.name).toBe(true);
      }
    });
  });
});
