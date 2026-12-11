/**
 * Brings files stored before object storage (ADR 0008) up to date: copies each from the old local folder
 * (STORAGE_DIR, default <repo>/storage) into the bucket under the current key layout, then reads its EXIF data and
 * renders the thumbnail and preview. Safe to run again; files that already have a thumbnail are skipped.
 *
 *   npm run media:backfill -w @pmis/api
 */
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { and, eq, isNull } from "drizzle-orm";
import { connectDb, databaseLabel } from "../db/client";
import { media, projects } from "../db/schema";
import { mediaPrefix } from "../storage/keys";
import { StorageService } from "../storage/storage.service";
import { imageTypeOf, processImage } from "./image";

function legacyRoot() {
  if (process.env.STORAGE_DIR) return path.resolve(process.env.STORAGE_DIR);
  for (let dir = process.cwd(); ; dir = path.dirname(dir)) {
    if (existsSync(path.join(dir, "package-lock.json"))) return path.join(dir, "storage");
    if (path.dirname(dir) === dir) return path.join(process.cwd(), "storage");
  }
}

async function main() {
  const { db, pool } = await connectDb();
  const storage = new StorageService();
  const root = legacyRoot();
  const rows = await db
    .select({ m: media, timeZone: projects.timezone })
    .from(media)
    .innerJoin(projects, eq(projects.id, media.projectId))
    .where(and(eq(media.status, "ready"), isNull(media.thumbKey)));
  let done = 0;
  const failed: string[] = [];
  for (const { m, timeZone } of rows) {
    try {
      let bytes: Buffer;
      if (await storage.head(m.storageKey)) bytes = await storage.get(m.storageKey);
      else {
        const file = path.resolve(root, m.storageKey);
        if (!file.startsWith(root + path.sep) || !existsSync(file)) throw new Error(`not in the bucket or in ${root}`);
        bytes = await fs.readFile(file);
      }
      const type = imageTypeOf(bytes);
      if (!type) throw new Error("not an image");
      const facts = await processImage(bytes, timeZone);
      const base = mediaPrefix(m.tenantId, m.projectId, m.id);
      const key = `${base}original.${type.ext}`;
      await storage.put(key, bytes, type.mime);
      await storage.put(`${base}thumb.webp`, facts.variants.thumb, "image/webp");
      await storage.put(`${base}preview.webp`, facts.variants.preview, "image/webp");
      await db
        .update(media)
        .set({
          storageKey: key,
          thumbKey: `${base}thumb.webp`,
          previewKey: `${base}preview.webp`,
          mimeType: type.mime,
          sizeBytes: bytes.length,
          width: facts.width,
          height: facts.height,
          takenAt: m.takenAt ?? facts.takenAt,
          lat: m.lat ?? (facts.lat === null ? null : String(facts.lat)),
          lon: m.lon ?? (facts.lon === null ? null : String(facts.lon)),
        })
        .where(and(eq(media.id, m.id), eq(media.tenantId, m.tenantId)));
      if (key !== m.storageKey && (await storage.head(m.storageKey))) await storage.delete([m.storageKey]);
      done++;
    } catch (e) {
      failed.push(`${m.id} ${m.fileName}: ${(e as Error).message}`);
    }
  }
  await pool.end();
  console.log(`Backfilled ${done} of ${rows.length} file(s) in ${databaseLabel()} into bucket ${storage.config.bucket}.`);
  for (const f of failed) console.log(`  failed ${f}`);
  if (failed.length) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
