import { Injectable, Logger, type OnApplicationBootstrap } from "@nestjs/common";
import { sql } from "drizzle-orm";
import { InjectDb, type Db } from "../common/db.module";
import { JobsService } from "../jobs/jobs.service";
import { designPrefix } from "../storage/keys";
import { StorageService } from "../storage/storage.service";
import { PENDING_TTL_MS } from "./design.service";

/** Queue and schedule name of the design sweep. Its payload is empty. */
export const DESIGN_SWEEP_QUEUE = "design.sweep";
/** Once a day at 02:30 UTC, a quiet hour for Indian projects. */
export const DESIGN_SWEEP_CRON = "30 2 * * *";

/**
 * Daily clean-up of design uploads (ADR 0035). Two things are left behind when an upload or a storage delete does not
 * finish: a version row that never became ready, and bytes in storage that no version row points at. Safe to run twice
 * and on many API instances at once: every step only removes what is already unwanted.
 */
@Injectable()
export class DesignSweep implements OnApplicationBootstrap {
  private readonly log = new Logger("DesignSweep");

  constructor(
    @InjectDb() private readonly db: Db,
    private readonly jobs: JobsService,
    private readonly storage: StorageService,
  ) {}

  async onApplicationBootstrap() {
    await this.jobs.work(DESIGN_SWEEP_QUEUE, () => this.run().then(() => undefined));
    await this.jobs.schedule(DESIGN_SWEEP_QUEUE, DESIGN_SWEEP_CRON);
  }

  /** Returns how many unfinished versions and how many orphan storage folders were removed. */
  async run(): Promise<{ versions: number; orphans: number }> {
    const versions = await this.dropUnfinishedVersions();
    const orphans = await this.dropOrphanFolders();
    if (versions || orphans) this.log.log(`Design sweep removed ${versions} unfinished version(s) and ${orphans} orphan storage folder(s)`);
    return { versions, orphans };
  }

  /** Version rows never completed within the day, their files with no other version, and then their bytes. */
  private async dropUnfinishedVersions(): Promise<number> {
    const cutoff = new Date(Date.now() - PENDING_TTL_MS);
    const stale = (await this.db.execute(sql`
      select v.id, v.tenant_id, f.project_id, v.file_id from design_versions v join design_files f on f.id = v.file_id and f.tenant_id = v.tenant_id
      where not v.ready and v.uploaded_at < ${cutoff}
    `)).rows as { id: string; tenant_id: string; project_id: string; file_id: string }[];
    if (!stale.length) return 0;
    await this.db.transaction(async (tx) => {
      for (const s of stale) {
        await tx.execute(sql`delete from design_versions where id = ${s.id} and tenant_id = ${s.tenant_id} and not ready`);
        await tx.execute(sql`delete from design_files f where f.id = ${s.file_id} and f.tenant_id = ${s.tenant_id} and not exists (select 1 from design_versions x where x.file_id = f.id and x.tenant_id = f.tenant_id)`);
      }
    });
    for (const s of stale) await this.removeBytes(`${designPrefix(s.tenant_id, s.project_id)}${s.id}/`);
    return stale.length;
  }

  /** Version folders in storage with no version row. A row is always written before its upload link is given out. */
  private async dropOrphanFolders(): Promise<number> {
    const projects = (await this.db.execute(sql`select tenant_id, id from projects order by id`)).rows as { tenant_id: string; id: string }[];
    let removed = 0;
    for (const p of projects) {
      const base = designPrefix(p.tenant_id, p.id);
      const folders = await this.storage.listFolders(base).catch((err) => {
        this.log.warn(`Could not list ${base}: ${err instanceof Error ? err.message : String(err)}`);
        return [] as string[];
      });
      if (!folders.length) continue;
      const known = new Set(
        ((await this.db.execute(sql`
          select v.id from design_versions v join design_files f on f.id = v.file_id and f.tenant_id = v.tenant_id
          where f.tenant_id = ${p.tenant_id} and f.project_id = ${p.id}
        `)).rows as { id: string }[]).map((r) => r.id),
      );
      for (const folder of folders) {
        const versionId = folder.slice(base.length, -1);
        if (versionId && !known.has(versionId) && (await this.removeBytes(folder))) removed++;
      }
    }
    return removed;
  }

  private async removeBytes(prefix: string): Promise<boolean> {
    try {
      await this.storage.deletePrefix(prefix);
      return true;
    } catch (err) {
      this.log.warn(`Could not delete ${prefix}: ${err instanceof Error ? err.message : String(err)}`);
      return false;
    }
  }
}
