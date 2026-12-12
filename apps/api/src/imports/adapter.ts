/**
 * The seam between the import engine and an entity (domain model 20.2, ADR 0021 "Writing an import adapter").
 *
 * The engine owns everything generic: reading the file, matching columns, saved mappings, cell validation from the
 * entity definition, field visibility, business-key matching, the dry run, background jobs, the import log and the
 * shape of a revert. An adapter owns what only its entity knows: where its records are, rules across rows and records
 * (a parent must exist, a node type must fit under its parent), how to write them, what uses them downstream, and how
 * to undo its writes.
 *
 * An adapter is a Nest provider of the entity's own module, marked with @RegisterImportAdapter(); the engine finds
 * every marked provider when the application starts, so no file lists them.
 */
import { DiscoveryService } from "@nestjs/core";
import type { DateOrder, DefinitionContext, EntityDefinition, EntityKey, ImportIssue, VerticalPack } from "@pmis/shared";
import type { Db } from "../common/db.module";
import type { RequestContext } from "../common/request-context";
import type { ValidatedRow } from "./engine";

export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
/** The database or the transaction a step runs in. Adapters read and write through it only. */
export type DbOrTx = Db | Tx;

export type Label = NonNullable<DefinitionContext["label"]>;

/** Who imports what where. Built by the engine for every step, in a request or in a background job. */
export interface ImportScope {
  /** The importing person, with their role (the job rebuilds it from their membership). Audit entries use source "import". */
  ctx: RequestContext;
  batchId: string;
  /** Null for tenant entities (parties). */
  project: { id: string; code: string; vertical: string } | null;
  /** The project's vertical pack, for allowed values and rules; null for tenant entities. */
  pack: VerticalPack | null;
  /** The label helper of the project (or the tenant), for messages with domain words. */
  label: Label;
  /** The definition the batch is read with (adapter.definition, or the shared one). */
  definition: EntityDefinition;
  /** How numeric text dates are read: the project's (or the tenant's) date order setting. */
  dateOrder: DateOrder;
}

/** A record that exists, by id, with its values keyed by definition field keys in the form validateRow produces. */
export interface ExistingRecord {
  id: string;
  values: Record<string, unknown>;
}

/** One data row of the file, as the engine planned it. */
export interface PlannedRow {
  /** 1-based row number in the sheet. */
  rowNumber: number;
  action: "create" | "update" | "skip" | "error";
  /** The business key as people read it ("A-12", "PKG-1 / Floor 2"). */
  businessKey: string;
  /** businessKeyOf(definition, values): the matching key. */
  matchKey: string;
  /**
   * Validated values. Create: every mapped field. Update: only the fields that change. Skip: every mapped field.
   * Keys are field keys; fields the role does not see are never here.
   */
  values: Record<string, unknown>;
  /** Every mapped field's validated value, also for updates, for checks that need the whole row. */
  row: Record<string, unknown>;
  /** The existing record (update, skip), or the record the commit created (create, set by apply). */
  recordId: string | null;
  /** Update: the existing values of the fields in `values`. */
  before: Record<string, unknown> | null;
  /** The existing record's values (update, skip). */
  existing: Record<string, unknown> | null;
  issues: ImportIssue[];
}

/** Fills a row's blank values that a new record takes from elsewhere (ImportAdapter.fill). */
export type RowFill = (values: Record<string, unknown>) => Record<string, unknown>;

/** Records of a committed batch, for its revert. */
export interface BatchRecords {
  /** Records the batch created that still exist. */
  created: string[];
  /** Records the batch updated, with the values before it and the values it wrote. */
  updated: { id: string; before: Record<string, unknown>; after: Record<string, unknown> }[];
}

/**
 * An entity's import adapter. Every method runs with the scope of the batch and must filter by
 * `scope.ctx.tenantId` (and the project) in every query.
 */
export interface ImportAdapter {
  /** The entity key of the definition it imports. One adapter per entity. */
  readonly entity: EntityKey;

  /**
   * The definition to read the file with, for example with the project's custom fields added. Defaults to
   * ENTITY_DEFINITIONS[entity]. Must keep the shared definition's key, scope, module and business key.
   */
  definition?(scope: Omit<ImportScope, "definition">): Promise<EntityDefinition> | EntityDefinition;

  /**
   * Every record in scope (the project's, or the tenant's for tenant entities), with the values of the definition's
   * input fields. The engine matches rows to them by business key, decides update or skip by comparing values, keeps
   * before-values from them, and checks before a revert that updated records are as the batch left them.
   */
  load(scope: ImportScope, db: DbOrTx): Promise<ExistingRecord[]>;

  /**
   * Values a new record takes from elsewhere when the file leaves them blank (an allocation's chainage range and side
   * come from its location). Returns a function from a row's validated values to the values with those blanks filled;
   * the engine applies it before matching by business key, so a file that leaves them blank matches the records it
   * created, and a create writes the filled values. Must not change a value the file gives.
   */
  fill?(scope: ImportScope, db: DbOrTx): Promise<RowFill> | RowFill;

  /**
   * Turns validated rows into the values the entity stores, before they are matched to existing records, so a file
   * that says the same thing in other words is a skip, not an update (predecessors written in another order, a finish
   * given as a duration, summary dates spanning their children). Gets every row whose cells passed validation; may
   * change `row.row`, add input fields it derives, and push issues onto `row.issues` (the row becomes an error row).
   * Returns warnings for the whole batch ("Row 7: predecessor 9 is not in the file; the link is skipped"), shown with
   * the dry run. Runs in the dry run and again inside the commit.
   */
  prepare?(scope: ImportScope, rows: (ValidatedRow & { row: Record<string, unknown> })[], existing: ExistingRecord[], db: DbOrTx): Promise<string[]> | string[];

  /**
   * Rules across rows and existing records that one cell cannot show (a parent code must exist in the file or the
   * project, a type must fit under its parent). Gets the rows that passed cell validation (create, update and skip)
   * and pushes issues onto `row.issues`; the engine turns every row with issues into an error row. Rows that fail
   * here are not imported, so a rule that depends on another row must treat a failed row as absent (the location
   * adapter repeats its checks until no new row fails). Runs in the dry run and again inside the commit.
   */
  check?(scope: ImportScope, rows: PlannedRow[], existing: ExistingRecord[], db: DbOrTx): Promise<void> | void;

  /**
   * Writes the create and update rows inside the commit's transaction, in any order the entity needs (parents before
   * children). Sets `row.recordId` on every created row. Writes only the fields in `row.values`: an update leaves
   * every other field as it is. Throwing rolls the whole batch back.
   */
  apply(scope: ImportScope, tx: Tx, rows: PlannedRow[]): Promise<void>;

  /**
   * Why the batch cannot be reverted because its records are used downstream (a location with quantities assigned,
   * a party named on a contract, a record added under a created one after the import), or null when it can.
   * The reason is shown to people as it is, so name the record ("Location B1-F2 has BOQ quantities assigned").
   */
  usage(scope: ImportScope, tx: Tx, records: BatchRecords): Promise<string | null>;

  /** Undoes the batch inside the revert's transaction: deletes `created` and restores `updated` to their before-values. */
  revert(scope: ImportScope, tx: Tx, records: BatchRecords): Promise<void>;
}

/** Marks a provider as the import adapter of its entity. Put it on the class; the class implements ImportAdapter. */
export const RegisterImportAdapter = DiscoveryService.createDecorator<void>();
