import { type INestApplication } from "@nestjs/common";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, loginAs } from "./helpers";

type Agent = Awaited<ReturnType<typeof loginAs>>;
interface KeyRow {
  id: string;
  name: string;
  prefix: string;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

/** API keys for adapters (domain model 21): the integrations screen lists, creates and revokes them. */
describe("API keys", () => {
  let app: INestApplication;
  let admin: Agent;
  let other: Agent;
  const withKey = (key: string) => request(app.getHttpServer()).get("/api/v1/observations/feedback").set("authorization", `Bearer ${key}`);
  const find = async (agent: Agent, id: string) => ((await agent.get("/api/v1/api-keys").expect(200)).body as KeyRow[]).find((k) => k.id === id);

  beforeAll(async () => {
    app = await createTestApp();
    admin = await loginAs(app, "admin@navkar.demo");
    other = await loginAs(app, "owner@otherco.demo");
  });
  afterAll(async () => {
    await app.close();
  });

  it("records when a key was last used, and refuses it once revoked", async () => {
    const created = (await admin.post("/api/v1/api-keys").send({ name: "Last used probe" }).expect(201)).body as { id: string; key: string };
    expect(await find(admin, created.id)).toMatchObject({ name: "Last used probe", prefix: created.key.split("_")[1], lastUsedAt: null, revokedAt: null });

    const before = Date.now();
    await withKey(created.key).expect(200);
    const used = await find(admin, created.id);
    expect(used?.lastUsedAt).not.toBeNull();
    expect(new Date(used!.lastUsedAt!).getTime()).toBeGreaterThanOrEqual(before - 1000);

    await admin.delete(`/api/v1/api-keys/${created.id}`).expect(204);
    await withKey(created.key).expect(401);
    expect((await find(admin, created.id))?.revokedAt).not.toBeNull();
    await admin.delete(`/api/v1/api-keys/${created.id}`).expect(404);
  });

  it("keeps keys inside their company", async () => {
    const created = (await admin.post("/api/v1/api-keys").send({ name: "Tenant probe" }).expect(201)).body as { id: string; key: string };
    expect(await find(other, created.id)).toBeUndefined();
    await other.delete(`/api/v1/api-keys/${created.id}`).expect(404);
    await withKey(created.key).expect(200);
    await admin.delete(`/api/v1/api-keys/${created.id}`).expect(204);
  });
});
