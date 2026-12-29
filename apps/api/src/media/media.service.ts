import { BadRequestException, Injectable, Logger, NotFoundException, type OnModuleDestroy, type OnModuleInit } from "@nestjs/common";
import { type MediaEntityType, type MediaSummary, type MediaUploadInput, type MediaVariant } from "@pmis/shared";
import { randomUUID } from "node:crypto";
import { and, eq, inArray, lt, sql } from "drizzle-orm";
import { AuditService } from "../common/audit.service";
import { InjectDb, type Db } from "../common/db.module";
import type { RequestContext } from "../common/request-context";
import { dailyNotes, media, mediaLinks, progressEntries, snags } from "../db/schema";
import { ProjectAccessService } from "../projects/project-access.service";
import { mediaPrefix, projectPrefix } from "../storage/keys";
import { StorageService } from "../storage/storage.service";
import { imageTypeOf, processImage } from "./image";

/** Uploads not completed within this time are removed with their bytes. */
const PENDING_TTL_MS = 24 * 60 * 60 * 1000;
const SWEEP_EVERY_MS = 60 * 60 * 1000;

const EXT: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

type Row = typeof media.$inferSelect;

/** Photos of snags and of their fixes: reached only through the snag's own endpoints, with its permissions (ADR 0033). */
const SNAG_TYPES: MediaEntityType[] = ["snag", "snag_fix"];
const snagTypeList = sql`('snag', 'snag_fix')`;

/** The record a file must be attached to, for an endpoint that serves one record's files only. */
export interface MediaOwner {
  types: MediaEntityType[];
  id: string;
}

/**
 * Files and photos (ADR 0008). Browsers upload straight to object storage with signed links; the server then
 * checks each file's bytes, reads EXIF time and position, renders a thumbnail and a preview, and attaches the file
 * to its records. Downloads are short-lived signed links, so bytes never pass through the API.
 */
@Injectable()
export class MediaService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(MediaService.name);
  private sweeper?: NodeJS.Timeout;

  constructor(
    @InjectDb() private readonly db: Db,
    private readonly access: ProjectAccessService,
    private readonly audit: AuditService,
    private readonly storage: StorageService,
  ) {}

  onModuleInit() {
    if (process.env.NODE_ENV === "test") return;
    this.sweeper = setInterval(() => void this.sweepPending().catch((e) => this.log.warn(`Sweep of unfinished uploads failed: ${e}`)), SWEEP_EVERY_MS);
    this.sweeper.unref();
  }

  onModuleDestroy() {
    clearInterval(this.sweeper);
  }

  /** Step 1: records the files as pending and returns one signed upload link per file. */
  async createUploads(ctx: RequestContext, projectId: string, input: MediaUploadInput) {
    await this.access.get(ctx, projectId);
    const entityIds = [...new Set(input.entityIds)];
    await this.assertEntities(ctx, projectId, input.entityType, entityIds);
    const files = input.files.map((f) => {
      const id = randomUUID();
      return { id, key: `${mediaPrefix(ctx.tenantId, projectId, id)}original.${EXT[f.contentType]}`, ...f };
    });
    await this.db.transaction(async (tx) => {
      await tx.insert(media).values(
        files.map((f) => ({
          id: f.id,
          tenantId: ctx.tenantId,
          projectId,
          status: "pending",
          storageKey: f.key,
          fileName: f.fileName,
          mimeType: f.contentType,
          sizeBytes: f.size,
          createdBy: ctx.identityId,
        })),
      );
      await tx.insert(mediaLinks).values(files.flatMap((f) => entityIds.map((entityId) => ({ tenantId: ctx.tenantId, mediaId: f.id, entityType: input.entityType, entityId }))));
    });
    return {
      uploads: await Promise.all(
        files.map(async (f) => ({ mediaId: f.id, method: "PUT" as const, url: await this.storage.uploadUrl(f.key, f.size, f.contentType), headers: { "content-type": f.contentType } })),
      ),
    };
  }

  /**
   * Step 2: checks each uploaded file and makes it visible. A file that is missing, has another size than
   * announced, or is not really an image is removed and reported; the others still complete.
   */
  async complete(ctx: RequestContext, projectId: string, mediaIds: string[], owner?: MediaOwner) {
    const project = await this.access.get(ctx, projectId);
    await this.assertOwner(ctx, mediaIds, owner);
    const rows = await this.db
      .select()
      .from(media)
      .where(and(eq(media.tenantId, ctx.tenantId), eq(media.projectId, projectId), inArray(media.id, [...new Set(mediaIds)])));
    if (rows.length !== new Set(mediaIds).size) throw new NotFoundException("Upload not found");
    const results: { id: string; status: "ready" | "rejected"; error?: string }[] = [];
    for (const row of rows) {
      if (row.status === "ready") {
        results.push({ id: row.id, status: "ready" });
        continue;
      }
      const error = await this.process(row, project.timezone).catch((e: Error) => e.message);
      if (error) {
        await this.remove(row);
        results.push({ id: row.id, status: "rejected", error: `${row.fileName}: ${error}` });
      } else results.push({ id: row.id, status: "ready" });
    }
    const ready = results.filter((r) => r.status === "ready").map((r) => r.id);
    if (ready.length) {
      await this.audit.record(ctx, { action: "add_media", entityType: "media", entityId: ready[0], after: { media: ready, files: rows.filter((r) => ready.includes(r.id)).map((r) => r.fileName) } });
    }
    return { media: results };
  }

  /** Verifies the uploaded bytes and stores the derived variants. Returns an error message, or null when accepted. */
  private async process(row: Row, timeZone: string): Promise<string | null> {
    const head = await this.storage.head(row.storageKey);
    if (!head) return "the upload did not finish";
    if (head.size !== row.sizeBytes) return "the uploaded size does not match";
    const bytes = await this.storage.get(row.storageKey);
    const type = imageTypeOf(bytes);
    if (!type) return "not a JPEG, PNG or WebP photo";
    let facts;
    try {
      facts = await processImage(bytes, timeZone);
    } catch {
      return "the image could not be read";
    }
    const base = row.storageKey.slice(0, row.storageKey.lastIndexOf("/") + 1);
    const thumbKey = `${base}thumb.webp`;
    const previewKey = `${base}preview.webp`;
    await Promise.all([this.storage.put(thumbKey, facts.variants.thumb, "image/webp"), this.storage.put(previewKey, facts.variants.preview, "image/webp")]);
    await this.db
      .update(media)
      .set({
        status: "ready",
        mimeType: type.mime,
        thumbKey,
        previewKey,
        width: facts.width,
        height: facts.height,
        takenAt: facts.takenAt,
        lat: facts.lat === null ? null : String(facts.lat),
        lon: facts.lon === null ? null : String(facts.lon),
      })
      .where(and(eq(media.id, row.id), eq(media.tenantId, row.tenantId)));
    return null;
  }

  /** A signed link to one variant of a ready file. Thumbnail and preview fall back to the original for older files. */
  async url(ctx: RequestContext, projectId: string, mediaId: string, variant: MediaVariant, owner?: MediaOwner) {
    await this.access.get(ctx, projectId);
    if (!/^[0-9a-f-]{36}$/i.test(mediaId)) throw new NotFoundException("File not found");
    const m = await this.db.query.media.findFirst({ where: and(eq(media.id, mediaId), eq(media.projectId, projectId), eq(media.tenantId, ctx.tenantId), eq(media.status, "ready")) });
    if (!m) throw new NotFoundException("File not found");
    await this.assertOwner(ctx, [mediaId], owner);
    const key = variant === "thumb" ? m.thumbKey : variant === "preview" ? m.previewKey : null;
    const derived = Boolean(key);
    const stem = m.fileName.replace(/\.[^.]+$/, "");
    return this.storage.downloadUrl(key ?? m.storageKey, {
      contentType: derived ? "image/webp" : m.mimeType,
      fileName: derived ? `${stem}-${variant}.webp` : m.fileName,
      attachment: variant === "original",
    });
  }

  /** Ready files attached to the given records, keyed by record id. */
  async forEntities(ctx: RequestContext, entityType: MediaEntityType, entityIds: string[]) {
    const out = new Map<string, MediaSummary[]>();
    if (!entityIds.length) return out;
    const res = await this.db.execute(sql`
      select l.entity_id, m.id, m.file_name, m.mime_type, m.size_bytes, m.width, m.height, m.taken_at, m.lat, m.lon, m.created_at, i.name as author
      from media_links l
      join media m on m.id = l.media_id and m.tenant_id = l.tenant_id
      left join identities i on i.id = m.created_by
      where l.tenant_id = ${ctx.tenantId} and l.entity_type = ${entityType} and m.status = 'ready'
        and l.entity_id in (${sql.join(
          entityIds.map((id) => sql`${id}`),
          sql`, `,
        )})
      order by m.taken_at nulls last, m.created_at, m.id
    `);
    for (const r of res.rows as Record<string, unknown>[]) {
      const k = String(r.entity_id);
      if (!out.has(k)) out.set(k, []);
      out.get(k)!.push(summary(r));
    }
    return out;
  }

  /**
   * Geotagged photos of a project as GeoJSON points, newest first, with what they show.
   * A photo attached to several entries of one update appears once.
   */
  async geo(ctx: RequestContext, projectId: string) {
    await this.access.get(ctx, projectId);
    const res = await this.db.execute(sql`
      select m.id, m.file_name, m.mime_type, m.size_bytes, m.width, m.height, m.taken_at, m.lat, m.lon, m.created_at, i.name as author,
             min(pe.work_date)::text as work_date,
             string_agg(distinct b.code || ' ' || b.name, '; ') as items,
             string_agg(distinct n.name, '; ') as locations
      from media m
      left join identities i on i.id = m.created_by
      left join media_links l on l.media_id = m.id and l.entity_type = 'progress_entry'
      left join progress_entries pe on pe.id = l.entity_id and pe.tenant_id = m.tenant_id
      left join allocations a on a.id = pe.allocation_id
      left join boq_items b on b.id = a.boq_item_id
      left join location_nodes n on n.id = a.location_node_id
      where m.tenant_id = ${ctx.tenantId} and m.project_id = ${projectId} and m.status = 'ready' and m.lat is not null
        and not exists (select 1 from media_links s where s.media_id = m.id and s.tenant_id = m.tenant_id and s.entity_type in ${snagTypeList})
      group by m.id, i.name
      order by coalesce(m.taken_at, m.created_at) desc
      limit 2000
    `);
    return {
      type: "FeatureCollection" as const,
      features: (res.rows as Record<string, unknown>[]).map((r) => ({
        type: "Feature" as const,
        geometry: { type: "Point" as const, coordinates: [Number(r.lon), Number(r.lat)] },
        properties: { ...summary(r), workDate: (r.work_date as string) ?? null, items: (r.items as string) ?? null, locations: (r.locations as string) ?? null },
      })),
    };
  }

  /**
   * Removes uploads that were never completed, with any bytes that reached storage.
   * A housekeeping job for every company at once, so the list is not filtered by tenant; each row is removed by its
   * own tenant. No request reaches it, so no company sees another's rows (ADR 0046 records this exception).
   */
  async sweepPending(olderThan = new Date(Date.now() - PENDING_TTL_MS)) {
    const stale = await this.db
      .select()
      .from(media)
      .where(and(eq(media.status, "pending"), lt(media.createdAt, olderThan)))
      .limit(500);
    for (const row of stale) await this.remove(row);
    return stale.length;
  }

  /** Removes one file, with its bytes. The caller has checked the record it belongs to. */
  async deleteOne(ctx: RequestContext, mediaId: string) {
    const [row] = await this.db.select().from(media).where(and(eq(media.id, mediaId), eq(media.tenantId, ctx.tenantId)));
    if (!row) return;
    await this.remove(row);
    await this.audit.record(ctx, { action: "delete_media", entityType: "media", entityId: row.id, before: row });
  }

  /** Removes the files of one record, with their bytes. */
  async deleteOwned(ctx: RequestContext, owner: MediaOwner) {
    const rows = await this.db
      .selectDistinct({ media })
      .from(media)
      .innerJoin(mediaLinks, and(eq(mediaLinks.mediaId, media.id), eq(mediaLinks.tenantId, media.tenantId)))
      .where(and(eq(media.tenantId, ctx.tenantId), eq(mediaLinks.entityId, owner.id), inArray(mediaLinks.entityType, owner.types)));
    for (const r of rows) await this.remove(r.media);
  }

  /**
   * Refuses files the caller may not reach through this endpoint: with an owner, any file not attached to that record;
   * without one, any file of a snag.
   */
  private async assertOwner(ctx: RequestContext, mediaIds: string[], owner: MediaOwner | undefined) {
    const ids = [...new Set(mediaIds)];
    const links = await this.db
      .selectDistinct({ mediaId: mediaLinks.mediaId })
      .from(mediaLinks)
      .where(
        and(
          eq(mediaLinks.tenantId, ctx.tenantId),
          inArray(mediaLinks.mediaId, ids),
          owner ? and(eq(mediaLinks.entityId, owner.id), inArray(mediaLinks.entityType, owner.types)) : inArray(mediaLinks.entityType, SNAG_TYPES),
        ),
      );
    if (owner ? links.length !== ids.length : links.length > 0) throw new NotFoundException("File not found");
  }

  /** Deletes every stored file of a project. Used when a project is removed. */
  deleteProjectFiles(tenantId: string, projectId: string) {
    return this.storage.deletePrefix(projectPrefix(tenantId, projectId));
  }

  private async remove(row: Row) {
    const base = row.storageKey.slice(0, row.storageKey.lastIndexOf("/") + 1);
    if (base) await this.storage.deletePrefix(base);
    await this.db.delete(media).where(and(eq(media.id, row.id), eq(media.tenantId, row.tenantId)));
  }

  private async assertEntities(ctx: RequestContext, projectId: string, entityType: MediaEntityType, ids: string[]) {
    switch (entityType) {
      case "progress_entry": {
        const found = await this.db
          .select({ id: progressEntries.id })
          .from(progressEntries)
          .where(and(eq(progressEntries.tenantId, ctx.tenantId), eq(progressEntries.projectId, projectId), inArray(progressEntries.id, ids)));
        if (found.length !== ids.length) throw new NotFoundException("Progress entry not found");
        return;
      }
      case "snag":
      case "snag_fix": {
        const found = await this.db
          .select({ id: snags.id })
          .from(snags)
          .where(and(eq(snags.tenantId, ctx.tenantId), eq(snags.projectId, projectId), inArray(snags.id, ids)));
        if (found.length !== ids.length) throw new NotFoundException("Record not found");
        return;
      }
      case "daily_note": {
        const found = await this.db
          .select({ id: dailyNotes.id })
          .from(dailyNotes)
          .where(and(eq(dailyNotes.tenantId, ctx.tenantId), eq(dailyNotes.projectId, projectId), inArray(dailyNotes.id, ids)));
        if (found.length !== ids.length) throw new NotFoundException("Daily note not found");
        return;
      }
      default:
        throw new BadRequestException("Files cannot be attached to this record");
    }
  }
}

function summary(r: Record<string, unknown>): MediaSummary {
  return {
    id: String(r.id),
    fileName: String(r.file_name),
    mimeType: String(r.mime_type),
    sizeBytes: Number(r.size_bytes),
    width: r.width === null ? null : Number(r.width),
    height: r.height === null ? null : Number(r.height),
    takenAt: r.taken_at ? new Date(r.taken_at as string).toISOString() : null,
    lat: r.lat === null ? null : Number(r.lat),
    lon: r.lon === null ? null : Number(r.lon),
    createdAt: new Date(r.created_at as string).toISOString(),
    author: (r.author as string) ?? null,
  };
}
