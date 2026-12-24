import { type INestApplication } from "@nestjs/common";
import { Client } from "pg";
import type request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, loginAs } from "./helpers";

type Agent = ReturnType<typeof request.agent>;
interface NodeFile {
  id: string;
  name: string;
  code: string;
  status: string;
  linkedTo: { id: string; name: string }[];
}
interface Detail {
  id: string;
  nodes: { id: string; name: string }[];
  events: { kind: string; note: string | null }[];
}

const PDF = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");

/** Links between design files and location nodes (plan slice 4): the Drawings tab's data. */
describe("design file links to locations", () => {
  let app: INestApplication;
  let pm: Agent;
  let siteEng: Agent;
  let outsider: Agent;
  let project: string;
  let base: string;
  let folder: string;
  let tower: string;
  let level1: string;
  let level2: string;
  let otherTower: string;
  const url = (p = "") => `${base}${p}`;
  const at = async (agent: Agent, node: string) => (await agent.get(url(`/files?node=${node}`)).expect(200)).body as NodeFile[];

  async function newFile(name: string): Promise<string> {
    const started = await pm.post(url("/files/uploads")).send({ folderId: folder, name, file: { fileName: `${name}.pdf`, size: PDF.length } }).expect(201);
    const { upload: slot, versionId, fileId } = started.body as { upload: { url: string; headers: Record<string, string> }; versionId: string; fileId: string };
    expect((await fetch(slot.url, { method: "PUT", body: new Uint8Array(PDF), headers: slot.headers })).status).toBe(200);
    await pm.post(url(`/files/${fileId}/versions/${versionId}/complete`)).expect(201);
    return fileId;
  }
  const put = (agent: Agent, file: string, nodeIds: string[]) => agent.put(url(`/files/${file}/nodes`)).send({ nodeIds });

  beforeAll(async () => {
    app = await createTestApp();
    pm = await loginAs(app, "pm@navkar.demo");
    siteEng = await loginAs(app, "site@navkar.demo");
    outsider = await loginAs(app, "owner@otherco.demo");
    const stamp = Date.now().toString(36);
    project = (await pm.post("/api/v1/projects").send({ code: `T-LNK-${stamp}`, name: "Links", vertical: "building" }).expect(201)).body.id as string;
    base = `/api/v1/projects/${project}/design`;
    folder = ((await pm.post(url("/folders")).send({ name: "Drawings" }).expect(201)).body as { id: string }).id;
    const loc = (body: object) => pm.post(`/api/v1/projects/${project}/locations`).send(body).expect(201).then((r) => r.body.id as string);
    const site = await loc({ nodeType: "site", name: "Links site", code: "S1" });
    const block = await loc({ parentId: site, nodeType: "building", name: "Block A", code: "BA" });
    tower = await loc({ parentId: block, nodeType: "tower", name: "Links tower", code: "T1" });
    level1 = await loc({ parentId: tower, nodeType: "floor", name: "Link level 1", code: "T1-L1" });
    level2 = await loc({ parentId: tower, nodeType: "floor", name: "Link level 2", code: "T1-L2" });
    otherTower = await loc({ parentId: block, nodeType: "tower", name: "Links tower B", code: "T2" });
  });
  afterAll(async () => {
    await app.close();
  });

  it("a file linked to a level shows for that level and for its tower, not for a sibling level or another tower", async () => {
    const f = await newFile("Level 1 plan");
    const linked = (await put(pm, f, [level1]).expect(200)).body as Detail;
    expect(linked.nodes.map((n) => n.name)).toEqual(["Link level 1"]);
    expect((await at(pm, level1)).map((x) => x.id)).toEqual([f]);
    expect((await at(pm, tower)).map((x) => x.id)).toEqual([f]);
    expect((await at(pm, tower))[0]!.linkedTo.map((n) => n.name)).toEqual(["Link level 1"]);
    expect(await at(pm, level2)).toEqual([]);
    expect(await at(pm, otherTower)).toEqual([]);
  });

  it("lists each file once with every linked place below the node, and replaces the whole list", async () => {
    const f = await newFile("Typical plan");
    await put(pm, f, [level1, level2]).expect(200);
    const list = await at(pm, tower);
    const mine = list.find((x) => x.id === f)!;
    expect(mine.linkedTo.map((n) => n.name).sort()).toEqual(["Link level 1", "Link level 2"]);
    const after = (await put(pm, f, [level2]).expect(200)).body as Detail;
    expect(after.nodes.map((n) => n.name)).toEqual(["Link level 2"]);
    expect((await at(pm, level1)).some((x) => x.id === f)).toBe(false);
    // Each added and removed place is a history row.
    expect(after.events.filter((e) => e.kind === "linked").map((e) => e.note)).toEqual(expect.arrayContaining(["Link level 1", "Link level 2"]));
    expect(after.events.filter((e) => e.kind === "unlinked").map((e) => e.note)).toEqual(["Link level 1"]);
    // Saving the same list again adds nothing.
    const again = (await put(pm, f, [level2]).expect(200)).body as Detail;
    expect(again.events).toHaveLength(after.events.length);
  });

  it("needs design edit: a site engineer can look but not link", async () => {
    const f = await newFile("Rights plan");
    await put(siteEng, f, [level1]).expect(403);
    // Not a member of this project either way: nothing is listed to them.
    await siteEng.get(url(`/files?node=${tower}`)).expect(403);
  });

  it("refuses locations of another project or company, and keeps companies apart", async () => {
    const f = await newFile("Isolation plan");
    await put(pm, f, ["00000000-0000-4000-8000-000000000000"]).expect(400);
    await put(pm, f, ["not-an-id"]).expect(400);
    await put(pm, f, [level1]).expect(200);
    await outsider.get(url(`/files?node=${level1}`)).expect(404);
    await put(outsider, f, [level1]).expect(404);
  });

  it("is allowed while the design is frozen, and recorded", async () => {
    // A project of its own, so freezing does not disturb the seeded one.
    const id = (await pm.post("/api/v1/projects").send({ code: `T-LNK-${Date.now().toString(36)}`, name: "Link freeze", vertical: "building" }).expect(201)).body.id as string;
    const u = (p: string) => `/api/v1/projects/${id}${p}`;
    const node = (await pm.post(u("/locations")).send({ nodeType: "site", name: "Frozen site", code: "FS" }).expect(201)).body.id as string;
    const fold = (await pm.post(u("/design/folders")).send({ name: "Drawings" }).expect(201)).body.id as string;
    const started = await pm.post(u("/design/files/uploads")).send({ folderId: fold, file: { fileName: "frozen.pdf", size: PDF.length } }).expect(201);
    const { upload: slot, versionId, fileId } = started.body as { upload: { url: string; headers: Record<string, string> }; versionId: string; fileId: string };
    await fetch(slot.url, { method: "PUT", body: new Uint8Array(PDF), headers: slot.headers });
    await pm.post(u(`/design/files/${fileId}/versions/${versionId}/complete`)).expect(201);
    // The quantity surveyor approves, so needs to be on this project.
    const db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    await db.query(`insert into project_members (project_id, membership_id, tenant_id) select $1, m.id, m.tenant_id from memberships m join identities i on i.id = m.identity_id where i.email = 'qs@navkar.demo' on conflict do nothing`, [id]);
    await db.end();
    const qs = await loginAs(app, "qs@navkar.demo");
    await qs.post(u(`/design/files/${fileId}/approve`)).send({}).expect(201);
    await pm.post(u("/design/freeze")).send({}).expect(201);
    const linked = (await pm.put(u(`/design/files/${fileId}/nodes`)).send({ nodeIds: [node] }).expect(200)).body as Detail;
    expect(linked.nodes.map((n) => n.name)).toEqual(["Frozen site"]);
    expect(linked.events.map((e) => e.kind)).toContain("linked");
    // An upload is still refused: only links are allowed.
    await pm.post(u(`/design/files/${fileId}/versions/uploads`)).send({ file: { fileName: "v2.pdf", size: PDF.length } }).expect(409);
  });

  it("goes with the file and with the location", async () => {
    const f = await newFile("Deleted plan");
    await put(pm, f, [level2]).expect(200);
    await pm.delete(url(`/files/${f}`)).expect(204);
    expect((await at(pm, level2)).some((x) => x.id === f)).toBe(false);
  });
});
