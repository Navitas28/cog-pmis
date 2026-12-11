import { type INestApplication } from "@nestjs/common";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MediaService } from "../src/media/media.service";
import { StorageService } from "../src/storage/storage.service";
import { createTestApp, loginAs } from "./helpers";

type Agent = Awaited<ReturnType<typeof loginAs>>;

/** A phone-like JPEG taken on 2026-12-10 14:03:22 IST at 12.308333 N, 76.65 E. */
async function geotaggedJpeg() {
  return sharp({ create: { width: 3000, height: 2000, channels: 3, background: "#8899aa" } })
    .jpeg({ quality: 70 })
    .withExif({
      IFD0: { Make: "TestCam" },
      IFD2: { DateTimeOriginal: "2026:12:10 14:03:22", OffsetTimeOriginal: "+05:30" },
      IFD3: { GPSLatitudeRef: "N", GPSLatitude: "12/1 18/1 3000/100", GPSLongitudeRef: "E", GPSLongitude: "76/1 39/1 0/1" },
    })
    .toBuffer();
}

const put = (u: { url: string; headers: Record<string, string> }, body: Buffer) => fetch(u.url, { method: "PUT", body, headers: u.headers });

describe("files and photos in object storage", () => {
  let app: INestApplication;
  let pm: Agent;
  let site: Agent;
  let other: Agent;
  let projectId: string;
  let entryIds: string[];
  const url = (p: string) => `/api/v1/projects/${projectId}${p}`;

  beforeAll(async () => {
    app = await createTestApp();
    pm = await loginAs(app, "pm@navkar.demo");
    site = await loginAs(app, "site@navkar.demo");
    other = await loginAs(app, "owner@otherco.demo");
    const projects = (await pm.get("/api/v1/projects").expect(200)).body as { id: string; vertical: string }[];
    projectId = projects.find((p) => p.vertical === "building")!.id;
    const entries = (await pm.get(url("/progress-entries?limit=2")).expect(200)).body as { id: string }[];
    entryIds = entries.map((e) => e.id);
    expect(entryIds).toHaveLength(2);
  });
  afterAll(async () => {
    await app.close();
  });

  it("uploads straight to storage, reads EXIF time and position, and attaches one file to every entry", async () => {
    const jpeg = await geotaggedJpeg();
    const r = await site
      .post(url("/media/uploads"))
      .send({ entityType: "progress_entry", entityIds: entryIds, files: [{ fileName: "slab.jpg", size: jpeg.length, contentType: "image/jpeg" }] })
      .expect(201);
    const upload = r.body.uploads[0];
    expect(upload.url).toMatch(/^http:\/\/localhost:9010\/pmis-files-test\//);

    // Not visible until completed.
    const before = (await pm.get(url("/progress-entries?limit=2")).expect(200)).body as { photos: unknown[] }[];
    expect(before.flatMap((e) => e.photos).some((p) => (p as { id: string }).id === upload.mediaId)).toBe(false);

    expect((await put(upload, jpeg)).status).toBe(200);
    const done = await site
      .post(url("/media/complete"))
      .send({ mediaIds: [upload.mediaId] })
      .expect(201);
    expect(done.body.media).toEqual([{ id: upload.mediaId, status: "ready" }]);
    // Completing again is harmless.
    await site
      .post(url("/media/complete"))
      .send({ mediaIds: [upload.mediaId] })
      .expect(201);

    const list = (await pm.get(url("/progress-entries?limit=2")).expect(200)).body as { id: string; photos: Record<string, unknown>[] }[];
    for (const e of list) {
      expect(e.photos.find((p) => p.id === upload.mediaId)).toMatchObject({
        fileName: "slab.jpg",
        mimeType: "image/jpeg",
        width: 3000,
        height: 2000,
        takenAt: "2026-12-10T08:33:22.000Z",
        lat: 12.308333,
        lon: 76.65,
        author: "Ravi Kumar",
      });
    }

    const geo = (await pm.get(url("/media/geo")).expect(200)).body as { features: { geometry: { coordinates: number[] }; properties: { id: string; items: string | null } }[] };
    const pin = geo.features.find((f) => f.properties.id === upload.mediaId)!;
    expect(pin.geometry.coordinates).toEqual([76.65, 12.308333]);
    expect(pin.properties.items).toBeTruthy();
    expect(geo.features.filter((f) => f.properties.id === upload.mediaId)).toHaveLength(1);

    const thumb = await pm.get(url(`/media/${upload.mediaId}?variant=thumb`)).expect(302);
    expect(thumb.headers["cache-control"]).toMatch(/^private, max-age=\d+$/);
    const t = await fetch(thumb.headers.location!);
    expect(t.headers.get("content-type")).toBe("image/webp");
    const tm = await sharp(Buffer.from(await t.arrayBuffer())).metadata();
    expect([tm.width, tm.height]).toEqual([480, 320]);

    const preview = await fetch((await pm.get(url(`/media/${upload.mediaId}`)).expect(302)).headers.location!);
    expect((await sharp(Buffer.from(await preview.arrayBuffer())).metadata()).width).toBe(1920);

    const original = await fetch((await pm.get(url(`/media/${upload.mediaId}?variant=original`)).expect(302)).headers.location!);
    expect(original.headers.get("content-disposition")).toMatch(/^attachment; filename="slab.jpg"/);
    expect(Buffer.compare(Buffer.from(await original.arrayBuffer()), jpeg)).toBe(0);

    await pm.get(url(`/media/${upload.mediaId}?variant=huge`)).expect(400);
    await other.get(url(`/media/${upload.mediaId}`)).expect(404);
    await other.get(url("/media/geo")).expect(404);
  });

  it("rejects a file that is not an image and removes its bytes, keeping the good files of the same upload", async () => {
    const jpeg = await geotaggedJpeg();
    const fake = Buffer.from("this is not an image at all");
    const r = await pm
      .post(url("/media/uploads"))
      .send({
        entityType: "progress_entry",
        entityIds: [entryIds[0]],
        files: [
          { fileName: "good.jpg", size: jpeg.length, contentType: "image/jpeg" },
          { fileName: "fake.png", size: fake.length, contentType: "image/png" },
          { fileName: "never-sent.png", size: 100, contentType: "image/png" },
        ],
      })
      .expect(201);
    const [good, bad, missing] = r.body.uploads;
    await put(good, jpeg);
    await put(bad, fake);
    // Storage refuses bytes that do not match the signed size.
    expect((await put(missing, Buffer.alloc(200, 1))).status).toBe(403);

    const done = await pm
      .post(url("/media/complete"))
      .send({ mediaIds: [good.mediaId, bad.mediaId, missing.mediaId] })
      .expect(201);
    const byId = Object.fromEntries((done.body.media as { id: string; status: string; error?: string }[]).map((m) => [m.id, m]));
    expect(byId[good.mediaId]).toEqual({ id: good.mediaId, status: "ready" });
    expect(byId[bad.mediaId]).toMatchObject({ status: "rejected", error: "fake.png: not a JPEG, PNG or WebP photo" });
    expect(byId[missing.mediaId]).toMatchObject({ status: "rejected", error: "never-sent.png: the upload did not finish" });

    const storage = app.get(StorageService);
    const key = new URL(bad.url).pathname.replace(/^\/pmis-files-test\//, "");
    expect(await storage.head(key)).toBeNull();
    await pm.get(url(`/media/${bad.mediaId}`)).expect(404);
    await pm
      .post(url("/media/complete"))
      .send({ mediaIds: [bad.mediaId] })
      .expect(404);
  });

  it("checks type, size, records and roles before issuing upload links", async () => {
    const file = { fileName: "a.jpg", size: 1000, contentType: "image/jpeg" };
    const body = (over: object) => ({ entityType: "progress_entry", entityIds: [entryIds[0]], files: [file], ...over });
    await pm
      .post(url("/media/uploads"))
      .send(body({ files: [{ ...file, contentType: "image/gif" }] }))
      .expect(400);
    await pm
      .post(url("/media/uploads"))
      .send(body({ files: [{ ...file, size: 16 * 1024 * 1024 }] }))
      .expect(400);
    await pm
      .post(url("/media/uploads"))
      .send(body({ files: Array.from({ length: 13 }, () => file) }))
      .expect(400);
    await pm
      .post(url("/media/uploads"))
      .send(body({ entityType: "boq_item" }))
      .expect(400);
    await pm
      .post(url("/media/uploads"))
      .send(body({ entityIds: ["00000000-0000-4000-8000-000000000000"] }))
      .expect(404);
    await other.post(url("/media/uploads")).send(body({})).expect(404);
  });

  it("removes uploads that were never completed", async () => {
    const r = await pm
      .post(url("/media/uploads"))
      .send({ entityType: "progress_entry", entityIds: [entryIds[0]], files: [{ fileName: "late.png", size: 10, contentType: "image/png" }] })
      .expect(201);
    const upload = r.body.uploads[0];
    await put(upload, Buffer.alloc(10, 3));
    const swept = await app.get(MediaService).sweepPending(new Date(Date.now() + 60_000));
    expect(swept).toBeGreaterThanOrEqual(1);
    await pm
      .post(url("/media/complete"))
      .send({ mediaIds: [upload.mediaId] })
      .expect(404);
    const key = new URL(upload.url).pathname.replace(/^\/pmis-files-test\//, "");
    expect(await app.get(StorageService).head(key)).toBeNull();
  });
});
