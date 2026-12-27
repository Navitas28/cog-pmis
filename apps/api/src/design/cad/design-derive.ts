import { Injectable, Logger, type OnApplicationBootstrap } from "@nestjs/common";
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { sql } from "drizzle-orm";
import type { CadDrawing, DerivationStatus, DerivationSummary, DerivationView } from "@pmis/shared";
import { InjectDb, type Db } from "../../common/db.module";
import { inTransaction } from "../../jobs/in-transaction";
import { DEFAULT_QUEUE_OPTIONS, JobsService, type JobInfo } from "../../jobs/jobs.service";
import { designDerivedKey, designVersionPrefix, DERIVED_FILES } from "../../storage/keys";
import { StorageService } from "../../storage/storage.service";
import { CadConversionError, CadConverter } from "./cad-converter.port";

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/** Queue of the derivation job; its payload is ids only. */
export const DESIGN_DERIVE_QUEUE = "design.derive";
export interface DesignDeriveJob {
  tenantId: string;
  projectId: string;
  versionId: string;
}

/** Retries after the first attempt, as in DEFAULT_QUEUE_OPTIONS (three); after the last one the derivation is failed. */
const LAST_RETRY = 3;
export const NOT_SET_UP = "The drawing preview is not set up on this server. Download the file to open it.";

/** Whether a file name is one the converter takes. */
export const isCadFile = (fileName: string) => /\.(dwg|dxf)$/i.test(fileName);

/**
 * A `running` derivation this old has no one working on it: the job's expiry has passed, and so has the longest wait
 * before a retry, which would have set `started_at` again.
 */
const STALLED_AFTER_MS = (DEFAULT_QUEUE_OPTIONS.expireInSeconds + 5 * 60) * 1000;
const STALLED = "Preparing the drawing stopped before it finished.";

export const isStalled = (status: string, startedAt: Date | string | null) => status === "running" && startedAt !== null && Date.now() - new Date(startedAt).getTime() > STALLED_AFTER_MS;

export function derivationView(row: { status: string; error: string | null; summary: unknown; thumbnail: boolean; startedAt: Date | string | null } | null): DerivationView | null {
  if (!row) return null;
  // Shown as failed, so the screen offers "Try again".
  if (isStalled(row.status, row.startedAt)) return { status: "failed", error: STALLED, summary: null, hasThumbnail: false };
  return { status: row.status as DerivationStatus, error: row.error, summary: (row.summary as DerivationSummary | null) ?? null, hasThumbnail: row.thumbnail };
}

/**
 * Derived files of design versions (ADR 0037). Completing an upload of a DWG or DXF queues one job in the same
 * transaction; the job downloads the bytes, asks the converter (a port), checks what comes back, keeps the drawing
 * document, the thumbnail and (for DWG) the converted DXF beside the version, and marks the derivation ready.
 */
@Injectable()
export class DesignDerive implements OnApplicationBootstrap {
  private readonly log = new Logger("DesignDerive");

  constructor(
    @InjectDb() private readonly db: Db,
    private readonly jobs: JobsService,
    private readonly storage: StorageService,
    private readonly converter: CadConverter,
  ) {}

  async onApplicationBootstrap() {
    await this.jobs.work<DesignDeriveJob>(DESIGN_DERIVE_QUEUE, (payload, job) => this.run(payload, job));
    // Drawings uploaded before there was a converter (or seeded) get their derivation now; one that fails here must not stop the API.
    await this.backfill().catch((e: unknown) => this.log.warn(`Could not queue derivations of earlier drawings: ${e instanceof Error ? e.message : String(e)}`));
  }

  /**
   * Queues a derivation for every DWG or DXF version that has none, at most `limit` per start, so a deployment that
   * gets the converter later (or earlier versions of the design module) catch up by themselves. Safe on many API
   * instances at once: a version is queued by whoever inserts its derivation row first.
   */
  async backfill(limit = 200): Promise<number> {
    if (!this.converter.configured) return 0;
    const rows = (await this.db.execute(sql`
      select v.id, v.tenant_id, f.project_id from design_versions v
      join design_files f on f.id = v.file_id and f.tenant_id = v.tenant_id
      where v.ready and v.file_name ~* '[.](dwg|dxf)$'
        and not exists (select 1 from design_derivations d where d.version_id = v.id and d.tenant_id = v.tenant_id)
      order by v.uploaded_at desc limit ${limit}
    `)).rows as { id: string; tenant_id: string; project_id: string }[];
    let queued = 0;
    for (const r of rows) {
      await this.db.transaction(async (tx) => {
        const ins = await tx.execute(sql`insert into design_derivations (tenant_id, version_id, status) values (${r.tenant_id}, ${r.id}, 'queued') on conflict (version_id) do nothing returning id`);
        if (!ins.rows.length) return;
        await this.jobs.send<DesignDeriveJob>(DESIGN_DERIVE_QUEUE, { tenantId: r.tenant_id, projectId: r.project_id, versionId: r.id }, inTransaction(tx));
        queued++;
      });
    }
    return queued;
  }

  /**
   * Starts (or restarts) the derivation of a version inside the caller's transaction. Without a converter the
   * derivation is `unsupported` with a message, and "Try again" works once one is set up.
   */
  async enqueue(tx: Tx, tenantId: string, projectId: string, versionId: string) {
    const ready = this.converter.configured;
    await tx.execute(sql`
      insert into design_derivations (tenant_id, version_id, status, error, summary, converter, started_at, finished_at)
      values (${tenantId}, ${versionId}, ${ready ? "queued" : "unsupported"}, ${ready ? null : NOT_SET_UP}, null, null, null, ${ready ? null : sql`now()`})
      on conflict (version_id) do update set status = excluded.status, error = excluded.error, summary = null, converter = null, started_at = null, finished_at = excluded.finished_at
    `);
    if (ready) await this.jobs.send<DesignDeriveJob>(DESIGN_DERIVE_QUEUE, { tenantId, projectId, versionId }, inTransaction(tx));
  }

  /** Runs one job. Throws only to be retried; every final outcome is written to the derivation row. */
  async run(job: DesignDeriveJob, info?: Pick<JobInfo, "retryCount">): Promise<void> {
    const { tenantId, projectId, versionId } = job;
    const [v] = (await this.db.execute(sql`
      select v.storage_key, v.file_name from design_versions v join design_files f on f.id = v.file_id and f.tenant_id = v.tenant_id
      where v.id = ${versionId} and v.tenant_id = ${tenantId} and f.project_id = ${projectId} and v.ready
    `)).rows as { storage_key: string; file_name: string }[];
    // The version was deleted while the job waited: nothing to do.
    if (!v) return;
    // Everything after this point is inside the `try`: a failure in storage or in the database must end as `queued` or
    // `failed` too, or the row stays `running` and "Try again" is refused.
    try {
      await this.db.execute(sql`update design_derivations set status = 'running', started_at = now(), error = null where version_id = ${versionId} and tenant_id = ${tenantId}`);

      const bytes = await this.storage.get(v.storage_key);
      const bundle = await this.converter.derive(bytes, v.file_name);

      const files = [
        { kind: "drawing" as const, body: gzipSync(bundle.drawingJson), type: "application/gzip" },
        { kind: "thumbnail" as const, body: bundle.thumbnail, type: "image/png" },
        ...(bundle.convertedDxf ? [{ kind: "converted_dxf" as const, body: bundle.convertedDxf, type: "application/dxf" }] : []),
      ];
      for (const f of files) await this.storage.put(designDerivedKey(tenantId, projectId, versionId, f.kind), f.body, f.type);

      const summary = summaryOf(bundle.drawing);
      const kept = await this.db.transaction(async (tx) => {
        // The row is locked while the artifacts are written: a version deleted right now removes them with its prefix.
        const live = (await tx.execute(sql`select 1 from design_versions where id = ${versionId} and tenant_id = ${tenantId} for share`)).rows.length > 0;
        if (!live) return false;
        for (const f of files) {
          await tx.execute(sql`
            insert into design_artifacts (tenant_id, version_id, kind, storage_key, size_bytes, sha256)
            values (${tenantId}, ${versionId}, ${f.kind}, ${designDerivedKey(tenantId, projectId, versionId, f.kind)}, ${f.body.length}, ${createHash("sha256").update(f.body).digest("hex")})
            on conflict (version_id, kind) do update set storage_key = excluded.storage_key, size_bytes = excluded.size_bytes, sha256 = excluded.sha256
          `);
        }
        // A re-derived DWG no longer has a converted DXF when the new run made none: drop the stale row.
        if (!bundle.convertedDxf) await tx.execute(sql`delete from design_artifacts where version_id = ${versionId} and tenant_id = ${tenantId} and kind = 'converted_dxf'`);
        await tx.execute(sql`
          update design_derivations set status = 'ready', error = null, converter = ${bundle.drawing.source.converter}, summary = ${JSON.stringify(summary)}::jsonb, finished_at = now()
          where version_id = ${versionId} and tenant_id = ${tenantId}
        `);
        return true;
      });
      if (!kept) {
        try {
          await this.storage.deletePrefix(`${designVersionPrefix(tenantId, projectId, versionId)}derived/`);
        } catch (e) {
          this.log.warn(`Could not remove derived files of deleted version ${versionId}: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
    } catch (e) {
      // The person gets a general message for anything else, so the log keeps what really happened.
      if (!(e instanceof CadConversionError)) this.log.error(`Could not prepare version ${versionId}: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`);
      const err = e instanceof CadConversionError ? e : new CadConversionError("The drawing could not be prepared.", true);
      if (err.retryable && (info?.retryCount ?? 0) < LAST_RETRY) {
        await this.db.execute(sql`update design_derivations set status = 'queued', error = ${err.message} where version_id = ${versionId} and tenant_id = ${tenantId}`);
        throw err;
      }
      // 415 is a kind of file we do not draw; everything else is a failure with a message.
      const status: DerivationStatus = err.status === 415 ? "unsupported" : "failed";
      await this.db.execute(sql`update design_derivations set status = ${status}, error = ${err.message}, finished_at = now() where version_id = ${versionId} and tenant_id = ${tenantId}`);
      return;
    }
  }

  /** The derived file's storage key for a version of a project, or null when there is none. Callers check access first. */
  async artifactKey(tenantId: string, versionId: string, kind: keyof typeof DERIVED_FILES): Promise<string | null> {
    const r = (await this.db.execute(sql`select storage_key from design_artifacts where tenant_id = ${tenantId} and version_id = ${versionId} and kind = ${kind}`)).rows as { storage_key: string }[];
    return r[0]?.storage_key ?? null;
  }
}

export function summaryOf(d: CadDrawing): DerivationSummary {
  return {
    release: d.source.release,
    layers: d.layers.length,
    unitName: d.units.unitName,
    metresPerUnit: d.units.metresPerUnit,
    warnings: d.warnings.slice(0, 20),
    unsupported: d.stats.unsupported,
    xrefs: d.stats.xrefs.slice(0, 20),
    layouts: d.layouts.slice(0, 20),
  };
}
