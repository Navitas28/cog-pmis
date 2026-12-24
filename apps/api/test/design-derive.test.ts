import { type INestApplication } from "@nestjs/common";
import { Client } from "pg";
import type request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { CadConversionError } from "../src/design/cad/cad-converter.port";
import { FixtureCadConverter } from "../src/design/cad/cad-converter.fixture";
import { DesignDerive } from "../src/design/cad/design-derive";
import { designDerivedKey } from "../src/storage/keys";
import { StorageService } from "../src/storage/storage.service";
import { createTestApp, drainJobs, loginAs } from "./helpers";

type Agent = ReturnType<typeof request.agent>;
interface Derivation {
  status: string;
  error: string | null;
  hasThumbnail: boolean;
  summary: { layers: number; unitName: string | null } | null;
}
interface File {
  id: string;
  latest: { id: string; fileName: string; derivation: Derivation | null };
}

const DXF = Buffer.from("0\nSECTION\n2\nENTITIES\n0\nLINE\n8\n0\n10\n0\n20\n0\n11\n1\n21\n1\n0\nENDSEC\n0\nEOF\n");
const DWG = Buffer.concat([Buffer.from("AC1018"), Buffer.alloc(100)]);

/** Derived files of design versions (ADR 0037) with a fixture converter, on local object storage. */
describe("design derivation", () => {
  let app: INestApplication;
  let pm: Agent;
  let outsider: Agent;
  let project: string;
  let tenantId: string;
  let base: string;
  let folder: string;
  const cad = new FixtureCadConverter();
  const url = (p = "") => `${base}${p}`;

  async function upload(bytes: Buffer, fileName: string, fileId?: string): Promise<File> {
    const started = await pm
      .post(fileId ? url(`/files/${fileId}/versions/uploads`) : url("/files/uploads"))
      .send({ ...(fileId ? {} : { folderId: folder }), file: { fileName, size: bytes.length } })
      .expect(201);
    const { upload: slot, versionId, fileId: id } = started.body as { upload: { url: string; headers: Record<string, string> }; versionId: string; fileId: string };
    expect((await fetch(slot.url, { method: "PUT", body: new Uint8Array(bytes), headers: slot.headers })).status).toBe(200);
    return (await pm.post(url(`/files/${id}/versions/${versionId}/complete`)).expect(201)).body as File;
  }
  const file = async (id: string) => (await pm.get(url(`/files/${id}`)).expect(200)).body as File;

  beforeAll(async () => {
    app = await createTestApp({ cad });
    pm = await loginAs(app, "pm@navkar.demo");
    outsider = await loginAs(app, "owner@otherco.demo");
    const projects = (await pm.get("/api/v1/projects").expect(200)).body as { id: string; code: string }[];
    project = projects.find((p) => p.code === "WFR-01")!.id;
    base = `/api/v1/projects/${project}/design`;
    const db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    tenantId = (await db.query<{ tenant_id: string }>("select tenant_id from projects where id = $1", [project])).rows[0]!.tenant_id;
    await db.end();
    folder = ((await pm.post(url("/folders")).send({ name: `Derive ${Date.now()}` }).expect(201)).body as { id: string }).id;
  });
  afterAll(async () => {
    await app.close();
  });

  it("queues one job when a DXF upload completes, and keeps the three derived files", async () => {
    cad.calls.length = 0;
    const f = await upload(DXF, "plan.dxf");
    // Queued in the same transaction as the upload; nothing has run yet.
    expect(f.latest.derivation?.status).toBe("queued");
    await drainJobs(app);
    // Seeded drawings are caught up at start, so only this upload's calls are looked at.
    expect(cad.calls.filter((c) => c.fileName === "plan.dxf")).toEqual([{ fileName: "plan.dxf", size: DXF.length }]);
    const done = (await file(f.id)).latest;
    expect(done.derivation).toMatchObject({ status: "ready", error: null, hasThumbnail: true, summary: { layers: 1, unitName: "millimetres" } });
    const storage = app.get(StorageService);
    for (const kind of ["drawing", "thumbnail"] as const) expect(await storage.head(designDerivedKey(tenantId, project, done.id, kind))).not.toBeNull();
    // A DXF has no converted copy.
    expect(await storage.head(designDerivedKey(tenantId, project, done.id, "converted_dxf"))).toBeNull();
  });

  it("keeps a converted DXF for a DWG, and serves each file through a signed link", async () => {
    const f = await upload(DWG, "plan.dwg");
    await drainJobs(app);
    const v = (await file(f.id)).latest;
    expect(v.derivation?.status).toBe("ready");
    for (const kind of ["drawing", "thumbnail", "converted_dxf"]) {
      const res = await pm.get(url(`/files/${f.id}/versions/${v.id}/derived/${kind}`)).redirects(0);
      expect(res.status).toBe(302);
      const bytes = await fetch(res.headers.location!);
      expect(bytes.status).toBe(200);
    }
    await pm.get(url(`/files/${f.id}/versions/${v.id}/derived/model`)).expect(404);
  });

  it("ends as failed, not running, when the derived files cannot be stored on the last try", async () => {
    const f = await upload(DXF, "unstored.dxf");
    const put = vi.spyOn(app.get(StorageService), "put").mockRejectedValue(new Error("storage is down"));
    try {
      await app.get(DesignDerive).run({ tenantId, projectId: project, versionId: f.latest.id }, { retryCount: 99 });
    } finally {
      put.mockRestore();
    }
    expect((await file(f.id)).latest.derivation).toMatchObject({ status: "failed", error: "The drawing could not be prepared." });
    await drainJobs(app);
  });

  it("offers another try when a derivation was left running by a process that died", async () => {
    const f = await upload(DXF, "died.dxf");
    await drainJobs(app);
    const retry = () => pm.post(url(`/files/${f.id}/versions/${f.latest.id}/derive`));
    const running = async (minutes: number) => {
      const db = new Client({ connectionString: process.env.DATABASE_URL });
      await db.connect();
      await db.query("update design_derivations set status = 'running', started_at = now() - make_interval(mins => $2) where version_id = $1", [f.latest.id, minutes]);
      await db.end();
    };
    await running(1);
    expect((await file(f.id)).latest.derivation?.status).toBe("running");
    await retry().expect(409);
    await running(60);
    expect((await file(f.id)).latest.derivation).toMatchObject({ status: "failed", error: "Preparing the drawing stopped before it finished." });
    expect((await retry()).status).toBeLessThan(300);
    await drainJobs(app);
    expect((await file(f.id)).latest.derivation?.status).toBe("ready");
  });

  it("records an upload once when it is completed twice at the same time", async () => {
    const started = await pm.post(url("/files/uploads")).send({ folderId: folder, file: { fileName: "twice.dxf", size: DXF.length } }).expect(201);
    const { upload: slot, versionId, fileId } = started.body as { upload: { url: string; headers: Record<string, string> }; versionId: string; fileId: string };
    await fetch(slot.url, { method: "PUT", body: new Uint8Array(DXF), headers: slot.headers });
    const complete = () => pm.post(url(`/files/${fileId}/versions/${versionId}/complete`)).expect(201);
    await Promise.all([complete(), complete(), complete()]);
    const db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    try {
      const count = async (from: string) => (await db.query<{ n: number }>(`select count(*)::int as n from ${from}`, [fileId])).rows[0]!.n;
      expect(await count("design_events where file_id = $1")).toBe(1);
      expect(await count("tasks where entity_id = $1")).toBe(1);
    } finally {
      await db.end();
    }
    await drainJobs(app);
  });

  it("does not queue anything for other files", async () => {
    const f = await upload(Buffer.from("%PDF-1.4\n%%EOF\n"), "note.pdf");
    expect(f.latest.derivation).toBeNull();
  });

  it("fails at once, with the message, when the converter refuses the file (422), and does not retry", async () => {
    cad.behave = () => {
      throw new CadConversionError("This drawing could not be read.", false, 422);
    };
    const f = await upload(DXF, "broken.dxf");
    const ran = await drainJobs(app);
    expect(ran.failed).toBe(0);
    expect((await file(f.id)).latest.derivation).toMatchObject({ status: "failed", error: "This drawing could not be read.", hasThumbnail: false });
  });

  it("goes back to queued for a retry when the converter is down (503), and fails after the last retry", async () => {
    cad.behave = () => {
      throw new CadConversionError("The drawing preview is not available right now.", true, 503);
    };
    const f = await upload(DXF, "down.dxf");
    const ran = await drainJobs(app);
    expect(ran.failed).toBe(1);
    expect((await file(f.id)).latest.derivation).toMatchObject({ status: "queued", error: "The drawing preview is not available right now." });
    // The job's last attempt writes the failure.
    await app.get(DesignDerive).run({ tenantId, projectId: project, versionId: f.latest.id }, { retryCount: 3 });
    expect((await file(f.id)).latest.derivation?.status).toBe("failed");
  });

  it("Try again starts a failed derivation anew; a ready one cannot be started twice", async () => {
    cad.behave = () => {
      throw new CadConversionError("This drawing could not be read.", false, 422);
    };
    const f = await upload(DXF, "again.dxf");
    await drainJobs(app);
    expect((await file(f.id)).latest.derivation?.status).toBe("failed");
    cad.behave = new FixtureCadConverter().behave;
    const retried = (await pm.post(url(`/files/${f.id}/versions/${f.latest.id}/derive`)).expect(201)).body as File;
    expect(retried.latest.derivation?.status).toBe("queued");
    await drainJobs(app);
    expect((await file(f.id)).latest.derivation?.status).toBe("ready");
    await pm.post(url(`/files/${f.id}/versions/${f.latest.id}/derive`)).expect(409);
  });

  it("removes the derived files with the file", async () => {
    cad.behave = new FixtureCadConverter().behave;
    const f = await upload(DXF, "gone.dxf");
    await drainJobs(app);
    const storage = app.get(StorageService);
    const key = designDerivedKey(tenantId, project, f.latest.id, "drawing");
    expect(await storage.head(key)).not.toBeNull();
    await pm.delete(url(`/files/${f.id}`)).expect(204);
    expect(await storage.head(key)).toBeNull();
    // A job that runs after its version is gone does nothing.
    await app.get(DesignDerive).run({ tenantId, projectId: project, versionId: f.latest.id });
    expect(await storage.head(key)).toBeNull();
  });

  it("keeps derived files from other companies", async () => {
    const f = await upload(DXF, "private.dxf");
    await drainJobs(app);
    await outsider.get(url(`/files/${f.id}/versions/${f.latest.id}/derived/drawing`)).expect(404);
    await outsider.post(url(`/files/${f.id}/versions/${f.latest.id}/derive`)).expect(404);
  });
});
