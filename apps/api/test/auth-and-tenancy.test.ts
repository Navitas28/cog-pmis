import { type INestApplication } from "@nestjs/common";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, loginAs } from "./helpers";

describe("auth and tenant isolation", () => {
  let app: INestApplication;
  beforeAll(async () => {
    app = await createTestApp();
  });
  afterAll(async () => {
    await app.close();
  });

  it("rejects requests without a session", async () => {
    await request(app.getHttpServer()).get("/api/v1/projects").expect(401);
  });

  it("rejects a wrong password with a generic message", async () => {
    const res = await request(app.getHttpServer()).post("/api/v1/auth/login").send({ email: "pm@navkar.demo", password: "wrong" });
    expect(res.status).toBe(401);
    expect(res.body.message).toBe("Email or password is incorrect");
  });

  it("returns the caller's identity, tenant and role", async () => {
    const agent = await loginAs(app, "pm@navkar.demo");
    const res = await agent.get("/api/v1/auth/me").expect(200);
    expect(res.body.tenant.code).toBe("navkar");
    expect(res.body.role).toBe("project_manager");
  });

  it("shows a project member both demo projects with value-weighted progress", async () => {
    const agent = await loginAs(app, "pm@navkar.demo");
    const res = await agent.get("/api/v1/projects").expect(200);
    expect(res.body.map((p: { code: string }) => p.code)).toEqual(expect.arrayContaining(["SH17-W", "WFR-01"]));
    // Other test files create projects in the same database; only the seeded ones have history.
    for (const p of res.body.filter((x: { code: string }) => ["SH17-W", "WFR-01"].includes(x.code))) {
      expect(p.progressPercent).toBeGreaterThan(0);
      expect(p.progressPercent).toBeLessThan(100);
      expect(Number(p.boqValue)).toBeGreaterThan(0);
    }
  });

  it("never shows another tenant's projects, in lists or by id", async () => {
    const navkar = await loginAs(app, "pm@navkar.demo");
    const other = await loginAs(app, "owner@otherco.demo");
    const otherList = await other.get("/api/v1/projects").expect(200);
    expect(otherList.body.map((p: { name: string }) => p.name)).toEqual(["Other Co Warehouse"]);

    const navkarProjects = (await navkar.get("/api/v1/projects")).body as { id: string }[];
    for (const p of navkarProjects) await other.get(`/api/v1/projects/${p.id}`).expect(404);

    const otherProject = otherList.body[0] as { id: string };
    await navkar.get(`/api/v1/projects/${otherProject.id}`).expect(404);
  });

  it("logs out by clearing the session", async () => {
    const agent = await loginAs(app, "site@navkar.demo");
    await agent.post("/api/v1/auth/logout").expect(204);
    await agent.get("/api/v1/projects").expect(401);
  });
});
