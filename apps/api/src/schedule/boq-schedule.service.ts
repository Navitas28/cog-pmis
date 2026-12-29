import { BadRequestException, ConflictException, ForbiddenException, Injectable } from "@nestjs/common";
import { type boqScheduleInput, type BoqSchedulePreview, can, type DateSpan, type ImportBatchView, inSentence, type ScheduleOrigin } from "@pmis/shared";
import { sql } from "drizzle-orm";
import type { z } from "zod";
import { InjectDb, type Db } from "../common/db.module";
import { projectLabels } from "../common/labels";
import type { RequestContext } from "../common/request-context";
import type { Label } from "../imports/adapter";
import { ImportsService } from "../imports/imports.service";
import { ProjectAccessService } from "../projects/project-access.service";
import { type BoqScheduleItem, type BoqSchedulePlan, boqScheduleTable, planBoqSchedule } from "./boq-schedule";
import { boqScheduleBatch } from "./pending-links";

/**
 * Builds a project's schedule from its BOQ on tentative dates (ADR 0046): items become activities linked to
 * themselves, groups their summaries. Only while the project has no activities. Saved through the import engine as a
 * derived batch, so it is all or nothing, shows in the import log and can be reverted.
 */
@Injectable()
export class BoqScheduleService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly access: ProjectAccessService,
    private readonly imports: ImportsService,
  ) {}

  async preview(ctx: RequestContext, projectId: string): Promise<BoqSchedulePreview> {
    const project = await this.access.get(ctx, projectId);
    this.requireBoq(ctx);
    const { label } = await projectLabels(this.db, ctx.tenantId, projectId);
    const { blocked, plan } = await this.plan(ctx, projectId, label);
    return { blocked, start: project.startDate ?? null, finish: project.endDate ?? null, ...plan };
  }

  async build(ctx: RequestContext, projectId: string, input: z.output<typeof boqScheduleInput>): Promise<ImportBatchView> {
    await this.access.get(ctx, projectId);
    this.requireBoq(ctx);
    const { label } = await projectLabels(this.db, ctx.tenantId, projectId);
    const boq = label("boq", "one");
    const { blocked, plan } = await this.plan(ctx, projectId, label);
    if (blocked === "has_activities") throw new ConflictException(`This ${inSentence(label("project", "one"))} already has ${inSentence(label("activity", "many"))}. A ${inSentence(label("schedule", "one"))} is built from the ${boq} only while there are none.`);
    if (blocked === "no_items") throw new BadRequestException(`The ${boq} has no items yet.`);
    if (plan.revision !== input.revision) throw new ConflictException(`The ${boq} changed since this preview. Open it again.`);
    if (plan.problems.length) throw new BadRequestException(plan.problems[0]);

    const leaves = new Set(plan.rows.filter((r) => !r.isSummary).map((r) => r.code));
    const own = new Map<string, DateSpan>();
    for (const d of input.dates) {
      for (const code of d.codes) {
        if (!leaves.has(code)) throw new BadRequestException(`${code} is not an item that takes dates.`);
        if (own.has(code)) throw new BadRequestException(`${code} is given dates twice.`);
        own.set(code, { start: d.start, finish: d.finish });
      }
    }
    const table = boqScheduleTable(plan.rows, (code) => own.get(code) ?? { start: input.start, finish: input.finish });
    const batch = await this.imports.createDerivedBatch(ctx, {
      entity: "activity",
      projectId,
      tables: [{ name: "Activities", rows: table.rows }],
      mapping: table.mapping,
      fileName: `${label("schedule", "one")} from ${boq}`,
    });
    if (batch.counts.error) {
      const { rows } = await this.imports.rows(ctx, batch.id, { action: "error", offset: 0, limit: 1 });
      throw new BadRequestException(`Nothing was saved. ${rows[0]!.businessKey}: ${rows[0]!.issues[0]?.message ?? "not valid"}`);
    }
    return this.imports.commit(ctx, batch.id, { onlyIfEmpty: true });
  }

  /** Tentative while the BOQ build is the last schedule saved and no baseline is frozen. */
  async origin(ctx: RequestContext, projectId: string): Promise<ScheduleOrigin> {
    await this.access.get(ctx, projectId);
    const res = await this.db.execute(sql`
      select coalesce((
        select ${boqScheduleBatch("b")} from import_batches b
        where b.tenant_id = ${ctx.tenantId} and b.project_id = ${projectId} and b.entity = 'activity' and b.status = 'committed'
        order by b.committed_at desc limit 1
      ), false) and not exists (select 1 from baselines x where x.tenant_id = ${ctx.tenantId} and x.project_id = ${projectId}) as tentative
    `);
    return { tentative: Boolean(res.rows[0]?.tentative) };
  }

  /** The preview reads the BOQ, whatever the role may do with schedules. */
  private requireBoq(ctx: RequestContext) {
    if (!can(ctx.access, "boq", "view")) throw new ForbiddenException("Your role does not allow this");
  }

  private async plan(ctx: RequestContext, projectId: string, label: Label): Promise<{ blocked: BoqSchedulePreview["blocked"]; plan: BoqSchedulePlan }> {
    const none: BoqSchedulePlan = { rows: [], problems: [], warnings: [], revision: "none" };
    const has = await this.db.execute(sql`select exists (select 1 from activities where tenant_id = ${ctx.tenantId} and project_id = ${projectId}) as yes`);
    if (has.rows[0]?.yes) return { blocked: "has_activities", plan: none };
    const res = await this.db.execute(sql`
      select i.id, i.parent_id, i.code, i.name, i.is_leaf, i.status,
             exists (select 1 from allocations a where a.boq_item_id = i.id and a.tenant_id = i.tenant_id) as assigned
      from boq_items i where i.tenant_id = ${ctx.tenantId} and i.project_id = ${projectId}
    `);
    const items = (res.rows as Record<string, unknown>[]).map(
      (r): BoqScheduleItem => ({ id: String(r.id), parentId: (r.parent_id as string) ?? null, code: String(r.code), name: String(r.name), isLeaf: Boolean(r.is_leaf), status: String(r.status), assigned: Boolean(r.assigned) }),
    );
    const plan = planBoqSchedule(items, label);
    return plan.rows.length ? { blocked: null, plan } : { blocked: "no_items", plan: none };
  }
}
