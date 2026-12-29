import { BadRequestException, ConflictException, ForbiddenException, HttpException, Inject, Injectable, Logger, NotFoundException, type OnModuleInit } from "@nestjs/common";
import { DiscoveryService } from "@nestjs/core";
import {
  type Action,
  businessKeyOf,
  can,
  ENTITY_DEFINITIONS,
  ENTITY_KEYS,
  type EntityDefinition,
  type EntityKey,
  fieldGuidance,
  fieldHeader,
  getPack,
  IMPORT_ACTIONS,
  IMPORT_JOB_THRESHOLD,
  IMPORT_MAX_BYTES,
  IMPORT_MAX_ROWS,
  type ImportAction,
  type ImportAnalysis,
  type ImportBatchView,
  type ImportCalendarChoice,
  type ImportCommitInput,
  type ImportComparison,
  type ImportFormatsView,
  type ImportReplace,
  type ImportRowsPage,
  type ImportStatus,
  type ImportUpload,
  importFields,
  sameWorkingCalendar,
  scheduleCalendarOf,
  seesDefinedField,
  type VerticalKey,
  withLabels,
} from "@pmis/shared";
import { and, asc, count, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { AuditService } from "../common/audit.service";
import { InjectDb, type Db } from "../common/db.module";
import { isUuid } from "../common/ids";
import { projectLabels, tenantLabels } from "../common/labels";
import type { RequestContext } from "../common/request-context";
import { newId } from "../common/tree";
import { identities, importBatches, importBatchRows, importMappings } from "../db/schema";
import { DEFAULT_QUEUE_OPTIONS, type JobInfo, JobsService } from "../jobs/jobs.service";
import type { QueueOptions } from "pg-boss";
import { ProjectAccessService } from "../projects/project-access.service";
import { loadAccess } from "../roles/access";
import { importFileKey, importReadKey } from "../storage/keys";
import { SettingsService } from "../settings/settings.service";
import { StorageService } from "../storage/storage.service";
import { type BatchRecords, type DbOrTx, type ExistingRecord, type ImportAdapter, type ImportScope, type PlannedRow, RegisterImportAdapter, type Tx } from "./adapter";
import { countActions, detectLayout, headerCells, hiddenColumns, ignoredColumns, isGuidanceRow, mappingProblems, mappingToSave, matchRows, plannable, sameValue, settle, suggestMapping, type ValidatedRow, validateRows } from "./engine";
import { FileConversionError, type ImportFileReader, type ImportTable, type ImportWorkbook, RegisterImportReader } from "./readers/reader";
import { chosen, missingRecords, recordsToRemove, revisionOf } from "./replace";
import { importLock } from "./sql";
import { type DerivedTable, TableJsonReader, tableJsonBytes } from "./readers/table-json.reader";

/** The job queue of large dry runs and commits (ADR 0020). */
export const IMPORT_QUEUE = "imports";

/**
 * Retry policy of the import queue: the jobs' default (three retries, 30 s to 4 min apart). Only reading a file that
 * needs converting is retried, while the converter is down or busy; dry runs and commits record their failure on the
 * batch instead.
 */
export const IMPORT_QUEUE_POLICY: QueueOptions = {};

/** Replaces IMPORT_QUEUE_POLICY (tests retry without waiting). */
export const IMPORT_QUEUE_OPTIONS = Symbol("IMPORT_QUEUE_OPTIONS");

/** How a confirmed batch is saved (see `commit`). */
export type CommitOptions = ImportCommitInput & { onlyIfEmpty?: boolean; sourceRevision?: string };

/**
 * A job: the batch and which step to run. The job rebuilds the person's role from the batch's membership. "read" reads
 * an upload whose reader has a prepare step (a schedule file to convert), so the request never waits on it.
 */
export interface ImportJob extends CommitOptions {
  batchId: string;
  tenantId: string;
  step: "read" | "dry_run" | "commit";
}

type Batch = typeof importBatches.$inferSelect;

const changedSince = (scope: ImportScope) =>
  `The ${withLabels(`{${scope.definition.labelKey}:many}`, scope.label).toLowerCase()} changed since the file was compared with them, so nothing was saved. Check the rows again.`;

/**
 * A batch whose file the API builds itself (createDerivedBatch): named tables of cells, read with a preset mapping.
 * A project import runs its location, BOQ item and activity tables through the engine this way (plan C1, C4).
 */
export interface DerivedBatchInput {
  entity: EntityKey;
  /** The project to import into; null for tenant entities (parties). */
  projectId: string | null;
  /** The file: one or more named tables, the header row among each table's rows. */
  tables: readonly DerivedTable[];
  /** The table to import; the first one when left out. */
  sheet?: string;
  /** 0-based row of the header in that table; 0 when left out. */
  headerRow?: number;
  /** Field key to 0-based column, as the mapping step saves it. Checked like a person's mapping; never saved as theirs. */
  mapping: Record<string, number>;
  /** Shown in the import log; "<entity>.json" when left out. */
  fileName?: string;
  /** The project import that made this batch, for the log and its revert. */
  parentImportId?: string;
}

/** Statuses a dry run may start from. */
const DRY_RUN_FROM: ImportStatus[] = ["uploaded", "validated", "failed"];

/** Rows of a batch saved per insert. */
const CHUNK = 500;
/** Rows of the sample shown under the headers on the mapping step. */
const SAMPLE_ROWS = 5;

const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
/** MIME type of a stored file by its extension. */
const contentType = (key: string) => (key.endsWith(".xlsx") ? XLSX_TYPE : key.endsWith(".xml") ? "application/xml" : key.endsWith(".pdf") ? "application/pdf" : /\.jpe?g$/.test(key) ? "image/jpeg" : key.endsWith(".png") ? "image/png" : key.endsWith(".json") ? "application/json" : "application/octet-stream");

/**
 * The metadata-driven import engine (domain model 20.2, ADR 0021): upload, column mapping with saved mappings, dry run
 * with per-cell errors, commit by business key, background jobs for large files, import log and batch revert.
 * Entity specifics come from the adapters modules register (adapter.ts); file formats from the readers.
 */
@Injectable()
export class ImportsService implements OnModuleInit {
  private readonly log = new Logger("Imports");
  private readonly adapters = new Map<EntityKey, ImportAdapter>();
  private readonly readers: ImportFileReader[] = [];

  constructor(
    @InjectDb() private readonly db: Db,
    private readonly discovery: DiscoveryService,
    private readonly storage: StorageService,
    private readonly jobs: JobsService,
    private readonly access: ProjectAccessService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
    @Inject(IMPORT_QUEUE_OPTIONS) private readonly policy: QueueOptions,
  ) {}

  async onModuleInit() {
    for (const w of this.discovery.getProviders({ metadataKey: RegisterImportAdapter.KEY })) {
      const adapter = w.instance as ImportAdapter;
      if (!ENTITY_KEYS.includes(adapter.entity)) throw new Error(`Import adapter ${w.name} names unknown entity ${adapter.entity}`);
      if (this.adapters.has(adapter.entity)) throw new Error(`Two import adapters for ${adapter.entity}`);
      this.adapters.set(adapter.entity, adapter);
    }
    for (const w of this.discovery.getProviders({ metadataKey: RegisterImportReader.KEY })) this.readers.push(w.instance as ImportFileReader);
    await this.jobs.work<ImportJob>(IMPORT_QUEUE, (job, info) => this.runJob(job, info), this.policy);
  }

  /** Entities that have an adapter, so the screens offer imports only for them. */
  entities(): EntityKey[] {
    return ENTITY_KEYS.filter((k) => this.adapters.has(k));
  }

  /** File extensions people may upload for an entity, each once. */
  extensions(entity: EntityKey): string[] {
    return [...new Set(this.readersOf(entity).flatMap((r) => [...r.extensions]))];
  }

  /**
   * The files people may upload for an entity, for the upload screen: their extensions and how people call them
   * ("Excel, MS Project, Primavera P6 or MPX"), from the readers.
   */
  formats(entity: string): ImportFormatsView {
    const adapter = this.adapter(entity);
    const names = [...new Set(this.readersOf(adapter.entity).flatMap((r) => [...r.formatNames]))];
    return { extensions: this.extensions(adapter.entity), names, label: names.length > 1 ? `${names.slice(0, -1).join(", ")} or ${names.at(-1)}` : (names[0] ?? "") };
  }

  /** Readers that take uploads of an entity; hidden readers only read derived batches. */
  private readersOf(entity: EntityKey): ImportFileReader[] {
    return this.readers.filter((r) => !r.hidden && (!r.entities || r.entities.includes(entity)));
  }

  // ---------- Steps ----------

  /**
   * Stores and reads an uploaded file, and answers with what the mapping step needs. A file whose reader has a prepare
   * step (a schedule file the converter turns into a schedule document) is read by a background job instead: the
   * answer is the batch, "uploaded" and `reading`, and the mapping step follows once the job has read it.
   */
  async upload(ctx: RequestContext, entity: string, projectId: string | null, file: { originalname: string; buffer: Buffer; size: number } | undefined): Promise<ImportUpload> {
    const adapter = this.adapter(entity);
    const scope = await this.scope(ctx, adapter, projectId, "");
    this.require(ctx, scope.definition, "create");
    if (!file?.buffer?.length) throw new BadRequestException("Attach a file to import.");
    if (file.size > IMPORT_MAX_BYTES) throw new BadRequestException(`The file is larger than ${IMPORT_MAX_BYTES / 1024 / 1024} MB.`);
    const name = file.originalname || "import";
    const reader = this.readersOf(adapter.entity).find((r) => r.accepts({ name, bytes: file.buffer }));
    if (!reader) throw new BadRequestException(`This file cannot be imported. Upload ${anyOf(this.extensions(adapter.entity))} file.`);
    if (reader.prepare) {
      const batch = await this.createBatch(ctx, adapter.entity, projectId, { name, bytes: file.buffer, reader, sheet: null, headerRow: 0, totalRows: 0, mapping: null });
      await this.jobs.send<ImportJob>(IMPORT_QUEUE, { batchId: batch.id, tenantId: ctx.tenantId, step: "read" });
      return { batch: await this.view(ctx, batch) };
    }
    const book = await this.open(reader, file.buffer);
    const tables = book.sheets.map((s) => ({ name: s, table: readTable(book, s) }));
    const layout = detectLayout(scope.definition, tables, scope.label);
    const table = tables.find((t) => t.name === layout.sheet)!.table;

    const batch = await this.createBatch(ctx, adapter.entity, projectId, { name, bytes: file.buffer, reader, sheet: layout.sheet, headerRow: layout.headerRow, totalRows: dataRowCount(table, layout.headerRow), mapping: null });
    return this.analysisOf(ctx, batch, scope, book, layout);
  }

  /**
   * A batch of tables the API built itself (a project import's locations, BOQ items or activities), checked at once:
   * stores the tables as a file, creates the batch with the preset mapping and runs its dry run in this call, whatever
   * its size (the caller is usually a background job already). Answers with the batch, "validated" with its counts;
   * from there it is a batch like any other: `commit(ctx, id, { inline: true })`, `revert(ctx, id)`, the import log
   * and its rows. Refuses a mapping the engine would refuse from a person, and tables the reader cannot read.
   */
  async createDerivedBatch(ctx: RequestContext, input: DerivedBatchInput): Promise<ImportBatchView> {
    const adapter = this.adapter(input.entity);
    const scope = await this.scope(ctx, adapter, input.projectId, "");
    this.require(ctx, scope.definition, "create");
    const reader = this.readers.find((r) => r instanceof TableJsonReader);
    if (!reader) throw new Error("The table reader is not registered");
    const bytes = tableJsonBytes(input.tables);
    const book = await this.open(reader, bytes);
    const layout = { sheet: input.sheet ?? book.sheets[0]!, headerRow: input.headerRow ?? 0, mapping: input.mapping };
    const table = this.checkedLayout(ctx, scope, book, layout);
    const batch = await this.createBatch(ctx, adapter.entity, input.projectId, {
      name: input.fileName ?? `${adapter.entity}.json`,
      bytes,
      reader,
      ...layout,
      totalRows: dataRowCount(table, layout.headerRow),
      parentImportId: input.parentImportId ?? null,
    });
    await this.runDryRun({ ...scope, batchId: batch.id }, batch, table);
    return this.view(ctx, await this.batch(ctx, batch.id));
  }

  /** The mapping step again, for another sheet or header row (nothing is saved until the dry run). */
  async analysis(ctx: RequestContext, batchId: string, layout: { sheet?: string; headerRow?: number }): Promise<ImportAnalysis> {
    const batch = await this.owned(ctx, batchId);
    const scope = await this.batchScope(ctx, batch);
    const book = await this.bookOf(batch);
    const sheet = layout.sheet ?? batch.sheet ?? book.sheets[0]!;
    if (!book.sheets.includes(sheet)) throw new BadRequestException(`The file has no sheet "${sheet}".`);
    return this.analysisOf(ctx, batch, scope, book, { sheet, headerRow: layout.headerRow ?? (sheet === batch.sheet ? batch.headerRow : null) });
  }

  /**
   * Validates every row with the mapping and plans what it does (create, update, skip, error), saving the mapping
   * for the person's next import of the entity. Large files run as a background job: the batch answers "validating".
   */
  async dryRun(ctx: RequestContext, batchId: string, input: { sheet: string; headerRow: number; mapping: Record<string, number> }): Promise<ImportBatchView> {
    const batch = await this.owned(ctx, batchId);
    if (!DRY_RUN_FROM.includes(batch.status as ImportStatus)) throw new ConflictException(statusConflict(batch.status));
    const scope = await this.batchScope(ctx, batch);
    this.require(ctx, scope.definition, "create");
    const book = await this.bookOf(batch);
    const table = this.checkedLayout(ctx, scope, book, input);
    const headers = headerCells(table, input.headerRow);

    const toSave = mappingToSave(scope.definition, input.mapping, headers, scope.label);
    await this.db
      .insert(importMappings)
      .values({ tenantId: ctx.tenantId, identityId: ctx.identityId!, entity: batch.entity, mapping: toSave })
      .onConflictDoUpdate({ target: [importMappings.tenantId, importMappings.identityId, importMappings.entity], set: { mapping: toSave, updatedAt: new Date() } });
    const totalRows = dataRowCount(table, input.headerRow);
    const background = totalRows > IMPORT_JOB_THRESHOLD;
    await this.db
      .update(importBatches)
      .set({ sheet: input.sheet, headerRow: input.headerRow, mapping: input.mapping, totalRows, error: null, status: background ? "validating" : batch.status })
      .where(and(eq(importBatches.id, batch.id), eq(importBatches.tenantId, ctx.tenantId), inArray(importBatches.status, DRY_RUN_FROM)))
      .returning({ id: importBatches.id })
      .then(([moved]) => {
        if (!moved) throw new ConflictException("This import changed meanwhile; open it again.");
      });
    if (background) await this.jobs.send<ImportJob>(IMPORT_QUEUE, { batchId: batch.id, tenantId: ctx.tenantId, step: "dry_run" });
    else await this.runDryRun(scope, { ...batch, sheet: input.sheet, headerRow: input.headerRow, mapping: input.mapping }, table);
    return this.view(ctx, await this.batch(ctx, batch.id));
  }

  /**
   * Confirms a validated batch: saves its create and update rows, planned again against the records as they are now.
   * Large batches are saved by a background job (the batch answers "committing") unless `inline`, which saves in this
   * call whatever the size: for callers that are a background job already and chain on the result (a project import).
   * `adoptCalendar` also makes the schedule file's calendar the project's schedule calendar, in the same transaction
   * (as a project import sets it, ADR 0026), for people who may edit the project.
   * `onlyIfEmpty` refuses when the scope has any record of the entity by the time it is saved, checked under the
   * entity's lock, so of two saved at once only one goes through (a schedule built from the BOQ, ADR 0046).
   * `replace` overrides or rebases the records that are there already (ADR 0047), for entities whose adapter can
   * remove records and people who may change them; without it rows only update and add.
   */
  async commit(ctx: RequestContext, batchId: string, opts: { inline?: boolean } & CommitOptions = {}): Promise<ImportBatchView> {
    const batch = await this.owned(ctx, batchId);
    if (batch.status !== "validated") throw new ConflictException(statusConflict(batch.status));
    const scope = await this.batchScope(ctx, batch);
    this.require(ctx, scope.definition, "create");
    const adoptCalendar = !!opts.adoptCalendar;
    if (adoptCalendar) {
      if (!scope.project) throw new BadRequestException("Only a schedule imported into a project can set its calendar.");
      if (!can(ctx.access, "projects", "edit")) throw new ForbiddenException("Your role does not allow changing the calendar of this project.");
    }
    if (opts.replace) {
      this.require(ctx, scope.definition, "edit");
      if (!this.adapter(batch.entity).remove) throw new BadRequestException("An import of these records cannot remove existing ones.");
    }
    const { inline, ...options } = opts;
    if (batch.totalRows > IMPORT_JOB_THRESHOLD && !inline) {
      const [moved] = await this.db
        .update(importBatches)
        .set({ status: "committing", error: null })
        .where(and(eq(importBatches.id, batch.id), eq(importBatches.tenantId, ctx.tenantId), eq(importBatches.status, "validated")))
        .returning({ id: importBatches.id });
      if (!moved) throw new ConflictException("This import is already being saved.");
      await this.jobs.send<ImportJob>(IMPORT_QUEUE, { batchId: batch.id, tenantId: ctx.tenantId, step: "commit", ...options });
    } else {
      await this.runCommit(scope, batch, options);
    }
    return this.view(ctx, await this.batch(ctx, batch.id));
  }

  /**
   * A checked batch against the records that are there now: which of them the file does not have, and which cannot be
   * removed. What the file changes and adds are the batch's own rows.
   */
  async comparison(ctx: RequestContext, batchId: string): Promise<ImportComparison> {
    const batch = await this.owned(ctx, batchId);
    if (batch.status !== "validated") throw new ConflictException(statusConflict(batch.status));
    const scope = await this.batchScope(ctx, batch);
    const def = scope.definition;
    const adapter = this.adapter(batch.entity);
    const existing = adapter.remove ? await adapter.load(scope, this.db) : [];
    const revision = revisionOf(def, existing);
    if (!existing.length || !can(ctx.access, def.module, "edit")) return { asks: false, revision, existing: existing.length, inUse: { count: 0, reasons: [] }, missing: [] };
    const rows = await this.db
      .select({ action: importBatchRows.action, recordId: importBatchRows.recordId, values: importBatchRows.values })
      .from(importBatchRows)
      .where(and(eq(importBatchRows.batchId, batch.id), eq(importBatchRows.tenantId, ctx.tenantId)));
    const matched = new Set(rows.map((r) => r.recordId));
    const errorKeys = new Set(rows.filter((r) => r.action === "error").map((r) => businessKeyOf(def, r.values)));
    const missing = missingRecords(def, existing, errorKeys).filter((r) => !matched.has(r.id));
    const inUse = (await adapter.inUse?.(scope, this.db, existing.map((r) => r.id))) ?? new Map<string, string>();
    const idOf = new Map(missing.map((r) => [businessKeyOf(def, r.values), r.id]));
    const shown = importFields(def, ctx.access.fields).filter((f) => !f.importHidden);
    const parentOf = (r: ExistingRecord) => {
      const parent = adapter.parentField ? r.values[adapter.parentField] : null;
      return parent ? (idOf.get(businessKeyOf(def, { [def.businessKey[0]!]: parent })) ?? null) : null;
    };
    return {
      asks: true,
      revision,
      existing: existing.length,
      inUse: { count: inUse.size, reasons: [...inUse.values()].slice(0, 3) },
      missing: missing
        .map((r) => ({
          id: r.id,
          parentId: parentOf(r),
          businessKey: def.businessKey.map((k) => String(r.values[k] ?? "")).join(" / "),
          values: Object.fromEntries(shown.map((f) => [f.key, r.values[f.key] ?? null])),
          inUse: inUse.get(r.id) ?? null,
        }))
        .sort((a, b) => a.businessKey.localeCompare(b.businessKey, "en", { numeric: true })),
    };
  }

  /**
   * Undoes a committed batch: deletes the records it created, puts back the ones it removed and restores the ones it updated. Refuses with the
   * reason when a record it created or updated was changed since (an input field of a created record differs from
   * what the commit left in it, or a field an update wrote holds another value), a record it updated was deleted
   * since, or its records are used downstream. `tx` runs it in the caller's transaction.
   */
  async revert(ctx: RequestContext, batchId: string, opts: { tx?: Tx } = {}): Promise<ImportBatchView> {
    const batch = await this.batch(ctx, batchId);
    const scope: ImportScope = { ...(await this.batchScope(ctx, batch)), phase: "revert" };
    this.require(ctx, scope.definition, "create");
    if (batch.updateCount > 0 || batch.deleteCount > 0) this.require(ctx, scope.definition, "edit");
    const adapter = this.adapter(batch.entity);
    // Inside a caller's transaction (a project import reverting its steps, all or none), as a savepoint of it.
    await (opts.tx ?? this.db).transaction(async (tx) => {
      const [locked] = await tx.select().from(importBatches).where(and(eq(importBatches.id, batch.id), eq(importBatches.tenantId, ctx.tenantId))).for("update");
      if (locked?.status !== "committed") throw new ConflictException(locked?.status === "reverted" ? "This import was already reverted." : "Only a saved import can be reverted.");
      await this.lockEntity(tx, ctx.tenantId, batch);
      const rows = await tx
        .select()
        .from(importBatchRows)
        .where(and(eq(importBatchRows.batchId, batch.id), eq(importBatchRows.tenantId, ctx.tenantId), inArray(importBatchRows.action, ["create", "update", "delete"])))
        .orderBy(asc(importBatchRows.rowNumber));
      const current = new Map((await adapter.load(scope, tx)).map((r) => [r.id, r.values]));
      const records: BatchRecords = { created: [], updated: [], removed: [] };
      const keys = new Map([...current].map(([id, values]) => [businessKeyOf(scope.definition, values), id]));
      const changed: string[] = [];
      for (const r of rows) {
        if (!r.recordId) continue;
        const now = current.get(r.recordId);
        const key = r.businessKey || `row ${r.rowNumber}`;
        if (r.action === "delete") {
          // Rows come in order, removed records last: one with its key that this batch did not add is in its place.
          const taken = keys.get(businessKeyOf(scope.definition, r.values));
          if (taken && !records.created.includes(taken)) changed.push(`${key} was added again`);
          else records.removed.push({ id: r.recordId, snapshot: r.committedValues ?? {} });
          continue;
        }
        if (r.action === "create") {
          // A created record deleted since needs no undoing; one changed since holds someone's work, which deleting it would lose.
          if (!now) continue;
          if (asLeft(scope.definition, now, r.committedValues ?? r.values)) records.created.push(r.recordId);
          else changed.push(`${key} was changed`);
          continue;
        }
        const before = r.before ?? {};
        const after = Object.fromEntries(Object.keys(before).map((k) => [k, r.values[k] ?? null]));
        if (!now) changed.push(`${key} was deleted`);
        else if (!asLeft(scope.definition, now, after)) changed.push(`${key} was changed`);
        else records.updated.push({ id: r.recordId, before, after });
      }
      if (changed.length) {
        const more = changed.length > 3 ? ` and ${changed.length - 3} more` : "";
        throw new ConflictException(`This import cannot be reverted: ${changed.slice(0, 3).join(", ")}${more} after it.`);
      }
      const reason = await adapter.usage(scope, tx, records);
      if (reason) throw new ConflictException(`This import cannot be reverted: ${reason}`);
      await adapter.revert(scope, tx, records);
      await tx
        .update(importBatches)
        .set({ status: "reverted", revertedAt: new Date(), revertedBy: ctx.identityId })
        .where(and(eq(importBatches.id, batch.id), eq(importBatches.tenantId, ctx.tenantId)));
      await this.audit.record(ctx, { action: "revert_import", entityType: batch.entity, entityId: batch.id, after: { deleted: records.created.length, restored: records.updated.length, putBack: records.removed.length }, source: "import" }, tx);
    });
    return this.view(ctx, await this.batch(ctx, batch.id));
  }

  // ---------- Reading ----------

  async get(ctx: RequestContext, batchId: string): Promise<ImportBatchView> {
    const batch = await this.batch(ctx, batchId);
    await this.batchScope(ctx, batch);
    return this.view(ctx, batch);
  }

  /** Rows of a batch's file, in sheet order, optionally of one action. Values of fields the caller does not see are left out. */
  async rows(ctx: RequestContext, batchId: string, query: { action?: ImportAction; offset: number; limit: number }): Promise<ImportRowsPage> {
    const batch = await this.batch(ctx, batchId);
    const scope = await this.batchScope(ctx, batch);
    const where = and(eq(importBatchRows.batchId, batch.id), eq(importBatchRows.tenantId, ctx.tenantId), query.action ? eq(importBatchRows.action, query.action) : inArray(importBatchRows.action, IMPORT_ACTIONS));
    const [{ total } = { total: 0 }] = await this.db.select({ total: count() }).from(importBatchRows).where(where);
    const rows = await this.db.select().from(importBatchRows).where(where).orderBy(asc(importBatchRows.rowNumber)).offset(query.offset).limit(query.limit);
    const hidden = new Set(scope.definition.fields.filter((f) => !seesDefinedField(f, ctx.access.fields)).map((f) => f.key));
    const visible = (v: Record<string, unknown> | null) => (v ? Object.fromEntries(Object.entries(v).filter(([k]) => !hidden.has(k))) : null);
    return {
      total,
      rows: rows.map((r) => ({
        rowNumber: r.rowNumber,
        action: r.action as ImportAction,
        businessKey: r.businessKey,
        recordId: r.recordId,
        values: visible(r.values)!,
        before: visible(r.before),
        issues: r.issues,
      })),
    };
  }

  /** The import log of a project (its entities the caller may view), newest first. */
  async projectLog(ctx: RequestContext, projectId: string): Promise<ImportBatchView[]> {
    await this.access.get(ctx, projectId);
    const entities = ENTITY_KEYS.filter((k) => ENTITY_DEFINITIONS[k].scope === "project" && can(ctx.access, ENTITY_DEFINITIONS[k].module, "view"));
    return this.logOf(ctx, and(eq(importBatches.projectId, projectId), entities.length ? inArray(importBatches.entity, entities) : sql`false`));
  }

  /** The import log of tenant entities (parties) the caller may view, newest first. */
  async tenantLog(ctx: RequestContext): Promise<ImportBatchView[]> {
    const entities = ENTITY_KEYS.filter((k) => ENTITY_DEFINITIONS[k].scope === "tenant" && can(ctx.access, ENTITY_DEFINITIONS[k].module, "view"));
    return this.logOf(ctx, and(isNull(importBatches.projectId), entities.length ? inArray(importBatches.entity, entities) : sql`false`));
  }

  /** A signed link to the uploaded file. */
  async fileUrl(ctx: RequestContext, batchId: string): Promise<string> {
    const batch = await this.batch(ctx, batchId);
    const scope = await this.batchScope(ctx, batch);
    // The file holds every column as uploaded: only the uploader, or a role that sees all of the entity's fields, gets it.
    if (batch.identityId !== ctx.identityId && scope.definition.fields.some((f) => !seesDefinedField(f, ctx.access.fields))) {
      throw new ForbiddenException("The file may hold fields your role does not see.");
    }
    return this.storage.downloadUrl(batch.fileKey, { contentType: contentType(batch.fileKey), fileName: batch.fileName, attachment: true });
  }

  // ---------- Running the steps ----------

  /**
   * Plans every row against the records as they are: cell validation, the adapter's prepare step, business-key
   * matching, then the adapter's rules. Returns the rows and the adapter's warnings for the batch.
   */
  private async plan(scope: ImportScope, batch: Batch, table: ImportTable, db: DbOrTx, replace?: ImportReplace): Promise<{ rows: PlannedRow[]; warnings: string[]; removed: ExistingRecord[] }> {
    const adapter = this.adapter(batch.entity);
    const all = await adapter.load(scope, db);
    let existing = all;
    const visible = scope.ctx.access.fields;
    // Only the columns of fields the role sees reach an adapter's own reading, so a hidden column is never read.
    const seen = new Set(importFields(scope.definition, visible).map((f) => f.key));
    const mapping = Object.fromEntries(Object.entries(batch.mapping ?? {}).filter(([k]) => seen.has(k)));
    const input = {
      definition: scope.definition,
      context: { label: scope.label, pack: scope.pack, dateOrder: scope.dateOrder },
      visible,
      table,
      headerRow: batch.headerRow,
      mapping,
      existing,
      fill: adapter.fill ? await adapter.fill(scope, db) : undefined,
      source: adapter.read ? adapter.read(scope, { table, headerRow: batch.headerRow, mapping, existing }) : undefined,
    };
    const validated = validateRows(input);
    let removed: ExistingRecord[] = [];
    if (replace) {
      removed = await this.removals(scope, adapter, all, validated, replace, db);
      const gone = new Set(removed.map((r) => r.id));
      existing = all.filter((r) => !gone.has(r.id));
      input.existing = existing;
    }
    const warnings = adapter.prepare ? await adapter.prepare(scope, validated.filter(plannable), existing, db) : [];
    const rows = matchRows(input, validated);
    if (replace?.mode === "rebase") {
      for (const r of rows) {
        if (r.action !== "update" || chosen(replace.changed, ["file", "saved"], r.rowNumber) === "file") continue;
        r.action = "skip";
        r.values = { ...r.row };
        r.before = null;
        r.issues.push({ field: "", column: null, message: "Kept as it was.", level: "warning" });
      }
    }
    if (!can(scope.ctx.access, scope.definition.module, "edit")) {
      const what = withLabels(`{${scope.definition.labelKey}:many}`, scope.label).toLowerCase();
      for (const r of rows) if (r.action === "update") r.issues.push({ field: "", column: null, message: `Your role can add ${what} but not change existing ones.` });
      settle(rows);
    }
    await adapter.check?.(
      scope,
      rows.filter((r) => r.action !== "error" && !r.ignored),
      existing,
      db,
    );
    settle(rows);
    // Adapters name the field of an issue; its column comes from the mapping.
    for (const r of rows) for (const i of r.issues) if (i.column === null && i.field && batch.mapping?.[i.field] !== undefined) i.column = batch.mapping[i.field]!;
    return { rows, warnings, removed };
  }

  /**
   * The existing records a commit removes (ADR 0047), leaving out the new rows the person did not want. Refuses when
   * the records are not the ones that were compared, or when an override would remove one that is in use.
   */
  private async removals(scope: ImportScope, adapter: ImportAdapter, all: ExistingRecord[], validated: ValidatedRow[], replace: ImportReplace, db: DbOrTx): Promise<ExistingRecord[]> {
    const def = scope.definition;
    const many = withLabels(`{${def.labelKey}:many}`, scope.label).toLowerCase();
    if (revisionOf(def, all) !== replace.revision) throw new ConflictException(changedSince(scope));
    const inUse = (await adapter.inUse?.(scope, db, all.map((r) => r.id))) ?? new Map<string, string>();
    if (replace.mode === "override") {
      const [reason] = inUse.values();
      if (reason) throw new ConflictException(`The existing ${many} cannot be replaced: ${reason} Nothing was saved.`);
      return all;
    }
    const keyOf = (v: ValidatedRow) => businessKeyOf(def, v.row ?? v.cells);
    const saved = new Set(all.map((r) => businessKeyOf(def, r.values)));
    for (const v of validated) {
      if (plannable(v) && !saved.has(keyOf(v)) && chosen(replace.added, ["add", "skip"], v.rowNumber) === "skip") v.ignored = "Left out of this import.";
    }
    const missing = missingRecords(def, all, new Set(validated.filter((v) => v.row || v.issues.length).map(keyOf)));
    return recordsToRemove(def, missing, replace, inUse, adapter.parentField);
  }

  private async runDryRun(scope: ImportScope, batch: Batch, table?: ImportTable) {
    const t = table ?? readTable(await this.bookOf(batch), batch.sheet!);
    const { rows, warnings: found } = await this.plan({ ...scope, phase: "check" }, batch, t, this.db);
    const warnings = [
      ...(t.warnings ?? []),
      ...ignoredColumns(scope.definition, headerCells(t, batch.headerRow), scope.label, scope.ctx.access.fields).map((c) => `Column "${c.header}" is not read: your role does not see this field.`),
      ...found,
    ];
    await this.db.transaction(async (tx) => {
      // A commit or another check may have moved the batch on meanwhile: never overwrite a saved batch's rows.
      const [locked] = await tx.select({ status: importBatches.status }).from(importBatches).where(and(eq(importBatches.id, batch.id), eq(importBatches.tenantId, scope.ctx.tenantId))).for("update");
      if (!locked || ![...DRY_RUN_FROM, "validating"].includes(locked.status as ImportStatus)) throw new ConflictException(statusConflict(locked?.status ?? "missing"));
      await this.saveRows(tx, scope.ctx.tenantId, batch.id, rows);
      const counts = countActions(rows);
      await tx
        .update(importBatches)
        .set({ status: "validated", validatedAt: new Date(), error: null, warnings, ...countColumns(counts) })
        .where(and(eq(importBatches.id, batch.id), eq(importBatches.tenantId, scope.ctx.tenantId)));
    });
  }

  private async runCommit(scope: ImportScope, batch: Batch, opts: CommitOptions = {}) {
    const adapter = this.adapter(batch.entity);
    const book = await this.bookOf(batch);
    const table = readTable(book, batch.sheet!);
    const calendar = opts.adoptCalendar ? (book.calendar?.(batch.sheet!) ?? null) : null;
    if (opts.adoptCalendar && !calendar) throw new BadRequestException("This file has no working calendar to use for the project.");
    await this.db.transaction(async (tx) => {
      const [locked] = await tx.select().from(importBatches).where(and(eq(importBatches.id, batch.id), eq(importBatches.tenantId, scope.ctx.tenantId))).for("update");
      if (!locked || !["validated", "committing"].includes(locked.status)) throw new ConflictException(statusConflict(locked?.status ?? "missing"));
      await this.lockEntity(tx, scope.ctx.tenantId, locked);
      if (opts.onlyIfEmpty && (await adapter.load(scope, tx)).length) {
        throw new ConflictException(`There are ${withLabels(`{${scope.definition.labelKey}:many}`, scope.label).toLowerCase()} already, so nothing was saved.`);
      }
      // Checked against other records than there are now: with nothing to ask then, there may be now (ADR 0047).
      // With `replace`, its own revision is checked where the records are removed.
      if (opts.revision && !opts.replace && adapter.remove && revisionOf(scope.definition, await adapter.load(scope, tx)) !== opts.revision) {
        throw new ConflictException(changedSince(scope));
      }
      if (opts.sourceRevision) await adapter.checkSource?.(scope, tx, opts.sourceRevision);
      const { rows, removed } = await this.plan({ ...scope, phase: "commit" }, locked, table, tx, opts.replace);
      const write = rows.filter((r) => r.action === "create" || r.action === "update");
      if (opts.replace) {
        // A row the choices break would be left out without the person knowing: a change to a removed record (no name,
        // say), or an activity under a new one that was left out. Only rows that were errors at the check may stay so.
        const known = new Set((await tx.select({ n: importBatchRows.rowNumber }).from(importBatchRows).where(and(eq(importBatchRows.batchId, batch.id), eq(importBatchRows.tenantId, scope.ctx.tenantId), eq(importBatchRows.action, "error")))).map((r) => r.n));
        const first = rows.find((r) => r.action === "error" && !known.has(r.rowNumber));
        if (first) throw new ConflictException(`These choices cannot be saved: row ${first.rowNumber}: ${first.issues.find((i) => i.level !== "warning")?.message ?? "it has errors."} Nothing was saved.`);
        if (opts.replace.mode === "override" && !write.length) throw new ConflictException("The file cannot replace what is there, because it has no rows to import. Nothing was saved.");
      }
      const snapshots = removed.length ? await adapter.remove!(scope, tx, removed.map((r) => r.id)) : new Map<string, Record<string, unknown>>();
      if (write.length) await adapter.apply(scope, tx, write);
      // A created row names its record, unless the adapter wrote it elsewhere (and said where in a warning).
      const missing = write.find((r) => !r.recordId && !(r.action === "create" && r.writtenElsewhere && r.issues.some((i) => i.level === "warning")));
      if (missing) throw new Error(`The ${batch.entity} import adapter did not report the record of row ${missing.rowNumber}`);
      await this.saveRows(tx, scope.ctx.tenantId, batch.id, rows, await committedValues(adapter, scope, tx, write));
      await this.saveRemoved(tx, scope, batch, rows, removed, snapshots);
      if (calendar) {
        // The settings service audits the project's new calendar (and the company calendar it adds, if any).
        const holidays = calendar.holidays.map((h) => ({ date: h.date, name: h.name, everyYear: false }));
        const adopted = await this.settings.adoptCalendar(scope.ctx, scope.project!.id, { name: calendar.name, workdays: calendar.workdays, holidays }, { tx });
        if (!adopted) throw new ConflictException("The company keeps the most calendars it may, and none matches the file's. Import without the file's calendar, or remove a company calendar first.");
      }
      const counts = countActions(rows);
      await tx
        .update(importBatches)
        .set({ status: "committed", committedAt: new Date(), error: null, ...countColumns(counts), deleteCount: removed.length })
        .where(and(eq(importBatches.id, batch.id), eq(importBatches.tenantId, scope.ctx.tenantId)));
      await this.audit.record(scope.ctx, { action: "import", entityType: batch.entity, entityId: batch.id, after: { fileName: batch.fileName, projectId: batch.projectId, ...counts, ...(opts.replace ? { mode: opts.replace.mode, removed: removed.length } : {}) }, source: "import" }, tx);
    });
  }

  /**
   * Reads an upload in the background: runs its reader's prepare step (the conversion), keeps the result beside the
   * file, and finds the sheet and header row, as an upload in the request does. The batch stays "uploaded".
   */
  private async runRead(scope: ImportScope, batch: Batch) {
    const reader = this.reader(batch.reader);
    const prepared = await reader.prepare!({ name: batch.fileName, bytes: await this.storage.get(batch.fileKey) });
    const book = await this.open(reader, prepared);
    const tables = book.sheets.map((s) => ({ name: s, table: readTable(book, s) }));
    const layout = detectLayout(scope.definition, tables, scope.label);
    const table = tables.find((t) => t.name === layout.sheet)!.table;
    await this.storage.put(importReadKey(batch.fileKey), prepared, "application/json", "private, no-store");
    // Reading takes minutes: a project deleted meanwhile has had its files cleared already (ADR 0049).
    const [still] = await this.db.select({ id: importBatches.id }).from(importBatches).where(and(eq(importBatches.id, batch.id), eq(importBatches.tenantId, scope.ctx.tenantId)));
    if (!still) return void (await this.storage.delete([importReadKey(batch.fileKey), batch.fileKey]));
    await this.db
      .update(importBatches)
      .set({ sheet: layout.sheet, headerRow: layout.headerRow, totalRows: dataRowCount(table, layout.headerRow), error: null })
      .where(and(eq(importBatches.id, batch.id), eq(importBatches.tenantId, scope.ctx.tenantId), eq(importBatches.status, "uploaded"), isNull(importBatches.sheet)));
  }

  /** A background step. Safe to run twice: it only acts while the batch still waits for it. */
  private async runJob({ batchId, tenantId, step, ...options }: ImportJob, job?: JobInfo) {
    const [batch] = await this.db.select().from(importBatches).where(and(eq(importBatches.id, batchId), eq(importBatches.tenantId, tenantId)));
    if (!batch) return;
    if (step === "read" ? !isReading(batch) : batch.status !== (step === "dry_run" ? "validating" : "committing")) return;
    try {
      const access = await loadAccess(this.db, tenantId, batch.membershipId);
      if (!access) throw new Error("The person who started this import is no longer an active member.");
      const ctx: RequestContext = { tenantId, identityId: batch.identityId, membershipId: batch.membershipId, role: access.role.key, source: "ui", access };
      const scope = await this.batchScope(ctx, batch);
      this.require(ctx, scope.definition, "create");
      if (step === "read") await this.runRead(scope, batch);
      else if (step === "dry_run") await this.runDryRun(scope, batch);
      else await this.runCommit(scope, batch, options);
    } catch (e) {
      const failed = e instanceof FileConversionError ? e : (e as Error)?.cause;
      const retryable = failed instanceof FileConversionError && failed.retryable;
      if (step === "read" && retryable) {
        const limit = this.policy.retryLimit ?? DEFAULT_QUEUE_OPTIONS.retryLimit ?? 0;
        if ((job?.retryCount ?? limit) < limit) {
          // The converter is down or busy: the queue tries again; the batch says so meanwhile.
          await this.db.update(importBatches).set({ error: failed.retrying }).where(and(eq(importBatches.id, batchId), eq(importBatches.tenantId, tenantId)));
          throw new Error(`Import ${batchId}: reading the file failed on attempt ${(job?.retryCount ?? 0) + 1}, trying again`, { cause: e });
        }
      }
      const message = step === "read" && retryable ? failed.unavailable : e instanceof HttpException || e instanceof Error ? e.message : String(e);
      if (!(e instanceof HttpException) && !(e instanceof FileConversionError)) this.log.error(`Import ${batchId} ${step} failed: ${message}`);
      // A failed dry run can be run again; a failed commit leaves the batch validated, to confirm again; a file that
      // could not be read is uploaded again.
      await this.db
        .update(importBatches)
        .set({ status: step === "commit" ? "validated" : "failed", error: message })
        .where(and(eq(importBatches.id, batchId), eq(importBatches.tenantId, tenantId)));
    }
  }

  private async saveRows(tx: Tx, tenantId: string, batchId: string, rows: PlannedRow[], committed?: Map<string, Record<string, unknown>>) {
    await tx.delete(importBatchRows).where(and(eq(importBatchRows.batchId, batchId), eq(importBatchRows.tenantId, tenantId)));
    for (let i = 0; i < rows.length; i += CHUNK) {
      await tx.insert(importBatchRows).values(
        rows.slice(i, i + CHUNK).map((r) => ({
          tenantId,
          batchId,
          rowNumber: r.rowNumber,
          action: r.action,
          businessKey: r.businessKey.slice(0, 500),
          recordId: r.action === "error" ? null : r.recordId,
          // Updates keep the whole row for the log; `before` names the fields the update changed.
          values: r.action === "update" ? r.row : r.values,
          before: r.action === "update" ? r.before : null,
          committedValues: r.action === "create" && r.recordId ? (committed?.get(r.recordId) ?? null) : null,
          issues: r.issues,
        })),
      );
    }
  }

  /** Keeps the records a commit removed with the batch, numbered after the file's rows, for the log and the revert. */
  private async saveRemoved(tx: Tx, scope: ImportScope, batch: Batch, rows: PlannedRow[], removed: ExistingRecord[], snapshots: Map<string, Record<string, unknown>>) {
    const last = rows.reduce((n, r) => Math.max(n, r.rowNumber), batch.headerRow + 1);
    for (let i = 0; i < removed.length; i += CHUNK) {
      await tx.insert(importBatchRows).values(
        removed.slice(i, i + CHUNK).map((r, j) => {
          const snapshot = snapshots.get(r.id);
          if (!snapshot) throw new Error(`The ${batch.entity} import adapter kept nothing of removed record ${r.id}`);
          return {
            tenantId: scope.ctx.tenantId,
            batchId: batch.id,
            rowNumber: last + 1 + i + j,
            action: "delete",
            businessKey: scope.definition.businessKey.map((k) => String(r.values[k] ?? "")).join(" / ").slice(0, 500),
            recordId: r.id,
            values: r.values,
            committedValues: snapshot,
          };
        }),
      );
    }
  }

  /** One import or revert at a time per entity and scope, so two files cannot both create the same business key. */
  private async lockEntity(tx: Tx, tenantId: string, batch: Batch) {
    await tx.execute(importLock(tenantId, batch.projectId, batch.entity));
  }

  // ---------- Helpers ----------

  /** Stores a batch's file and creates the batch, "uploaded"; the dry run comes next. */
  private async createBatch(
    ctx: RequestContext,
    entity: EntityKey,
    projectId: string | null,
    file: { name: string; bytes: Buffer; reader: ImportFileReader; sheet: string | null; headerRow: number; totalRows: number; mapping: Record<string, number> | null; parentImportId?: string | null },
  ): Promise<Batch> {
    const id = newId();
    const { reader } = file;
    const ext = reader.extensions.find((e) => file.name.toLowerCase().endsWith(e)) ?? reader.extensions[0]!;
    const key = importFileKey(ctx.tenantId, projectId, id, ext);
    await this.storage.put(key, file.bytes, contentType(key), "private, no-store");
    await this.db.insert(importBatches).values({
      id,
      tenantId: ctx.tenantId,
      projectId,
      entity,
      identityId: ctx.identityId!,
      membershipId: ctx.membershipId!,
      fileName: file.name.slice(0, 200),
      fileKey: key,
      fileSize: file.bytes.length,
      reader: reader.key,
      sheet: file.sheet,
      headerRow: file.headerRow,
      mapping: file.mapping,
      totalRows: file.totalRows,
      parentImportId: file.parentImportId ?? null,
    });
    await this.audit.record(ctx, { action: "upload_import", entityType: entity, entityId: id, after: { fileName: file.name, projectId } });
    return this.batch(ctx, id);
  }

  /** The table a dry run reads, once its sheet, header row and mapping are checked; refuses them with a message for people. */
  private checkedLayout(ctx: RequestContext, scope: ImportScope, book: ImportWorkbook, input: { sheet: string; headerRow: number; mapping: Record<string, number> }): ImportTable {
    if (!book.sheets.includes(input.sheet)) throw new BadRequestException(`The file has no sheet "${input.sheet}".`);
    const table = readTable(book, input.sheet);
    if (input.headerRow >= Math.max(table.rows.length, 1)) throw new BadRequestException("The header row is below the last row of the sheet.");
    const headers = headerCells(table, input.headerRow);
    const columns = Math.max(headers.length, ...table.rows.map((r) => r.length));
    const problems = mappingProblems(scope.definition, input.mapping, columns, scope.label, ctx.access.fields);
    if (problems.length) throw new BadRequestException({ message: problems[0], issues: problems.map((message) => ({ path: "mapping", message })) });
    return table;
  }

  private adapter(entity: string): ImportAdapter {
    const a = this.adapters.get(entity as EntityKey);
    if (!a) throw new NotFoundException(`Nothing imports "${entity}" yet.`);
    return a;
  }

  private reader(key: string): ImportFileReader {
    const r = this.readers.find((x) => x.key === key);
    if (!r) throw new Error(`No import reader "${key}"`);
    return r;
  }

  private async open(reader: ImportFileReader, bytes: Buffer): Promise<ImportWorkbook> {
    try {
      return await reader.open(bytes, { maxRows: IMPORT_MAX_ROWS });
    } catch (e) {
      throw new BadRequestException((e as Error).message, { cause: e });
    }
  }

  /**
   * A stored batch's file, opened: what its reader's prepare step kept, for readers that have one, else the upload.
   * Refuses while the file is still being read, and when it could not be read.
   */
  private async bookOf(batch: Batch): Promise<ImportWorkbook> {
    if (batch.sheet === null) throw new ConflictException(isReading(batch) ? "The file is still being read." : "The file could not be read. Upload it again.");
    const reader = this.reader(batch.reader);
    return this.open(reader, await this.storage.get(reader.prepare ? importReadKey(batch.fileKey) : batch.fileKey));
  }

  private require(ctx: RequestContext, def: EntityDefinition, action: Action) {
    if (!can(ctx.access, def.module, action)) throw new ForbiddenException("Your role does not allow this");
  }

  /** The scope of a step: the project the caller may access (or none for tenant entities), labels, pack and definition. */
  private async scope(ctx: RequestContext, adapter: ImportAdapter, projectId: string | null, batchId: string): Promise<ImportScope> {
    const shared = ENTITY_DEFINITIONS[adapter.entity];
    if ((shared.scope === "project") !== !!projectId) {
      const { label: t } = await tenantLabels(this.db, ctx.tenantId);
      const project = t("project", "one").toLowerCase();
      throw new NotFoundException(shared.scope === "project" ? `Choose a ${project} to import into.` : `These records belong to the whole ${t("tenant", "one").toLowerCase()}, not a ${project}.`);
    }
    const project = projectId ? await this.access.get(ctx, projectId) : null;
    const label = project ? (await projectLabels(this.db, ctx.tenantId, project.id)).label : (await tenantLabels(this.db, ctx.tenantId)).label;
    const settings = project ? await this.settings.forProject(ctx, project) : await this.settings.ofTenant(ctx.tenantId);
    const base = {
      ctx,
      batchId,
      project: project ? { id: project.id, code: project.code, vertical: project.vertical, timezone: project.timezone } : null,
      pack: project ? getPack(project.vertical as VerticalKey) : null,
      label: (key: string, form: "one" | "many") => label(key, form),
      dateOrder: settings.scheduleDateOrder,
    };
    const definition = adapter.definition ? await adapter.definition(base) : shared;
    if (definition.key !== shared.key || definition.scope !== shared.scope || definition.module !== shared.module || definition.businessKey.join() !== shared.businessKey.join()) {
      throw new Error(`The ${adapter.entity} import adapter changed the definition's key, scope, module or business key`);
    }
    return { ...base, definition };
  }

  /** The scope of an existing batch; checks the caller may see it (project access and the module's view action). */
  private async batchScope(ctx: RequestContext, batch: Batch): Promise<ImportScope> {
    const scope = await this.scope(ctx, this.adapter(batch.entity), batch.projectId, batch.id);
    this.require(ctx, scope.definition, "view");
    return scope;
  }

  private async batch(ctx: RequestContext, batchId: string): Promise<Batch> {
    if (!isUuid(batchId)) throw new NotFoundException("Import not found");
    const [batch] = await this.db.select().from(importBatches).where(and(eq(importBatches.id, batchId), eq(importBatches.tenantId, ctx.tenantId)));
    if (!batch) throw new NotFoundException("Import not found");
    return batch;
  }

  /** A batch the caller uploaded: only they map, dry-run and confirm it. */
  private async owned(ctx: RequestContext, batchId: string): Promise<Batch> {
    const batch = await this.batch(ctx, batchId);
    if (batch.identityId !== ctx.identityId) throw new ForbiddenException("Only the person who uploaded this file can continue its import.");
    return batch;
  }

  private async analysisOf(ctx: RequestContext, batch: Batch, scope: ImportScope, book: ImportWorkbook, layout: { sheet: string; headerRow: number | null }): Promise<ImportAnalysis> {
    const table = readTable(book, layout.sheet);
    const headerRow = layout.headerRow ?? detectLayout(scope.definition, [{ name: layout.sheet, table }], scope.label).headerRow;
    if (headerRow >= Math.max(table.rows.length, 1)) throw new BadRequestException("The header row is below the last row of the sheet.");
    const headers = headerCells(table, headerRow);
    const [saved] = await this.db
      .select({ mapping: importMappings.mapping })
      .from(importMappings)
      .where(and(eq(importMappings.tenantId, ctx.tenantId), eq(importMappings.identityId, ctx.identityId ?? ""), eq(importMappings.entity, batch.entity)));
    const sameLayout = batch.mapping && batch.sheet === layout.sheet && batch.headerRow === headerRow;
    const mapping = sameLayout ? batch.mapping! : suggestMapping(scope.definition, headers, scope.label, ctx.access.fields, saved?.mapping ?? null, table.exactColumns);
    // Cells of columns the role does not see (rates, amounts for a role without contract money) stay out of the sample.
    const hidden = hiddenColumns(scope.definition, headers, scope.label, ctx.access.fields);
    const sample: (string | null)[][] = [];
    for (let r = headerRow + 1; r < table.rows.length && sample.length < SAMPLE_ROWS; r++) {
      const texts = table.texts[r] ?? [];
      if (texts.every((t) => !t) || (r === headerRow + 1 && isGuidanceRow(texts))) continue;
      sample.push(headers.map((_, c) => (hidden.has(c) ? null : (texts[c] ?? null))));
    }
    const ctxDef = { label: scope.label, pack: scope.pack };
    return {
      batch: await this.view(ctx, batch),
      reader: batch.reader,
      sheets: book.sheets,
      sheet: layout.sheet,
      headerRow,
      headers,
      sample,
      dataRows: dataRowCount(table, headerRow),
      fields: importFields(scope.definition, ctx.access.fields).map((f) => ({
        key: f.key,
        header: fieldHeader(f, scope.label),
        type: f.type,
        required: !!f.required,
        businessKey: scope.definition.businessKey.includes(f.key),
        guidance: fieldGuidance(f, ctxDef),
        ...(f.group ? { group: withLabels(f.group, scope.label) } : {}),
        ...(f.importHidden ? { hidden: true as const } : {}),
        ...(f.lookedUp ? { lookedUp: true as const } : {}),
      })),
      mapping,
      ignored: ignoredColumns(scope.definition, headers, scope.label, ctx.access.fields),
      sheetRows: book.sheetRows ? { ...book.sheetRows } : null,
      calendar: await this.calendarChoice(ctx, scope, book, layout.sheet),
    };
  }

  /** A schedule file's calendar against the project's schedule calendar, when they differ (ImportAnalysis.calendar). */
  private async calendarChoice(ctx: RequestContext, scope: ImportScope, book: ImportWorkbook, sheet: string): Promise<ImportCalendarChoice | null> {
    const file = book.calendar?.(sheet) ?? null;
    if (!file || !scope.project) return null;
    const own = scheduleCalendarOf(await this.settings.forProject(ctx, await this.access.get(ctx, scope.project.id)));
    if (sameWorkingCalendar(own, { workdays: file.workdays, holidays: file.holidays.map((h) => ({ ...h, everyYear: false })) })) return null;
    return {
      file: { name: file.name, workdays: file.workdays, hoursPerDay: file.hoursPerDay, holidays: file.holidays.length },
      project: { name: own.name, workdays: own.workdays, holidays: own.holidays.length },
      canAdopt: can(ctx.access, "projects", "edit"),
    };
  }

  private async logOf(ctx: RequestContext, where: ReturnType<typeof and>): Promise<ImportBatchView[]> {
    const rows = await this.db
      .select()
      .from(importBatches)
      .where(and(eq(importBatches.tenantId, ctx.tenantId), where))
      .orderBy(desc(importBatches.createdAt))
      .limit(200);
    return this.views(ctx, rows);
  }

  private async view(ctx: RequestContext, batch: Batch): Promise<ImportBatchView> {
    return (await this.views(ctx, [batch]))[0]!;
  }

  private async views(ctx: RequestContext, batches: Batch[]): Promise<ImportBatchView[]> {
    const ids = [...new Set(batches.flatMap((b) => [b.identityId, b.revertedBy]).filter((x): x is string => !!x))];
    const people = ids.length ? await this.db.select({ id: identities.id, name: identities.name }).from(identities).where(inArray(identities.id, ids)) : [];
    const name = (id: string) => people.find((p) => p.id === id)?.name ?? "Unknown";
    const iso = (d: Date | null) => (d ? d.toISOString() : null);
    return batches.map((b) => ({
      id: b.id,
      entity: b.entity as EntityKey,
      projectId: b.projectId,
      fileName: b.fileName,
      status: b.status as ImportStatus,
      error: b.error,
      sheet: b.sheet,
      headerRow: b.headerRow,
      mapping: b.mapping,
      totalRows: b.totalRows,
      counts: { create: b.createCount, update: b.updateCount, skip: b.skipCount, error: b.errorCount },
      removed: b.deleteCount,
      warnings: b.warnings,
      background: b.totalRows > IMPORT_JOB_THRESHOLD,
      reading: isReading(b),
      createdBy: { id: b.identityId, name: name(b.identityId) },
      createdAt: b.createdAt.toISOString(),
      validatedAt: iso(b.validatedAt),
      committedAt: iso(b.committedAt),
      revertedAt: iso(b.revertedAt),
      revertedBy: b.revertedBy ? { id: b.revertedBy, name: name(b.revertedBy) } : null,
      mine: b.identityId === ctx.identityId,
      parentImportId: b.parentImportId,
    }));
  }
}

/**
 * The input fields of the records a commit created, read back once the batch was written: what a revert compares
 * them against. Input fields only: system and computed ones (links resolved, totals rolled up, quantity done) are
 * the system's to change and never block a revert.
 */
async function committedValues(adapter: ImportAdapter, scope: ImportScope, tx: Tx, written: PlannedRow[]): Promise<Map<string, Record<string, unknown>>> {
  const ids = new Set(written.filter((r) => r.action === "create" && r.recordId).map((r) => r.recordId!));
  if (!ids.size) return new Map();
  const inputs = scope.definition.fields.filter((f) => f.source === "input");
  return new Map(
    (await adapter.load(scope, tx)).filter((r) => ids.has(r.id)).map((r) => [r.id, Object.fromEntries(inputs.map((f) => [f.key, r.values[f.key] ?? null]))]),
  );
}

/** Whether a record still holds the values a batch left in it: every field of `left` the same (sameValue). */
function asLeft(definition: EntityDefinition, now: Record<string, unknown>, left: Record<string, unknown>): boolean {
  return definition.fields.every((f) => !(f.key in left) || sameValue(f, now[f.key], left[f.key]));
}

function readTable(book: ImportWorkbook, sheet: string): ImportTable {
  try {
    return book.table(sheet);
  } catch (e) {
    throw new BadRequestException((e as Error).message);
  }
}

/** Data rows under the header: rows with any cell, without the template's guidance row. */
function dataRowCount(table: ImportTable, headerRow: number): number {
  let n = 0;
  for (let r = headerRow + 1; r < table.rows.length; r++) {
    const texts = table.texts[r] ?? [];
    if (texts.every((t) => !t)) continue;
    if (r === headerRow + 1 && isGuidanceRow(texts)) continue;
    n++;
  }
  return n;
}

/** Whether a batch's file is still being read by its background job: uploaded, no sheet yet. */
const isReading = (b: Batch) => b.status === "uploaded" && b.sheet === null;

/** Extensions as people read them: "a .xlsx, .xls or .xml" (file formats, not domain words). */
function anyOf(extensions: readonly string[]): string {
  return `a ${extensions.length > 1 ? `${extensions.slice(0, -1).join(", ")} or ${extensions.at(-1)}` : (extensions[0] ?? "supported")}`;
}

const countColumns = (c: Record<ImportAction, number>) => ({ createCount: c.create, updateCount: c.update, skipCount: c.skip, errorCount: c.error });

function statusConflict(status: string): string {
  switch (status) {
    case "validating":
      return "The dry run of this import is still running.";
    case "committing":
      return "This import is being saved.";
    case "committed":
      return "This import is already saved.";
    case "reverted":
      return "This import was reverted.";
    case "uploaded":
    case "failed":
      return "Run the dry run first.";
    default:
      return "This import cannot do that now.";
  }
}
