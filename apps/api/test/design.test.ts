import { type INestApplication } from "@nestjs/common";
import type request from "supertest";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { AuditService } from "../src/common/audit.service";
import { StorageService } from "../src/storage/storage.service";
import { createTestApp, loginAs } from "./helpers";

type Agent = ReturnType<typeof request.agent>;
interface Version {
  id: string;
  version: number;
  status: string;
  inline: boolean;
  fileName: string;
}
interface File {
  id: string;
  code: string;
  name: string;
  fileType: string | null;
  folderId: string;
  status: string;
  latest: Version;
  versions: Version[];
  rights: { newVersion: boolean; edit: boolean; delete: boolean; review: boolean; approve: boolean; reject: boolean; clientReject: boolean };
  events?: { kind: string; version: number; note: string | null }[];
}
interface Overview {
  stage: { status: string; blockedBecause: string | null; history: { kind: string; note: string | null }[] };
  counts: Record<string, number>;
  folders: { id: string; name: string; parentId: string | null }[];
  files: File[];
  rights: { upload: boolean; folders: boolean; freeze: boolean; reopen: boolean };
}
interface Task {
  id: string;
  title: string;
  status: string;
  assigneeId: string | null;
  managedBy: string | null;
}

const PDF = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");

/** Design files (domain model 16, ADR 0043) on the seeded demo tenant and local object storage. */
describe("design", () => {
  let app: INestApplication;
  let pm: Agent;
  let qs: Agent;
  let site: Agent;
  let planner: Agent;
  let outsider: Agent;
  let project: string;
  let base: string;
  let pmId: string;
  let folder: string;

  const url = (path = "") => `${base}${path}`;
  const overview = async (agent: Agent) => (await agent.get(url()).expect(200)).body as Overview;
  const file = async (agent: Agent, id: string) => (await agent.get(url(`/files/${id}`)).expect(200)).body as File;
  const tasksOf = async (agent: Agent, id: string) => (await agent.get(`/api/v1/tasks?scope=all&entityType=design_file&entityId=${id}`).expect(200)).body as Task[];

  /** The two steps of an upload: a signed link, then the bytes straight to storage, then the check. */
  async function upload(agent: Agent, bytes: Buffer, fileName: string, extra: Record<string, unknown> = {}, fileId?: string): Promise<File> {
    const started = await agent
      .post(fileId ? url(`/files/${fileId}/versions/uploads`) : url("/files/uploads"))
      .send({ ...(fileId ? {} : { folderId: folder }), ...extra, file: { fileName, size: bytes.length } })
      .expect(201);
    const { upload: slot, versionId, fileId: id } = started.body as { upload: { url: string; headers: Record<string, string> }; versionId: string; fileId: string };
    expect((await fetch(slot.url, { method: "PUT", body: new Uint8Array(bytes), headers: slot.headers })).status).toBe(200);
    return (await agent.post(url(`/files/${id}/versions/${versionId}/complete`)).expect(201)).body as File;
  }

  beforeAll(async () => {
    app = await createTestApp();
    pm = await loginAs(app, "pm@navkar.demo");
    qs = await loginAs(app, "qs@navkar.demo");
    site = await loginAs(app, "site@navkar.demo");
    planner = await loginAs(app, "planner@navkar.demo");
    outsider = await loginAs(app, "owner@otherco.demo");
    const projects = (await pm.get("/api/v1/projects").expect(200)).body as { id: string; code: string }[];
    project = projects.find((p) => p.code === "WFR-01")!.id;
    base = `/api/v1/projects/${project}/design`;
    pmId = (await pm.get("/api/v1/auth/me").expect(200)).body.identity.id;
    // A folder of its own, so these tests never meet the seeded ones.
    folder = ((await pm.post(url("/folders")).send({ name: `Test ${Date.now()}` }).expect(201)).body as { id: string }).id;
  });

  afterAll(async () => {
    await app.close();
  });

  it("starts with the seeded folders and files in every status", async () => {
    const o = await overview(site);
    expect(o.folders.map((f) => f.name)).toEqual(expect.arrayContaining(["Drawings", "Specifications", "Models", "Working drawings"]));
    expect(o.folders.find((f) => f.name === "Working drawings")!.parentId).toBe(o.folders.find((f) => f.name === "Drawings")!.id);
    expect(o.rights).toMatchObject({ upload: false, folders: false, freeze: false });
    expect(o.stage.status).toBe("in_review");
    expect(o.files.map((f) => f.name)).toEqual(expect.arrayContaining(["Ground floor plan", "Typical floor plan", "Front elevation", "Roof plan", "Staircase detail", "Finishes schedule"]));
    const byName = (n: string) => o.files.find((f) => f.name === n)!;
    expect(byName("Ground floor plan")).toMatchObject({ status: "approved", versions: [{ version: 2, status: "approved" }, { version: 1, status: "rejected" }] });
    expect([byName("Typical floor plan").status, byName("Front elevation").status, byName("Roof plan").status]).toEqual(["reviewed", "draft", "client_rejected"]);
  });

  it("uploads a file and a new version, and shows each version's status", async () => {
    const v1 = await upload(pm, PDF, "Ground floor plan.pdf", { fileType: "Drawing", note: "First issue" });
    expect(v1).toMatchObject({ code: expect.stringMatching(/^DSG-\d{3}$/), name: "Ground floor plan", fileType: "Drawing", status: "draft", latest: { version: 1, inline: true } });
    expect(v1.events!.map((e) => e.kind)).toEqual(["uploaded"]);
    const v2 = await upload(pm, PDF, "Ground floor plan rev B.pdf", { note: "Door moved" }, v1.id);
    expect(v2.versions.map((v) => v.version)).toEqual([2, 1]);
    expect(v2.latest.version).toBe(2);
    expect(v2.events!.map((e) => e.kind)).toEqual(["uploaded", "new_version"]);
    // The bytes come back through a signed link.
    const link = await site.get(url(`/files/${v1.id}/versions/${v2.latest.id}/content`)).redirects(0).expect(302);
    const bytes = await fetch(link.headers.location!);
    expect(bytes.headers.get("content-type")).toBe("application/pdf");
    expect(Buffer.from(await bytes.arrayBuffer()).equals(PDF)).toBe(true);
    await site.get(url(`/files/${v1.id}/versions/${v2.latest.id}/content?download=1`)).redirects(0).expect(302);
    await site.get(url(`/files/${v1.id}/versions/00000000-0000-4000-8000-000000000000/content`)).expect(404);
  });

  it("refuses files that are not accepted, or whose bytes do not match", async () => {
    const bad = (name: string, size = 10) => pm.post(url("/files/uploads")).send({ folderId: folder, file: { fileName: name, size } });
    await bad("page.html").expect(400);
    await bad("icon.svg").expect(400);
    await bad("empty.pdf", 0).expect(400);
    await bad("huge.pdf", 101 * 1024 * 1024).expect(400);
    // Announced 100 bytes, sent 20: refused, and no file is left behind.
    const before = (await overview(pm)).files.length;
    const started = await pm.post(url("/files/uploads")).send({ folderId: folder, file: { fileName: "short.pdf", size: PDF.length + 5 } }).expect(201);
    const { upload: slot, versionId, fileId } = started.body as { upload: { url: string; headers: Record<string, string> }; versionId: string; fileId: string };
    await fetch(slot.url, { method: "PUT", body: new Uint8Array(PDF), headers: slot.headers }).catch(() => undefined);
    await pm.post(url(`/files/${fileId}/versions/${versionId}/complete`)).expect(400);
    expect((await overview(pm)).files).toHaveLength(before);
    await pm.get(url(`/files/${fileId}`)).expect(404);
  });

  it("reviews, approves and rejects, never by the uploader, with tasks following", async () => {
    const f = await upload(pm, PDF, "Elevation.pdf");
    // The uploader cannot decide their own version; the other project manager can.
    expect(f.rights).toMatchObject({ approve: false, reject: false, review: false });
    await pm.post(url(`/files/${f.id}/approve`)).send({}).expect(403);
    const mine = await file(qs, f.id);
    expect(mine.rights).toMatchObject({ review: true, approve: true, reject: true, clientReject: false });
    const reviewTasks = await tasksOf(qs, f.id);
    expect(reviewTasks).toHaveLength(1);
    expect(reviewTasks[0]!.title).toContain("Review DSG-");
    // A task of the file follows its version and is never closed by hand.
    expect(reviewTasks[0]).toMatchObject({ managedBy: "design", status: "open" });
    await qs.patch(`/api/v1/tasks/${reviewTasks[0]!.id}`).send({ status: "done" }).expect(409);

    expect((await qs.post(url(`/files/${f.id}/review`)).send({}).expect(201)).body.status).toBe("reviewed");
    await qs.post(url(`/files/${f.id}/review`)).send({}).expect(409);
    await qs.post(url(`/files/${f.id}/reject`)).send({}).expect(400);
    const rejected = (await qs.post(url(`/files/${f.id}/reject`)).send({ note: "Scale is wrong" }).expect(201)).body as File;
    expect(rejected.status).toBe("rejected");
    await qs.post(url(`/files/${f.id}/approve`)).send({}).expect(409);

    // The review task is done and the uploader has a task to rework it.
    const afterReject = await tasksOf(pm, f.id);
    expect(afterReject.find((t) => t.title.startsWith("Review"))!.status).toBe("done");
    const rework = afterReject.find((t) => t.title.startsWith("Rework"))!;
    expect(rework).toMatchObject({ status: "open", assigneeId: pmId });

    // A new version finishes the rework and asks for a new review; the old version keeps its status.
    const v2 = await upload(pm, PDF, "Elevation.pdf", { note: "Scale fixed" }, f.id);
    expect(v2).toMatchObject({ status: "draft", versions: [{ version: 2, status: "draft" }, { version: 1, status: "rejected" }] });
    const afterV2 = await tasksOf(pm, f.id);
    const open = afterV2.filter((t) => t.status === "open");
    expect(open.map((t) => t.title)).toEqual([expect.stringContaining("Review DSG-")]);
    // The rework task the new version replaced is cancelled, not done, and stays on record.
    expect(afterV2.find((t) => t.id === rework.id)).toMatchObject({ status: "cancelled", managedBy: "design" });
    await pm.patch(`/api/v1/tasks/${rework.id}`).send({ status: "open" }).expect(409);

    await qs.post(url(`/files/${f.id}/approve`)).send({ note: "Good" }).expect(201);
    const approved = await file(qs, f.id);
    expect(approved.status).toBe("approved");
    expect(approved.events!.map((e) => `${e.kind}${e.version}`)).toEqual(["uploaded1", "reviewed1", "rejected1", "new_version2", "approved2"]);

    // The customer turns it down.
    await qs.post(url(`/files/${f.id}/client-reject`)).send({}).expect(400);
    const turned = (await qs.post(url(`/files/${f.id}/client-reject`)).send({ note: "Client wants the door on the left" }).expect(201)).body as File;
    expect(turned.status).toBe("client_rejected");
    expect((await tasksOf(pm, f.id)).filter((t) => t.status === "open").map((t) => t.title)).toEqual([expect.stringContaining("Rework")]);
  });

  it("follows roles and companies", async () => {
    const f = await upload(pm, PDF, "Section.pdf");
    await site.get(url()).expect(200);
    await site.get(url(`/files/${f.id}`)).expect(200);
    await site.post(url("/files/uploads")).send({ folderId: folder, file: { fileName: "x.pdf", size: 10 } }).expect(403);
    await site.post(url(`/files/${f.id}/approve`)).send({}).expect(403);
    await site.post(url("/folders")).send({ name: "Mine" }).expect(403);
    await site.delete(url(`/files/${f.id}`)).expect(403);
    await site.post(url("/freeze")).send({}).expect(403);
    await planner.get(url()).expect(200);
    await outsider.get(url()).expect(404);
    await outsider.get(url(`/files/${f.id}`)).expect(404);
    await outsider.get(url(`/files/${f.id}/versions/${f.latest.id}/content`)).expect(404);
    // Only the uploader finishes their own upload.
    const started = await pm.post(url(`/files/${f.id}/versions/uploads`)).send({ file: { fileName: "Section.pdf", size: PDF.length } }).expect(201);
    await qs.post(url(`/files/${f.id}/versions/${started.body.versionId}/complete`)).expect(403);
  });

  it("gives no review task to an upload that finishes after a newer version", async () => {
    const v1 = await upload(pm, PDF, "Out of order.pdf");
    const start = async () => {
      const res = await pm.post(url(`/files/${v1.id}/versions/uploads`)).send({ file: { fileName: "Out of order.pdf", size: PDF.length } }).expect(201);
      const { upload: slot, versionId } = res.body as { upload: { url: string; headers: Record<string, string> }; versionId: string };
      await fetch(slot.url, { method: "PUT", body: new Uint8Array(PDF), headers: slot.headers });
      return versionId;
    };
    const [second, third] = [await start(), await start()];
    const open = async () => (await tasksOf(pm, v1.id)).filter((t) => t.status === "open").map((t) => t.id);
    await pm.post(url(`/files/${v1.id}/versions/${third}/complete`)).expect(201);
    const after = await open();
    expect(after).toHaveLength(1);
    await pm.post(url(`/files/${v1.id}/versions/${second}/complete`)).expect(201);
    expect(await open()).toEqual(after);
  });

  it("renames, moves and deletes a file with its bytes, tasks and comments", async () => {
    const other = ((await pm.post(url("/folders")).send({ name: `Other ${Date.now()}` }).expect(201)).body as { id: string }).id;
    const f = await upload(pm, PDF, "Detail.pdf");
    const moved = (await pm.patch(url(`/files/${f.id}`)).send({ name: "Staircase detail", fileType: "Layout", folderId: other }).expect(200)).body as File;
    expect(moved).toMatchObject({ name: "Staircase detail", fileType: "Layout", folderId: other });
    await pm.patch(url(`/files/${f.id}`)).send({ folderId: "00000000-0000-4000-8000-000000000000" }).expect(404);
    await pm.post(`/api/v1/projects/${project}/comments`).send({ entityType: "design_file", entityId: f.id, body: "Check the riser height" }).expect(201);
    // A new name reaches the open review task; a task made by hand on the file is cancelled with it, not deleted.
    expect((await tasksOf(pm, f.id)).map((t) => t.title)).toEqual([expect.stringContaining("Staircase detail")]);
    const [review] = await tasksOf(pm, f.id);
    const hand = (await pm.post("/api/v1/tasks").send({ projectId: project, entityType: "design_file", entityId: f.id, title: "Ask the architect" }).expect(201)).body as Task;
    expect(hand.managedBy).toBeNull();
    const link = await pm.get(url(`/files/${f.id}/versions/${f.latest.id}/content`)).redirects(0).expect(302);
    await pm.delete(url(`/files/${f.id}`)).expect(204);
    await pm.get(url(`/files/${f.id}`)).expect(404);
    expect((await fetch(link.headers.location!)).status).toBe(404);
    expect((await tasksOf(pm, f.id)).map((t) => [t.id, t.status]).sort()).toEqual([[review!.id, "cancelled"], [hand.id, "cancelled"]].sort());
    // Its folder is empty again and goes; one with a file does not.
    await pm.delete(url(`/folders/${other}`)).expect(204);
    await upload(pm, PDF, "Stays.pdf");
    await pm.delete(url(`/folders/${folder}`)).expect(409);
  });

  it("keeps folder names apart and sub-folders one level deep", async () => {
    const parent = ((await pm.post(url("/folders")).send({ name: `Parent ${Date.now()}` }).expect(201)).body as { id: string; name: string });
    await pm.post(url("/folders")).send({ name: parent.name.toUpperCase() }).expect(409);
    const child = (await pm.post(url("/folders")).send({ name: "Level two", parentId: parent.id }).expect(201)).body as { id: string };
    await pm.post(url("/folders")).send({ name: "Level three", parentId: child.id }).expect(400);
    expect((await pm.patch(url(`/folders/${child.id}`)).send({ name: "Renamed" }).expect(200)).body.name).toBe("Renamed");
    await pm.delete(url(`/folders/${parent.id}`)).expect(409);
  });

  it("freezes only when every file is approved, locks everything, and reopens with a reason", async () => {
    const isolated = ((await pm.post(url("/folders")).send({ name: `Freeze ${Date.now()}` }).expect(201)).body as { id: string }).id;
    const before = await overview(pm);
    // Whatever earlier tests left unapproved blocks the freeze, and says which.
    expect(before.stage.status).toBe("in_review");
    expect(before.stage.blockedBecause).toMatch(/not approved yet/);
    await pm.post(url("/freeze")).send({}).expect(409);
    for (const f of before.files.filter((x) => x.status !== "approved")) await pm.delete(url(`/files/${f.id}`)).expect(204);
    const f = await upload(pm, PDF, "Final.pdf", {}, undefined).catch(() => null);
    expect(f).not.toBeNull();
    await qs.post(url(`/files/${f!.id}/approve`)).send({}).expect(201);
    for (const e of (await overview(pm)).files.filter((x) => x.status !== "approved")) await pm.delete(url(`/files/${e.id}`)).expect(204);
    expect((await overview(pm)).stage.blockedBecause).toBeNull();

    const frozen = (await pm.post(url("/freeze")).send({ note: "Issued for construction" }).expect(201)).body as Overview;
    expect(frozen.stage).toMatchObject({ status: "frozen", history: [{ kind: "frozen", note: "Issued for construction" }] });
    expect(frozen.rights).toMatchObject({ upload: false, reopen: true, freeze: false });
    await pm.post(url("/freeze")).send({}).expect(409);
    await pm.post(url("/files/uploads")).send({ folderId: isolated, file: { fileName: "late.pdf", size: 10 } }).expect(409);
    await pm.post(url(`/files/${f!.id}/versions/uploads`)).send({ file: { fileName: "late.pdf", size: 10 } }).expect(409);
    await qs.post(url(`/files/${f!.id}/client-reject`)).send({ note: "Not good" }).expect(409);
    await pm.patch(url(`/files/${f!.id}`)).send({ name: "Changed" }).expect(409);
    await pm.delete(url(`/files/${f!.id}`)).expect(409);
    await pm.post(url("/folders")).send({ name: "Late folder" }).expect(409);
    // Looking is still allowed.
    expect((await file(site, f!.id)).rights.newVersion).toBe(false);

    await pm.post(url("/reopen")).send({}).expect(400);
    const reopened = (await qs.post(url("/reopen")).send({ note: "Customer asked for a change" }).expect(201)).body as Overview;
    expect(reopened.stage.status).toBe("in_review");
    expect(reopened.stage.history.map((h) => h.kind)).toEqual(["frozen", "reopened"]);
    await qs.post(url("/reopen")).send({ note: "Again" }).expect(409);
    await upload(pm, PDF, "After reopening.pdf");
  });

  it("makes a freeze wait for a change in flight, then refuses the changes that follow", async () => {
    // Everything still waiting is decided or removed, so the design can be frozen.
    for (const f of (await overview(pm)).files.filter((x) => x.status !== "approved")) {
      if (["draft", "reviewed"].includes(f.status)) await qs.post(url(`/files/${f.id}/approve`)).send({}).expect(201);
      else await pm.delete(url(`/files/${f.id}`)).expect(204);
    }
    expect((await overview(pm)).stage.blockedBecause).toBeNull();

    // A writer in flight holds the project's design lock in shared mode, as every change does until it commits.
    const writer = new Client({ connectionString: process.env.DATABASE_URL });
    await writer.connect();
    try {
      await writer.query("begin");
      await writer.query("select pg_advisory_xact_lock_shared(hashtext($1))", [`design:${project}`]);
      let settled = false;
      const freezing = pm
        .post(url("/freeze"))
        .send({})
        .then((r) => {
          settled = true;
          return r;
        });
      await new Promise((r) => setTimeout(r, 600));
      expect(settled).toBe(false);
      await writer.query("commit");
      expect((await freezing).status).toBe(201);
    } finally {
      await writer.end();
    }
    expect((await overview(pm)).stage.status).toBe("frozen");
    await pm.post(url("/folders")).send({ name: "Too late" }).expect(409);
    await qs.post(url("/reopen")).send({ note: "Lock test done" }).expect(201);
  });

  it("never freezes a design whose latest version is unapproved, whichever of an upload, a decision and a freeze lands first", async () => {
    const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
    /** Holds a file's row, as a change in flight would, so what follows queues up behind it in a known order. */
    async function holdRow(fileId: string) {
      const c = new Client({ connectionString: process.env.DATABASE_URL });
      await c.connect();
      await c.query("begin");
      await c.query("select 1 from design_files where id = $1 for update", [fileId]);
      return { release: async () => (await c.query("commit"), c.end()) };
    }
    const track = <T,>(p: PromiseLike<T>) => {
      const s = { done: false };
      return { s, p: Promise.resolve(p).then((v) => ((s.done = true), v)) };
    };

    // A design with one approved file.
    for (const f of (await overview(pm)).files.filter((x) => x.status !== "approved")) {
      if (["draft", "reviewed"].includes(f.status)) await qs.post(url(`/files/${f.id}/approve`)).send({}).expect(201);
      else await pm.delete(url(`/files/${f.id}`)).expect(204);
    }
    const a = (await overview(pm)).files[0]!;
    expect(a.status).toBe("approved");

    // 1. An upload completing while a freeze is asked for: the completion is first in line, so the freeze meets the new draft and is refused.
    const bytes = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n% race");
    const started = (await pm.post(url(`/files/${a.id}/versions/uploads`)).send({ file: { fileName: "race.pdf", size: bytes.length } }).expect(201)).body as {
      upload: { url: string; headers: Record<string, string> };
      versionId: string;
    };
    expect((await fetch(started.upload.url, { method: "PUT", body: new Uint8Array(bytes), headers: started.upload.headers })).status).toBe(200);
    let held = await holdRow(a.id);
    const completing = track(pm.post(url(`/files/${a.id}/versions/${started.versionId}/complete`)));
    await wait(500);
    const freezing = track(pm.post(url("/freeze")).send({}));
    await wait(500);
    expect([completing.s.done, freezing.s.done]).toEqual([false, false]);
    await held.release();
    expect((await completing.p).status).toBe(201);
    expect((await freezing.p).status).toBe(409);
    expect((await overview(pm)).stage.status).not.toBe("frozen");
    expect((await file(pm, a.id)).latest.status).toBe("draft");

    // 2. A decision in flight while a freeze is asked for: the approval is first in line, so the freeze then goes through, on an approved version.
    held = await holdRow(a.id);
    const approving = track(qs.post(url(`/files/${a.id}/approve`)).send({}));
    await wait(500);
    const freezingAgain = track(pm.post(url("/freeze")).send({}));
    await wait(500);
    expect([approving.s.done, freezingAgain.s.done]).toEqual([false, false]);
    await held.release();
    expect((await approving.p).status).toBe(201);
    expect((await freezingAgain.p).status).toBe(201);
    const after = await overview(pm);
    expect(after.stage.status).toBe("frozen");
    expect(after.files.every((x) => x.latest.status === "approved")).toBe(true);
    await qs.post(url("/reopen")).send({ note: "Race test done" }).expect(201);
  });

  it("deletes a file's bytes only after its rows are gone: a rolled back delete leaves them in place", async () => {
    const made = await upload(pm, PDF, "Rollback.pdf");
    const storage = app.get(StorageService);
    const audit = app.get(AuditService);
    const deleted = vi.spyOn(storage, "deletePrefix");
    // The delete's own audit record fails, so the whole transaction rolls back.
    const failing = vi.spyOn(audit, "record").mockRejectedValueOnce(new Error("simulated failure"));
    try {
      await pm.delete(url(`/files/${made.id}`)).expect(500);
      expect(deleted).not.toHaveBeenCalled();
      expect((await file(pm, made.id)).id).toBe(made.id);
    } finally {
      failing.mockRestore();
    }
    await pm.delete(url(`/files/${made.id}`)).expect(204);
    expect(deleted).toHaveBeenCalledTimes(1);
    deleted.mockRestore();
    await pm.get(url(`/files/${made.id}`)).expect(404);
  });
});
