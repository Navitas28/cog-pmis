import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { type INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AppModule } from "../src/app.module";
import { configureApp } from "../src/main";

/**
 * The API serves the built web app when WEB_DIST_DIR is set (docs/plans/docker-deployment.md, section 4.5). The
 * variable is passed to configureApp directly and never written to process.env, so no other test sees it.
 */
const INDEX = "<!doctype html><title>PMIS</title><div id=root></div>";

function webDist(withIndex = true): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pmis-web-dist-"));
  fs.mkdirSync(path.join(dir, "assets"));
  if (withIndex) fs.writeFileSync(path.join(dir, "index.html"), INDEX);
  fs.writeFileSync(path.join(dir, "assets", "app-abc123.js"), "console.log('app');");
  fs.writeFileSync(path.join(dir, "favicon.svg"), "<svg xmlns='http://www.w3.org/2000/svg'/>");
  return dir;
}

async function appServing(dir: string | undefined): Promise<INestApplication> {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = moduleRef.createNestApplication({ logger: false });
  try {
    await configureApp(app, { ...process.env, WEB_DIST_DIR: dir });
  } catch (e) {
    await app.close();
    throw e;
  }
  await app.init();
  return app;
}

describe("serving the web app from WEB_DIST_DIR", () => {
  let dir: string;
  let app: INestApplication;
  const html = "text/html,application/xhtml+xml,*/*;q=0.8";

  beforeAll(async () => {
    dir = webDist();
    app = await appServing(dir);
  });
  afterAll(async () => {
    await app?.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("serves hashed assets for a year, immutable", async () => {
    const res = await request(app.getHttpServer()).get("/assets/app-abc123.js").expect(200);
    expect(res.headers["cache-control"]).toBe("public, max-age=31536000, immutable");
    expect(res.text).toBe("console.log('app');");
  });

  it("serves other files of the build for an hour", async () => {
    const res = await request(app.getHttpServer()).get("/favicon.svg").expect(200);
    expect(res.headers["cache-control"]).toBe("public, max-age=3600");
  });

  it("answers the root and a deep link with index.html, revalidated every time", async () => {
    for (const url of ["/", "/projects/x"]) {
      const res = await request(app.getHttpServer()).get(url).set("Accept", html).expect(200);
      expect(res.headers["content-type"]).toContain("text/html");
      expect(res.headers["cache-control"]).toBe("no-cache");
      expect(res.text).toBe(INDEX);
    }
    const head = await request(app.getHttpServer()).head("/projects/x").set("Accept", html).expect(200);
    expect(head.headers["cache-control"]).toBe("no-cache");
  });

  it("never answers an API path with index.html", async () => {
    const res = await request(app.getHttpServer()).get("/api/v1/nope").set("Accept", html).expect(404);
    expect(res.headers["content-type"]).toContain("application/json");
    expect(res.body.statusCode).toBe(404);
    const bare = await request(app.getHttpServer()).get("/api").set("Accept", html).expect(404);
    expect(bare.headers["content-type"]).toContain("application/json");
  });

  it("answers a missing asset with 404, even for a browser asking for HTML", async () => {
    for (const accept of ["*/*", html]) {
      const res = await request(app.getHttpServer()).get("/assets/missing.js").set("Accept", accept).expect(404);
      expect(res.text).not.toContain("PMIS");
    }
  });

  it("does not answer a request that does not ask for HTML with index.html", async () => {
    const res = await request(app.getHttpServer()).get("/projects/x").set("Accept", "application/json").expect(404);
    expect(res.headers["content-type"]).toContain("application/json");
  });

  it("leaves the health endpoint as it is", async () => {
    const res = await request(app.getHttpServer()).get("/api/v1/health").set("Accept", html).expect(200);
    expect(res.headers["content-type"]).toContain("application/json");
  });

  it("names no framework in an X-Powered-By header, on the API or the web app", async () => {
    for (const url of ["/api/v1/health", "/", "/assets/app-abc123.js"]) {
      const res = await request(app.getHttpServer()).get(url).set("Accept", html).expect(200);
      expect(res.headers["x-powered-by"]).toBeUndefined();
    }
  });
});

describe("WEB_DIST_DIR at startup", () => {
  it("stops the start when the folder has no index.html", async () => {
    const dir = webDist(false);
    try {
      await expect(appServing(dir)).rejects.toThrow(/Web app not found: .*index\.html does not exist \(WEB_DIST_DIR\)/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("serves no web when it is unset", async () => {
    const app = await appServing(undefined);
    try {
      await request(app.getHttpServer()).get("/projects/x").set("Accept", "text/html").expect(404);
      const health = await request(app.getHttpServer()).get("/api/v1/health").expect(200);
      expect(health.headers["x-powered-by"]).toBeUndefined();
    } finally {
      await app.close();
    }
  });
});
