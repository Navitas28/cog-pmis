import { ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from "@nestjs/common";
import { ADMIN_ROLE, inSentence, withLabels } from "@pmis/shared";
import { type SQL, sql } from "drizzle-orm";
import { AuditService } from "../common/audit.service";
import { InjectDb, type Db } from "../common/db.module";
import { projectLabels } from "../common/labels";
import type { RequestContext } from "../common/request-context";
import type { DbOrTx } from "../imports/adapter";
import { projectImportFileKey, projectPrefix } from "../storage/keys";
import { StorageService } from "../storage/storage.service";
import { ProjectAccessService } from "./project-access.service";

/** What goes with a project when it is deleted, for the confirmation: each kind as a phrase with its count, "3 locations". */
export interface ProjectDeletionPreview {
  holds: string[];
}

/** Records the confirmation names, work and money first. Everything else in the project goes too. */
const HOLDS: { table: string; label: string; where?: SQL }[] = [
  { table: "running_bills", label: "running_bill" },
  { table: "client_orders", label: "client_order" },
  { table: "client_invoices", label: "client_invoice" },
  { table: "cash_transactions", label: "receipt", where: sql`direction = 'inflow'` },
  { table: "vendor_orders", label: "vendor_order" },
  { table: "vendor_invoices", label: "vendor_invoice" },
  { table: "vendor_payments", label: "vendor_payment" },
  { table: "expenses", label: "expense" },
  { table: "progress_entries", label: "progress_entry" },
  { table: "measurements", label: "measurement" },
  { table: "boq_items", label: "boq_item" },
  { table: "variations", label: "variation" },
  { table: "location_nodes", label: "location" },
  { table: "activities", label: "activity" },
  { table: "periods", label: "period" },
  { table: "design_files", label: "design_file" },
  { table: "observations", label: "observation" },
  { table: "snags", label: "snag" },
  { table: "tasks", label: "task" },
  { table: "comments", label: "comment" },
];

/**
 * Tables emptied before the project itself, each before the ones it points at. Their rows, or the lines under them,
 * name other records of the project through foreign keys that do not cascade, so the project's own cascade would be
 * refused. A new table with such a key goes in here; the test that deletes the demo projects fails until it does.
 */
const FIRST = [
  "cash_transactions",
  "client_invoices",
  "running_bills",
  "measurements",
  "vendor_payments",
  "vendor_invoices",
  "vendor_orders",
  "vendor_proposals",
  "purchase_requests",
  "expenses",
  "client_orders",
  "client_proposals",
  "periods",
  "snags",
];

/**
 * Deletes any project for good, with everything in it and its files (ADR 0049). Only an admin may; it is the role
 * that decides, not a module action, so no custom role can be given it.
 */
@Injectable()
export class ProjectDeletionService {
  private readonly log = new Logger("ProjectDeletion");

  constructor(
    @InjectDb() private readonly db: Db,
    private readonly audit: AuditService,
    private readonly access: ProjectAccessService,
    private readonly storage: StorageService,
  ) {}

  async preview(ctx: RequestContext, projectId: string): Promise<ProjectDeletionPreview> {
    this.requireAdmin(ctx);
    await this.access.get(ctx, projectId);
    const { label } = await projectLabels(this.db, ctx.tenantId, projectId);
    return { holds: await this.holds(this.db, ctx.tenantId, projectId, label) };
  }

  async remove(ctx: RequestContext, projectId: string): Promise<void> {
    this.requireAdmin(ctx);
    await this.access.get(ctx, projectId);
    const prefixes = await this.db.transaction(async (tx) => {
      // The project's imports first: a save holds its batch and then needs the project, so taking them in the other
      // order could deadlock. This waits for a save under way.
      const batches = (await tx.execute(sql`select status from import_batches where project_id = ${projectId} and tenant_id = ${ctx.tenantId} for update`)).rows as { status: string }[];
      // A record being added holds a key lock on the project row (its foreign key), so the deletion waits for it, and
      // one added meanwhile waits for the deletion and then fails because the project is gone.
      const [project] = (
        await tx.execute(sql`
          select id, code, name, vertical, city, status, start_date, end_date, customer_party_id, created_at
          from projects where id = ${projectId} and tenant_id = ${ctx.tenantId} for update`)
      ).rows;
      if (!project) throw new NotFoundException("Project not found");
      const { label } = await projectLabels(tx, ctx.tenantId, projectId);
      const imports = (await tx.execute(sql`select id, status from project_imports where project_id = ${projectId} and tenant_id = ${ctx.tenantId}`)).rows as { id: string; status: string }[];
      if ([...imports, ...batches].some((i) => i.status === "committing")) throw new ConflictException(withLabels("This {project} is still being imported. Try again when the import has finished.", label));

      const holds = await this.holds(tx, ctx.tenantId, projectId, label);
      for (const table of FIRST) await tx.execute(sql`delete from ${sql.identifier(table)} where project_id = ${projectId} and tenant_id = ${ctx.tenantId}`);
      await tx.execute(sql`delete from projects where id = ${projectId} and tenant_id = ${ctx.tenantId}`);
      await this.audit.record(ctx, { action: "delete", entityType: "project", entityId: projectId, before: { ...project, holds } }, tx);
      return [projectPrefix(ctx.tenantId, projectId), ...imports.map((i) => projectImportFileKey(ctx.tenantId, i.id, "schedule.json").replace(/[^/]+$/, ""))];
    });
    // After the commit, so a failure in storage never leaves records pointing at files that are gone. Jobs still
    // queued for the project find no record when they run and stop there.
    for (const prefix of prefixes) {
      await this.storage.deletePrefix(prefix).catch((e: Error) => this.log.warn(`Files of deleted project ${projectId} not removed under ${prefix}: ${e.message}`));
    }
  }

  private requireAdmin(ctx: RequestContext) {
    if (ctx.access.role.key !== ADMIN_ROLE) throw new ForbiddenException("Your role does not allow this");
  }

  /** What the project holds, as phrases, kinds with none left out. */
  private async holds(db: DbOrTx, tenantId: string, projectId: string, label: (key: string, form: "one" | "many") => string): Promise<string[]> {
    const counts = HOLDS.map((h, i) => sql`select ${sql.raw(String(i))} as i, count(*)::int as n from ${sql.identifier(h.table)} where project_id = ${projectId} and tenant_id = ${tenantId} and ${h.where ?? sql`true`}`);
    const res = await db.execute(sql`${sql.join(counts, sql` union all `)} order by i`);
    return (res.rows as { i: number; n: number }[]).filter((r) => r.n > 0).map(({ i, n }) => `${n} ${inSentence(label(HOLDS[i]!.label, n === 1 ? "one" : "many"))}`);
  }
}
