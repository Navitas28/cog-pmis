import { BadRequestException, ConflictException, ForbiddenException, HttpException, Inject, Injectable, Logger, NotFoundException, type OnModuleInit } from "@nestjs/common";
import {
  ARCHIVED_PROJECT_STATUS,
  can,
  ENTITY_DEFINITIONS,
  getPack,
  IMPORT_MAX_BYTES,
  type LabelOverrides,
  type ImportBatchView,
  type ProjectImportCreateInput,
  projectImportCreateInput,
  type ProjectImportListItem,
  type ProjectImportConversion,
  type ProjectImportResult,
  type ProjectImportSummary,
  projectImportSummarySchema,
  type ProjectImportView,
  resolveLabel,
  type RoleOverridesInput,
  roleOverridesInput,
  type ScheduleDocument,
  scheduleDocumentSchema,
  type VerticalKey,
} from "@pmis/shared";
import { and, desc, eq, inArray, isNotNull, isNull, ne, or, sql } from "drizzle-orm";
import type { QueueOptions } from "pg-boss";
import { AuditService } from "../common/audit.service";
import { DEFAULT_TIMEZONE, todayIn } from "../common/dates";
import { InjectDb, type Db } from "../common/db.module";
import { isUuid } from "../common/ids";
import type { RequestContext } from "../common/request-context";
import { newId } from "../common/tree";
import { activities, baselines, identities, importBatches, projectImports, projects, tenants } from "../db/schema";
import type { Tx } from "../imports/adapter";
import { ImportsService } from "../imports/imports.service";
import { scheduleFormatOf } from "../imports/readers/converted-schedule.reader";
import { parseMsProjectXml } from "../imports/readers/msproject.reader";
import { isRetryableConversionError, ScheduleConversionError, ScheduleConverterClient } from "../imports/readers/schedule-converter.client";
import { DEFAULT_QUEUE_OPTIONS, JobsService, type JobInfo } from "../jobs/jobs.service";
import { ProjectAccessService } from "../projects/project-access.service";
import { projectCodeTaken, ProjectsService } from "../projects/projects.service";
import { loadAccess } from "../roles/access";
import { ScheduleService } from "../schedule/schedule.service";
import { SettingsService } from "../settings/settings.service";
import { projectImportFileKey, projectPrefix } from "../storage/keys";
import { StorageService } from "../storage/storage.service";
import { fileProjects, type ImportPlan, planProjectImport, scheduleProjectOf } from "./plan";

/** The job queue of conversions and commits (ADR 0020). */
export const PROJECT_IMPORT_QUEUE = "project-imports";
/** The retry policy of that queue, on top of DEFAULT_QUEUE_OPTIONS; tests shorten it. */
export const PROJECT_IMPORT_QUEUE_OPTIONS = Symbol("PROJECT_IMPORT_QUEUE_OPTIONS");

interface ProjectImportJob {
  importId: string;
  tenantId: string;
  step: "convert" | "commit";
}

type Row = typeof projectImports.$inferSelect;

/** Project tables whose rows mean someone worked on the project after the import, with what to call them. */
const ADDED_LATER: { table: string; label: string }[] = [
  { table: "allocations", label: "allocation" },
  { table: "progress_entries", label: "progress_entry" },
  { table: "observations", label: "observation" },
  { table: "measurements", label: "measurement_book" },
  { table: "variations", label: "variation" },
  { table: "boq_revisions", label: "boq" },
  { table: "running_bills", label: "running_bill" },
  { table: "cash_transactions", label: "cash_flow" },
  { table: "periods", label: "period" },
  { table: "tasks", label: "task" },
  { table: "comments", label: "comment" },
  { table: "media", label: "observation" },
  { table: "approval_requests", label: "approval" },
];

/** The states of an import that may be discarded while its file is not read yet: waiting for the converter, or failed. */
const DISCARDABLE: readonly Row["status"][] = ["uploaded", "failed"];

/** A reason the commit stopped, with the step and the rows that stopped it. */
class CommitFailure extends Error {
  constructor(readonly failure: NonNullable<ProjectImportResult["failure"]>) {
    super(failure.message);
  }
}

/**
 * Project import (ADR 0026, domain model 20.5): one schedule file becomes a project with its locations, draft BOQ
 * items, activities, calendar and baseline 1, over ordinary child import batches. Steps: `upload` (converted in a
 * job), `pickProject` for a file of several, `setRoles` (a new preview each time), `commit` (a job), `revert`.
 *
 * The commit is all or nothing: when a step fails (a child dry run with errors, a refused save), the project it
 * created is deleted with everything in it and the import is marked failed with the reason and the first rows that
 * stopped it; it can be committed again. Revert undoes a commit: the child batches are reverted in reverse order
 * under the import engine's own rules, and the project is archived, refused with the reason when anything else was
 * added to the project since.
 */
@Injectable()
export class ProjectImportsService implements OnModuleInit {
  private readonly log = new Logger("ProjectImports");

  constructor(
    @InjectDb() private readonly db: Db,
    private readonly jobs: JobsService,
    private readonly storage: StorageService,
    private readonly imports: ImportsService,
    private readonly converter: ScheduleConverterClient,
    private readonly projects: ProjectsService,
    private readonly access: ProjectAccessService,
    private readonly schedule: ScheduleService,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
    @Inject(PROJECT_IMPORT_QUEUE_OPTIONS) private readonly queueOptions: QueueOptions,
  ) {}

  async onModuleInit() {
    await this.jobs.work<ProjectImportJob>(PROJECT_IMPORT_QUEUE, (job, info) => this.runJob(job, info), this.queueOptions);
  }

  // ---------- Steps ----------

  /** Stores the file and the project to create, and converts the file in a background job. */
  async upload(ctx: RequestContext, fields: unknown, file: { originalname: string; buffer: Buffer; size: number } | undefined): Promise<ProjectImportView> {
    const input = parseFields(fields);
    if (!file?.buffer?.length) throw new BadRequestException("Attach a schedule file.");
    if (file.size > IMPORT_MAX_BYTES) throw new BadRequestException(`The file is larger than ${IMPORT_MAX_BYTES / 1024 / 1024} MB.`);
    const name = (file.originalname || "schedule").slice(0, 200);
    const reader = readerOf(name, file.buffer);
    if (!reader) throw new BadRequestException("This file type is not supported. Upload MS Project (.mpp, .mpx, .xml) or Primavera P6 (.xer, .xml) files.");
    await this.checkProjectInput(ctx, input);

    const id = newId();
    const ext = /\.[a-z0-9]{1,5}$/i.exec(name)?.[0]?.toLowerCase() ?? ".bin";
    const key = projectImportFileKey(ctx.tenantId, id, `source${ext}`);
    await this.storage.put(key, file.buffer, "application/octet-stream", "private, no-store");
    await this.db.insert(projectImports).values({
      id,
      tenantId: ctx.tenantId,
      membershipId: ctx.membershipId!,
      createdBy: ctx.identityId!,
      sourceFileKey: key,
      sourceFileName: name,
      sourceFileSize: file.buffer.length,
      sourceReader: reader,
      projectInput: input,
    });
    await this.audit.record(ctx, { action: "upload_project_import", entityType: "project_import", entityId: id, after: { fileName: name, project: input } });
    await this.jobs.send<ProjectImportJob>(PROJECT_IMPORT_QUEUE, { importId: id, tenantId: ctx.tenantId, step: "convert" });
    return this.get(ctx, id);
  }

  /** Picks the project of a file that holds several; answers with its preview. */
  async pickProject(ctx: RequestContext, id: string, projectKey: string): Promise<ProjectImportView> {
    const row = await this.owned(ctx, id);
    if (!row.convertedFileKey || !["uploaded", "previewed", "failed"].includes(row.status)) throw new ConflictException(statusConflict(row));
    const doc = await this.document(row);
    if (!scheduleProjectOf(doc, projectKey)) throw new BadRequestException(`The file has no schedule "${projectKey}".`);
    // A new project starts from the proposed roles: outline numbers of another project mean nothing here.
    await this.preview({ ...row, scheduleProjectKey: projectKey, outlineRoles: {} }, doc, { scheduleProjectKey: projectKey, outlineRoles: {} });
    return this.get(ctx, id);
  }

  /** Replaces the outline role choices; answers with the new preview. */
  async setRoles(ctx: RequestContext, id: string, roles: RoleOverridesInput): Promise<ProjectImportView> {
    const row = await this.owned(ctx, id);
    if (!["previewed", "failed"].includes(row.status) || !this.summary(row).preview) throw new ConflictException(statusConflict(row));
    await this.preview({ ...row, outlineRoles: roles }, await this.document(row), { outlineRoles: roles });
    return this.get(ctx, id);
  }

  /** Starts the commit job. Refuses when the caller's role could not import the steps. */
  async commit(ctx: RequestContext, id: string): Promise<ProjectImportView> {
    const row = await this.owned(ctx, id);
    if (!["previewed", "failed"].includes(row.status) || !this.summary(row).preview) throw new ConflictException(statusConflict(row));
    for (const entity of ["location_node", "boq_item", "activity"] as const) {
      if (!can(ctx.access, ENTITY_DEFINITIONS[entity].module, "create")) throw new ForbiddenException("Your role does not allow this");
    }
    await this.checkProjectInput(ctx, projectImportCreateInput.parse(row.projectInput));
    const [moved] = await this.db
      .update(projectImports)
      .set({ status: "committing", error: null, updatedAt: new Date() })
      .where(and(eq(projectImports.id, row.id), eq(projectImports.tenantId, ctx.tenantId), inArray(projectImports.status, ["previewed", "failed"])))
      .returning({ id: projectImports.id });
    if (!moved) throw new ConflictException("This import changed meanwhile; open it again.");
    await this.jobs.send<ProjectImportJob>(PROJECT_IMPORT_QUEUE, { importId: row.id, tenantId: ctx.tenantId, step: "commit" });
    return this.get(ctx, id);
  }

  /**
   * Undoes a commit: removes baseline 1, reverts the child batches in reverse order and archives the project, in one
   * transaction. Refuses with the reason, changing nothing, when anything else was added to the project since the
   * import or a step refuses its revert (a record it created was changed since).
   *
   * The check runs inside that transaction, after locking the project row and the records the steps made: a record
   * being added to the project holds a key lock on the project row (its foreign key), and an edit holds its own row,
   * so the revert waits for either and then sees it, and neither can happen until the revert is done.
   */
  async revert(ctx: RequestContext, id: string): Promise<ProjectImportView> {
    const row = await this.row(ctx, id);
    if (row.status !== "committed" || !row.projectId) throw new ConflictException(row.status === "reverted" ? "This import was already reverted." : "Only a saved import can be reverted.");
    const projectId = row.projectId;
    await this.access.get(ctx, projectId);
    const label = await this.labels(ctx.tenantId, (await this.projectRow(ctx.tenantId, projectId)).vertical as VerticalKey);
    const result = this.summary(row).result;
    const children = await this.children(ctx.tenantId, row.id);
    // All or nothing: a step refused (a record it created was changed since) leaves every step and baseline 1 in place.
    await this.db.transaction(async (tx) => {
      await tx.select({ id: projects.id }).from(projects).where(and(eq(projects.id, projectId), eq(projects.tenantId, ctx.tenantId))).for("update");
      // The records the steps compare before deleting them: an edit in flight is waited for and then seen as a change.
      for (const table of ["location_nodes", "boq_items", "activities"] as const) {
        await tx.execute(sql`select id from ${sql.identifier(table)} where project_id = ${projectId} and tenant_id = ${ctx.tenantId} for update`);
      }
      const [locked] = await tx.select({ status: projectImports.status }).from(projectImports).where(and(eq(projectImports.id, row.id), eq(projectImports.tenantId, ctx.tenantId))).for("update");
      if (locked?.status !== "committed") throw new ConflictException(locked?.status === "reverted" ? "This import was already reverted." : "Only a saved import can be reverted.");
      const reason = await this.addedSince(tx, ctx.tenantId, row, result, label);
      if (reason) throw new ConflictException(`This import cannot be reverted: ${reason}`);
      if (result?.baseline) await tx.delete(baselines).where(and(eq(baselines.id, result.baseline.id), eq(baselines.tenantId, ctx.tenantId), eq(baselines.projectId, projectId)));
      for (const child of [...children].reverse()) {
        if (child.status === "committed") await this.imports.revert(ctx, child.id, { tx });
      }
      await tx.update(projects).set({ status: ARCHIVED_PROJECT_STATUS }).where(and(eq(projects.id, projectId), eq(projects.tenantId, ctx.tenantId)));
      await tx
        .update(projectImports)
        .set({ status: "reverted", revertedAt: new Date(), revertedBy: ctx.identityId, updatedAt: new Date() })
        .where(and(eq(projectImports.id, row.id), eq(projectImports.tenantId, ctx.tenantId)));
      await this.audit.record(ctx, { action: "revert_project_import", entityType: "project_import", entityId: row.id, after: { projectId, archived: true } }, tx);
    });
    return this.get(ctx, id);
  }

  /**
   * Discards an import whose file is not read yet, typically one waiting for the schedule converter, so the person can
   * upload another file now: the import, its pending retry and its stored file go. Only its uploader may.
   */
  async discard(ctx: RequestContext, id: string): Promise<void> {
    const row = await this.owned(ctx, id);
    const notRead = "Only an import whose file is not read yet can be discarded.";
    if (row.convertedFileKey || !DISCARDABLE.includes(row.status)) throw new ConflictException(notRead);
    const [gone] = await this.db
      .delete(projectImports)
      .where(and(eq(projectImports.id, row.id), eq(projectImports.tenantId, ctx.tenantId), isNull(projectImports.convertedFileKey), inArray(projectImports.status, [...DISCARDABLE])))
      .returning({ id: projectImports.id });
    if (!gone) throw new ConflictException(notRead);
    const jobId = this.summary(row).conversion?.jobId;
    if (jobId) await this.jobs.cancel(PROJECT_IMPORT_QUEUE, jobId);
    await this.storage.delete([row.sourceFileKey]);
    await this.audit.record(ctx, { action: "delete_project_import", entityType: "project_import", entityId: row.id, before: { fileName: row.sourceFileName, status: row.status } });
  }

  // ---------- Reading ----------

  async get(ctx: RequestContext, id: string): Promise<ProjectImportView> {
    const row = await this.row(ctx, id);
    const batches: ImportBatchView[] = [];
    for (const child of await this.children(ctx.tenantId, row.id)) {
      try {
        batches.push(await this.imports.get(ctx, child.id));
      } catch (e) {
        // A batch of a module or project the caller cannot see stays out.
        if (!(e instanceof ForbiddenException) && !(e instanceof NotFoundException)) throw e;
      }
    }
    return { ...(await this.views(ctx, [row]))[0]!, retry: await this.retryOf(row), batches };
  }

  /** The next attempt at a conversion the converter could not take, from the job that retries it. */
  private async retryOf(row: Row): Promise<ProjectImportView["retry"]> {
    const conversion = this.summary(row).conversion;
    if (row.status !== "uploaded" || row.convertedFileKey || conversion?.failure !== "converter_unavailable") return null;
    const job = await this.jobs.find(PROJECT_IMPORT_QUEUE, conversion.jobId);
    if (!job || !["created", "retry", "active"].includes(job.state)) return null;
    // Waiting out its delay, the job says when it starts; otherwise the attempt is running now.
    return { attempt: conversion.failedAttempts + 1, attempts: conversion.attempts, at: job.state === "retry" ? new Date(job.startAfter).toISOString() : null };
  }

  /** The tenant's project imports, newest first. */
  async list(ctx: RequestContext): Promise<ProjectImportListItem[]> {
    const rows = await this.db.select().from(projectImports).where(eq(projectImports.tenantId, ctx.tenantId)).orderBy(desc(projectImports.createdAt)).limit(200);
    return (await this.views(ctx, rows)).map(({ id, status, error, errorKind, fileName, project, projectId, createdBy, createdAt, committedAt, revertedAt, mine }) => ({ id, status, error, errorKind, fileName, project, projectId, createdBy, createdAt, committedAt, revertedAt, mine }));
  }

  // ---------- Jobs ----------

  /** A background step. Safe to run twice: it acts only while the import still waits for it. */
  private async runJob({ importId, tenantId, step }: ProjectImportJob, info: JobInfo) {
    const [row] = await this.db.select().from(projectImports).where(and(eq(projectImports.id, importId), eq(projectImports.tenantId, tenantId)));
    if (!row) return;
    if (step === "convert" && row.status === "uploaded" && !row.convertedFileKey) await this.convert(row, info);
    if (step === "commit" && row.status === "committing") await this.runCommit(row);
  }

  /**
   * Converts the file: MS Project XML in TypeScript, other formats through the converter. A passing failure (the
   * converter down or slow) is retried on the queue's policy, its message shown meanwhile; a refusal, or the last
   * attempt, fails the import with the message.
   */
  private async convert(row: Row, info: JobInfo) {
    let doc: ScheduleDocument;
    try {
      const bytes = await this.storage.get(row.sourceFileKey);
      doc = row.sourceReader === "msproject" ? parseMsProjectXml(bytes, row.sourceFileName) : await this.converter.convert(bytes, row.sourceFileName);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      const retryLimit = this.queueOptions.retryLimit ?? DEFAULT_QUEUE_OPTIONS.retryLimit ?? 0;
      const retryable = isRetryableConversionError(e);
      // Kept so the wizard can say why, which attempt comes next and when, and so a discard cancels the retry.
      const conversion: ProjectImportConversion = { failure: retryable ? "converter_unavailable" : "unreadable", jobId: info.id, failedAttempts: info.retryCount + 1, attempts: retryLimit + 1 };
      const summary = { ...this.summary(row), conversion };
      if (retryable && info.retryCount < retryLimit) {
        await this.setRow(row, { error: message, summary });
        throw e;
      }
      if (!(e instanceof ScheduleConversionError)) this.log.warn(`Project import ${row.id} could not read its file: ${message}`);
      await this.setRow(row, { status: "failed", error: message, summary });
      return;
    }
    const key = projectImportFileKey(row.tenantId, row.id, "schedule.json");
    await this.storage.put(key, Buffer.from(JSON.stringify(doc), "utf8"), "application/json", "private, no-store");
    const projectKey = doc.projects.length === 1 ? doc.projects[0]!.id : null;
    const summary: ProjectImportSummary = { projects: fileProjects(doc), preview: null, result: null, conversion: null };
    await this.setRow(row, { convertedFileKey: key, scheduleProjectKey: projectKey, summary, error: null });
    if (projectKey) {
      try {
        await this.preview({ ...row, convertedFileKey: key, scheduleProjectKey: projectKey, summary }, doc, {});
      } catch (e) {
        await this.setRow(row, { status: "failed", error: e instanceof Error ? e.message : String(e) });
      }
    }
  }

  /**
   * The commit: creates the project as creating one by hand does, runs the location, BOQ item and activity tables
   * through the import engine as child batches, sets the calendar from the file and saves baseline 1. All or nothing.
   */
  private async runCommit(row: Row) {
    const result: ProjectImportResult = { steps: [], baseline: null, calendar: null, failure: null };
    let ctx: RequestContext | null = null;
    try {
      const access = await loadAccess(this.db, row.tenantId, row.membershipId);
      if (!access) throw new CommitFailure({ entity: "project", message: "The person who started this import is no longer an active member.", rows: [] });
      ctx = { tenantId: row.tenantId, identityId: row.createdBy, membershipId: row.membershipId, role: access.role.key, source: "ui", access };
      // A commit cut off before (the process stopped) left its project behind: start again from nothing.
      if (row.projectId) await this.discardProject(ctx, row, row.projectId);

      const input = projectImportCreateInput.parse(row.projectInput);
      const plan = await this.plan(row, await this.document(row));
      let project;
      try {
        project = await this.projects.create(ctx, { ...input, startDate: plan.preview.dates.start ?? undefined, endDate: plan.preview.dates.finish ?? undefined });
      } catch (e) {
        throw new CommitFailure({ entity: "project", message: e instanceof Error ? e.message : String(e), rows: [] });
      }
      await this.setRow(row, { projectId: project.id });
      row = { ...row, projectId: project.id };

      for (const step of plan.tables) {
        const checked = await this.imports.createDerivedBatch(ctx, {
          entity: step.entity,
          projectId: project.id,
          tables: [step.table],
          mapping: step.mapping,
          fileName: `${row.sourceFileName} - ${step.table.name}`.slice(0, 200),
          parentImportId: row.id,
        });
        if (checked.counts.error) {
          const errors = (await this.imports.rows(ctx, checked.id, { action: "error", offset: 0, limit: 20 })).rows;
          throw new CommitFailure({
            entity: step.entity,
            message: `${checked.counts.error} ${checked.counts.error === 1 ? "row" : "rows"} of ${step.table.name.toLowerCase()} could not be imported; nothing was kept.`,
            rows: errors.map((r) => ({ rowNumber: r.rowNumber, businessKey: r.businessKey, messages: r.issues.map((i) => i.message) })),
          });
        }
        const saved = await this.imports.commit(ctx, checked.id, { inline: true });
        result.steps.push({ entity: step.entity, batchId: saved.id, created: saved.counts.create, skipped: saved.counts.skip, errors: saved.counts.error });
      }

      if (plan.preview.calendar) {
        const { name, workdays, holidays } = plan.preview.calendar;
        result.calendar = await this.settings.adoptCalendar(ctx, project.id, { name, workdays, holidays: holidays.map((h) => ({ date: h.date, name: h.name, everyYear: false })) });
      }

      const dates = new Map<string, { start: string | null; finish: string | null }>();
      if (plan.baseline) {
        const ids = await this.db
          .select({ id: activities.id, externalId: activities.externalId })
          .from(activities)
          .where(and(eq(activities.tenantId, row.tenantId), eq(activities.projectId, project.id), isNotNull(activities.externalId)));
        for (const a of ids) {
          const d = plan.baseline.dates.get(a.externalId!);
          if (d) dates.set(a.id, d);
        }
      }
      const b = await this.schedule.freezeImportBaseline(ctx, project.id, { dates });
      result.baseline = { id: b.id, name: b.name, from: plan.baseline ? "file" : "planned_dates" };

      const summary = { ...this.summary(row), preview: plan.preview, result };
      await this.db.transaction(async (tx) => {
        await tx
          .update(projectImports)
          .set({ status: "committed", committedAt: new Date(), error: null, summary, updatedAt: new Date() })
          .where(and(eq(projectImports.id, row.id), eq(projectImports.tenantId, row.tenantId)));
        await this.audit.record(ctx!, { action: "commit_project_import", entityType: "project_import", entityId: row.id, after: { projectId: project.id, steps: result.steps, baseline: result.baseline } }, tx);
      });
    } catch (e) {
      const failure =
        e instanceof CommitFailure ? e.failure : { entity: "project" as const, message: e instanceof HttpException || e instanceof Error ? e.message : String(e), rows: [] };
      if (!(e instanceof CommitFailure) && !(e instanceof HttpException)) this.log.error(`Project import ${row.id} commit failed: ${failure.message}`);
      if (ctx && row.projectId) await this.discardProject(ctx, row, row.projectId);
      await this.setRow(row, { status: "failed", error: failure.message, projectId: null, summary: { ...this.summary(row), result: { ...result, steps: [], baseline: null, failure } } });
    }
  }

  /** Deletes a project a failed commit created, with everything in it and its files. */
  private async discardProject(ctx: RequestContext, row: Row, projectId: string) {
    await this.db.transaction(async (tx) => {
      // The import outlives the project: unlink it first, as deleting the project would delete the import too.
      await tx.update(projectImports).set({ projectId: null }).where(and(eq(projectImports.id, row.id), eq(projectImports.tenantId, row.tenantId)));
      await tx.delete(projects).where(and(eq(projects.id, projectId), eq(projects.tenantId, row.tenantId)));
      await this.audit.record(ctx, { action: "discard_project_import", entityType: "project", entityId: projectId, after: { importId: row.id } }, tx);
    });
    await this.storage.deletePrefix(projectPrefix(row.tenantId, projectId)).catch((e: Error) => this.log.warn(`Files of discarded project ${projectId} not removed: ${e.message}`));
  }

  // ---------- Helpers ----------

  /** Works out and stores the preview of the import as it is (with `changes` applied), "previewed". */
  private async preview(row: Row, doc: ScheduleDocument, changes: Partial<Pick<Row, "scheduleProjectKey" | "outlineRoles">>) {
    const plan = await this.plan(row, doc);
    await this.setRow(row, { ...changes, status: "previewed", error: null, calendar: plan.preview.calendar, summary: { ...this.summary(row), preview: plan.preview, result: null } });
  }

  private async plan(row: Row, doc: ScheduleDocument): Promise<ImportPlan> {
    const input = projectImportCreateInput.parse(row.projectInput);
    try {
      return planProjectImport({
        doc,
        projectKey: row.scheduleProjectKey,
        pack: getPack(input.vertical),
        overrides: roleOverridesInput.parse(row.outlineRoles ?? {}),
        rootName: input.name,
        dates: { start: input.startDate, finish: input.endDate },
        label: await this.labels(row.tenantId, input.vertical),
        // The project is created in the default site timezone.
        today: todayIn(DEFAULT_TIMEZONE),
      });
    } catch (e) {
      throw new BadRequestException((e as Error).message);
    }
  }

  private async document(row: Row): Promise<ScheduleDocument> {
    if (!row.convertedFileKey) throw new ConflictException("The file is still being converted.");
    return scheduleDocumentSchema.parse(JSON.parse((await this.storage.get(row.convertedFileKey)).toString("utf8")));
  }

  /** Labels of the vertical with the tenant's overrides, for the preview and messages (ADR 0003). */
  private async labels(tenantId: string, vertical: VerticalKey) {
    const [tenant] = await this.db.select({ labelOverrides: tenants.labelOverrides }).from(tenants).where(eq(tenants.id, tenantId));
    const lctx = { vertical, tenant: tenant?.labelOverrides as LabelOverrides };
    return (key: string, form: "one" | "many" = "one") => resolveLabel(key, lctx, form);
  }

  /** Refuses a project code already used and a customer of another tenant before any work is done. */
  private async checkProjectInput(ctx: RequestContext, input: ProjectImportCreateInput) {
    const label = await this.labels(ctx.tenantId, input.vertical);
    const [taken] = await this.db.select({ status: projects.status }).from(projects).where(and(eq(projects.tenantId, ctx.tenantId), eq(projects.code, input.code)));
    if (taken) throw new ConflictException(projectCodeTaken(input.code, taken.status, label("project", "one")));
    const others = await this.db
      .select({ id: projectImports.id, input: projectImports.projectInput })
      .from(projectImports)
      .where(and(eq(projectImports.tenantId, ctx.tenantId), eq(projectImports.status, "committing")));
    if (others.some((o) => (o.input as { code?: string }).code === input.code)) throw new ConflictException(`${label("project", "one")} code "${input.code}" is being imported already`);
    if (input.customerPartyId) {
      const party = await this.db.query.parties.findFirst({ where: (p, { and: all, eq: is }) => all(is(p.id, input.customerPartyId!), is(p.tenantId, ctx.tenantId)) });
      if (!party) throw new NotFoundException(`${label("customer", "one")} not found`);
    }
  }

  /**
   * Why the project cannot go back to nothing: work recorded on it, files imported into it, records added beside the
   * import's own, or another baseline. Null when only the import's own records are there.
   */
  private async addedSince(tx: Tx, tenantId: string, row: Row, result: ProjectImportResult | null, label: (k: string, f?: "one" | "many") => string): Promise<string | null> {
    const projectId = row.projectId!;
    const P = label("project", "one").toLowerCase();
    for (const t of ADDED_LATER) {
      // A BOQ import records a revision; the import's own BOQ step made one.
      const own = t.table === "boq_revisions" ? sql`and (import_batch_id is null or import_batch_id not in (select id from import_batches where parent_import_id = ${row.id} and tenant_id = ${tenantId}))` : sql``;
      const res = await tx.execute(sql`select exists (select 1 from ${sql.identifier(t.table)} where project_id = ${projectId} and tenant_id = ${tenantId} ${own}) as found`);
      if ((res.rows[0] as { found: boolean }).found) return `${label(t.label, "many")} were added to the ${P} after the import.`;
    }
    const contracts = await tx.execute(sql`select count(*)::int as n from contracts where project_id = ${projectId} and tenant_id = ${tenantId}`);
    if (Number((contracts.rows[0] as { n: number }).n) > 1) return `${label("contract", "many")} were added to the ${P} after the import.`;
    const other = await tx
      .select({ id: baselines.id })
      .from(baselines)
      .where(and(eq(baselines.projectId, projectId), eq(baselines.tenantId, tenantId), result?.baseline ? ne(baselines.id, result.baseline.id) : undefined));
    if (other.length) return `a ${label("baseline", "one").toLowerCase()} was saved after the import.`;
    const files = await tx
      .select({ id: importBatches.id })
      .from(importBatches)
      .where(
        and(
          eq(importBatches.projectId, projectId),
          eq(importBatches.tenantId, tenantId),
          eq(importBatches.status, "committed"),
          or(sql`${importBatches.parentImportId} is null`, ne(importBatches.parentImportId, row.id)),
        ),
      );
    if (files.length) return `files were imported into the ${P} after it; revert them first.`;
    // Records beside the import's own: any location, BOQ item or activity no child batch created.
    for (const [table, key] of [
      ["location_nodes", "location"],
      ["boq_items", "boq_item"],
      ["activities", "activity"],
    ] as const) {
      const res = await tx.execute(sql`
        select exists (
          select 1 from ${sql.identifier(table)} x
          where x.project_id = ${projectId} and x.tenant_id = ${tenantId}
            and not exists (
              select 1 from import_batch_rows r join import_batches b on b.id = r.batch_id and b.tenant_id = r.tenant_id
              where b.parent_import_id = ${row.id} and b.tenant_id = ${tenantId} and r.record_id = x.id and r.action = 'create'
            )
        ) as found
      `);
      if ((res.rows[0] as { found: boolean }).found) return `${label(key, "many")} were added to the ${P} after the import.`;
    }
    return null;
  }

  private async children(tenantId: string, importId: string) {
    return this.db
      .select({ id: importBatches.id, status: importBatches.status, entity: importBatches.entity })
      .from(importBatches)
      .where(and(eq(importBatches.tenantId, tenantId), eq(importBatches.parentImportId, importId)))
      .orderBy(importBatches.createdAt);
  }

  private async projectRow(tenantId: string, projectId: string) {
    const [p] = await this.db.select().from(projects).where(and(eq(projects.id, projectId), eq(projects.tenantId, tenantId)));
    if (!p) throw new NotFoundException("Project not found");
    return p;
  }

  private summary(row: Pick<Row, "summary">): ProjectImportSummary {
    return projectImportSummarySchema.parse(row.summary ?? {});
  }

  private async setRow(row: Pick<Row, "id" | "tenantId">, set: Partial<typeof projectImports.$inferInsert>) {
    await this.db
      .update(projectImports)
      .set({ ...set, updatedAt: new Date() })
      .where(and(eq(projectImports.id, row.id), eq(projectImports.tenantId, row.tenantId)));
  }

  private async row(ctx: RequestContext, id: string): Promise<Row> {
    if (!isUuid(id)) throw new NotFoundException("Import not found");
    const [row] = await this.db.select().from(projectImports).where(and(eq(projectImports.id, id), eq(projectImports.tenantId, ctx.tenantId)));
    if (!row) throw new NotFoundException("Import not found");
    return row;
  }

  /** An import the caller started: only they pick, change roles and commit. */
  private async owned(ctx: RequestContext, id: string): Promise<Row> {
    const row = await this.row(ctx, id);
    if (row.createdBy !== ctx.identityId) throw new ForbiddenException("Only the person who uploaded this file can continue its import.");
    return row;
  }

  private async views(ctx: RequestContext, rows: Row[]): Promise<Omit<ProjectImportView, "batches">[]> {
    const ids = [...new Set(rows.flatMap((r) => [r.createdBy, r.revertedBy]).filter((x): x is string => !!x))];
    const people = ids.length ? await this.db.select({ id: identities.id, name: identities.name }).from(identities).where(inArray(identities.id, ids)) : [];
    const name = (id: string) => people.find((p) => p.id === id)?.name ?? "Unknown";
    const iso = (d: Date | null) => (d ? d.toISOString() : null);
    return rows.map((r) => {
      const summary = this.summary(r);
      const projectKey = r.scheduleProjectKey ?? (summary.projects.length === 1 ? summary.projects[0]!.key : null);
      return {
        id: r.id,
        status: r.status,
        error: r.error,
        fileName: r.sourceFileName,
        fileSize: r.sourceFileSize,
        reader: r.sourceReader,
        converted: !!r.convertedFileKey,
        errorKind: r.convertedFileKey ? null : (summary.conversion?.failure ?? null),
        retry: null,
        project: projectImportCreateInput.parse(r.projectInput),
        fileProjects: summary.projects,
        projectKey,
        needsProject: !!r.convertedFileKey && !projectKey && summary.projects.length > 1,
        roles: roleOverridesInput.parse(r.outlineRoles ?? {}),
        preview: summary.preview,
        result: summary.result,
        projectId: r.projectId,
        createdBy: { id: r.createdBy, name: name(r.createdBy) },
        createdAt: r.createdAt.toISOString(),
        updatedAt: r.updatedAt.toISOString(),
        committedAt: iso(r.committedAt),
        revertedAt: iso(r.revertedAt),
        revertedBy: r.revertedBy ? { id: r.revertedBy, name: name(r.revertedBy) } : null,
        mine: r.createdBy === ctx.identityId,
      };
    });
  }
}

/** The reader of a schedule file: MS Project XML in TypeScript, the converter's formats through it, else null. */
function readerOf(name: string, bytes: Buffer): "msproject" | "converted_schedule" | null {
  const head = bytes.subarray(0, 1024).toString("utf8").replace(/^\uFEFF/, "").trimStart();
  if ((head.startsWith("<?xml") || head.startsWith("<Project")) && !head.includes("<APIBusinessObjects")) return "msproject";
  return scheduleFormatOf({ name, bytes }) ? "converted_schedule" : null;
}

/** Multipart fields are text: blank ones are left out. */
function parseFields(fields: unknown): ProjectImportCreateInput {
  const raw = Object.fromEntries(Object.entries((fields ?? {}) as Record<string, unknown>).filter(([, v]) => typeof v !== "string" || v.trim() !== ""));
  const parsed = projectImportCreateInput.safeParse(raw);
  if (!parsed.success) throw new BadRequestException({ message: parsed.error.issues[0]?.message ?? "Check the fields", issues: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })) });
  return parsed.data;
}

function statusConflict(row: Pick<Row, "status" | "convertedFileKey">): string {
  switch (row.status) {
    case "uploaded":
      return row.convertedFileKey ? "Choose which schedule of the file to import first." : "The file is still being converted.";
    case "committing":
      return "This import is being saved.";
    case "committed":
      return "This import is already saved.";
    case "reverted":
      return "This import was reverted.";
    case "failed":
      return row.convertedFileKey ? "Choose which schedule of the file to import first." : "The file could not be read; upload it again.";
    default:
      return "This import cannot do that now.";
  }
}
