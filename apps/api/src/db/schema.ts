/**
 * Database schema. Concepts and rules: docs/domain-model.md.
 * Every tenant-owned table carries tenant_id (ADR 0002).
 * Quantities and money use numeric, never floating point.
 */
import { type AssistantCall, type AssistantReply, type AssistantStep, COST_CURVES, DEFAULT_PAYMENT_TERMS, GSTIN_SHAPE, SPACE_SHAPE_SOURCES, STATUTORY_APPROVAL_STATUSES, STATUTORY_DOCUMENT_KINDS, STATUTORY_DOCUMENT_STATUSES, type CrossSectionInput, type ApprovalStepDef, type Permissions, type SensitivityTag, type CostCurve, type MeasurementRowInput, type NotificationPreferences, type PaymentTerms, type SettingsOverrides } from "@pmis/shared";
import { sql } from "drizzle-orm";
import { DEFAULT_TIMEZONE } from "../common/dates";
import {
  type AnyPgColumn,
  bigint,
  boolean,
  check,
  customType,
  date,
  foreignKey,
  doublePrecision,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

/** Postgres ltree, stored and read as text like "a1b2.c3d4". */
export const ltree = customType<{ data: string }>({ dataType: () => "ltree" });

/** PostGIS geometry in WGS84. Written as GeoJSON via ST_GeomFromGeoJSON; read with ST_AsGeoJSON in queries. */
export const geometry = customType<{ data: string; driverData: string }>({
  dataType: () => "geometry(Geometry, 4326)",
});
/** A PostGIS polygon in WGS84. Written as GeoJSON via ST_GeomFromGeoJSON; read with ST_AsGeoJSON in queries. */
export const polygon = customType<{ data: string; driverData: string }>({
  dataType: () => "geometry(Polygon, 4326)",
});
/** A PostGIS point in WGS84, written with ST_MakePoint and read with ST_X and ST_Y. */
export const point = customType<{ data: string; driverData: string }>({
  dataType: () => "geometry(Point, 4326)",
});

const qty = (name: string) => numeric(name, { precision: 20, scale: 4 });
const money = (name: string) => numeric(name, { precision: 20, scale: 2 });
/** Fixed keys as an SQL list, for check constraints. */
const sqlList = (values: readonly string[]) => sql.raw(`(${values.map((v) => `'${v}'`).join(", ")})`);
/** The cost loading curve keys as an SQL list, for check constraints. */
const curveList = sqlList(COST_CURVES);
/** The node shape sources as an SQL list, for check constraints. */
const shapeSourceList = sqlList(SPACE_SHAPE_SOURCES);
/** A length in metres: a shape's elevation or height, a cross-section width. */
const metres = (name: string) => numeric(name, { precision: 12, scale: 3 });

const id = () => uuid("id").primaryKey().defaultRandom();
const tenantId = () =>
  uuid("tenant_id")
    .notNull()
    .references(() => tenants.id);
const projectId = () =>
  uuid("project_id")
    .notNull()
    .references(() => projects.id, { onDelete: "cascade" });
const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

// ---------- Tenancy and identity ----------

export const tenants = pgTable("tenants", {
  id: id(),
  code: text("code").notNull().unique(),
  name: text("name").notNull(),
  labelOverrides: jsonb("label_overrides").$type<Record<string, { one?: string; many?: string; short?: string }>>()
    .notNull()
    .default({}),
  /** Demo tenants get the demo-only tools, such as the Photon simulator. Set only by the seed or by hand, never through the API. */
  demo: boolean("demo").notNull().default(false),
  /**
   * Test companies are for testers, not customers: every user in one sees the Help module (ADR 0028). Set only by the
   * command line (tenant:create --test) or by hand, never through the API.
   */
  test: boolean("test").notNull().default(false),
  /** Tenant overrides of the built-in settings (ADR 0010). Validated by settingsOverrides in @pmis/shared. */
  settings: jsonb("settings").$type<SettingsOverrides>().notNull().default({}),
  createdAt: createdAt(),
});

/**
 * A login. v1: scoped to one home tenant, so email and phone are unique per tenant (ADR 0002).
 * People sign in with a one-time code sent to their phone; tenant admins may also use a password (ADR 0016).
 */
export const identities = pgTable(
  "identities",
  {
    id: id(),
    homeTenantId: uuid("home_tenant_id")
      .notNull()
      .references(() => tenants.id),
    email: text("email").notNull(),
    /** E.164, for example +919845012345 (normalizePhone in @pmis/shared). */
    phone: text("phone"),
    name: text("name").notNull(),
    /** Only tenant admins sign in with a password; null for everyone else (ADR 0016). */
    passwordHash: text("password_hash"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("identities_tenant_email").on(t.homeTenantId, t.email),
    uniqueIndex("identities_tenant_phone").on(t.homeTenantId, t.phone),
    check("identities_phone_e164", sql`${t.phone} ~ '^\\+[1-9][0-9]{7,14}$'`),
  ],
);

export const parties = pgTable(
  "parties",
  {
    id: id(),
    tenantId: tenantId(),
    name: text("name").notNull(),
    /** Role keys: own, customer, vendor, subcontractor, consultant. */
    roles: text("roles").array().notNull().default(sql`'{}'::text[]`),
    /** The GSTIN (the column keeps its old name, tax_id). Only a GSTIN is meant to be here; anything else shows a problem. Held once per tenant (parties_tenant_gstin). */
    taxId: text("tax_id"),
    /** What the GST records say about a GSTIN (ADR 0035): filled by the import's lookup, or typed in the sheet. */
    legalName: text("legal_name"),
    tradeName: text("trade_name"),
    address: text("address"),
    state: text("state"),
    gstStatus: text("gst_status"),
    /** Why the GSTIN is not good (no registration found, cancelled ...), set by the lookup and cleared when it passes. */
    gstProblem: text("gst_problem"),
    /**
     * The background fetch of the GST details (ADR 0035, issue 19): `pending` until the job has an answer, then `done`, or
     * `failed` when it gave up. Null for a party that never waited for one.
     */
    gstLookupState: text("gst_lookup_state"),
    /** The GSTIN the fetch was queued for. The job writes only while the party still holds it. */
    gstLookupGstin: text("gst_lookup_gstin"),
    /** The import batch that queued the fetch, whose person is told at the end. No foreign key: a batch is never deleted. */
    gstLookupBatchId: uuid("gst_lookup_batch_id"),
    /** Failed tries that were not about the GSTIN (a timeout, a refused key); a used-up plan is not counted. */
    gstLookupAttempts: integer("gst_lookup_attempts").notNull().default(0),
    /** Until when a job run holds the party, so two runs never fetch it at once; a run that dies leaves the lease to expire. */
    gstLookupLeaseUntil: timestamp("gst_lookup_lease_until", { withTimezone: true }),
    /** What the job wrote, by field, so a revert can tell the job's values from changes people made. */
    gstFilled: jsonb("gst_filled").$type<Record<string, string>>(),
    createdAt: createdAt(),
  },
  (t) => [
    // The job's work list, per company.
    index("parties_gst_pending").on(t.tenantId, t.gstLookupBatchId).where(sql`${t.gstLookupState} = 'pending'`),
    // The parties of an import's background fetch, for telling its importer; only parties that went through one are in it.
    index("parties_gst_batch").on(t.tenantId, t.gstLookupBatchId).where(sql`${t.gstLookupBatchId} is not null`),
    // One party per GSTIN in a tenant, so a vendor cannot be added twice under two names. Other tax ids are free text.
    uniqueIndex("parties_tenant_gstin")
      .on(t.tenantId, t.taxId)
      .where(sql`${t.taxId} ~ ${sql.raw(`'${GSTIN_SHAPE.source}'`)}`),
  ],
);

/**
 * The cooldown of the GST lookup provider (ADR 0035): one row (`id` is always 1), because the provider's plan and key are
 * the API's, not a company's, so this holds no tenant data. While `paused_until` is in the future no worker asks the
 * provider. Whoever finds the plan used up (or the key refused) sets it, and queues the one delayed job that wakes the
 * fetch again, in the same transaction.
 */
export const gstFetchCooldown = pgTable(
  "gst_fetch_cooldown",
  {
    id: smallint("id").primaryKey().default(1),
    pausedUntil: timestamp("paused_until", { withTimezone: true }),
    /** What the provider said, for people reading the table. */
    reason: text("reason"),
  },
  (t) => [check("gst_fetch_cooldown_single_row", sql`${t.id} = 1`)],
);

/**
 * A role (domain model 5, ADR 0019): module actions and field visibility, as tenant data. Every tenant has the three
 * system roles; admins add their own. The key is fixed once created; memberships and approval steps refer to it.
 */
export const roles = pgTable(
  "roles",
  {
    id: id(),
    tenantId: tenantId(),
    key: text("key").notNull(),
    /** Null for system roles, whose name is the label of their key (so label overrides rename them). */
    name: text("name"),
    description: text("description"),
    system: boolean("system").notNull().default(false),
    /** Sees every project of the tenant without being added to it. */
    allProjects: boolean("all_projects").notNull().default(false),
    /** Module key to actions. Validated by roleInput in @pmis/shared. */
    permissions: jsonb("permissions").$type<Permissions>().notNull().default({}),
    /** Sensitivity tags the role sees. */
    fields: jsonb("fields").$type<SensitivityTag[]>().notNull().default([]),
    updatedBy: uuid("updated_by").references(() => identities.id),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("roles_tenant_key").on(t.tenantId, t.key), check("roles_name", sql`system or name is not null`)],
);

export const memberships = pgTable(
  "memberships",
  {
    id: id(),
    tenantId: tenantId(),
    identityId: uuid("identity_id")
      .notNull()
      .references(() => identities.id, { onDelete: "cascade" }),
    /** Party this person represents (own company, a vendor, a customer). */
    partyId: uuid("party_id").references(() => parties.id),
    /** Role key; a role of the same tenant (ADR 0019). */
    role: text("role").notNull(),
    active: boolean("active").notNull().default(true),
    /** The person's own notification choices (ADR 0022). Validated by notificationPreferences in @pmis/shared. */
    notificationPreferences: jsonb("notification_preferences").$type<NotificationPreferences>().notNull().default({ email: {} }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("memberships_identity_v1").on(t.identityId),
    foreignKey({ name: "memberships_role_fk", columns: [t.tenantId, t.role], foreignColumns: [roles.tenantId, roles.key] }),
  ],
);

// ---------- Portfolio and projects ----------

export const portfolioGroups = pgTable("portfolio_groups", {
  id: id(),
  tenantId: tenantId(),
  parentId: uuid("parent_id"),
  name: text("name").notNull(),
  path: ltree("path").notNull(),
});

export const projects = pgTable(
  "projects",
  {
    id: id(),
    tenantId: tenantId(),
    code: text("code").notNull(),
    name: text("name").notNull(),
    customerPartyId: uuid("customer_party_id").references(() => parties.id),
    portfolioGroupId: uuid("portfolio_group_id").references(() => portfolioGroups.id),
    vertical: text("vertical").notNull(),
    packVersion: integer("pack_version").notNull().default(1),
    currency: text("currency").notNull().default("INR"),
    /** IANA timezone of the site; dates of work and capture days are read in it. */
    timezone: text("timezone").notNull().default(DEFAULT_TIMEZONE),
    city: text("city"),
    startDate: date("start_date"),
    endDate: date("end_date"),
    status: text("status").notNull().default("active"),
    labelOverrides: jsonb("label_overrides").$type<Record<string, { one?: string; many?: string; short?: string }>>()
      .notNull()
      .default({}),
    /** Project overrides of the tenant settings (ADR 0010). Validated by settingsOverrides in @pmis/shared. */
    settings: jsonb("settings").$type<SettingsOverrides>().notNull().default({}),
    geom: geometry("geom"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("projects_tenant_code").on(t.tenantId, t.code)],
);

export const projectMembers = pgTable(
  "project_members",
  {
    projectId: projectId(),
    membershipId: uuid("membership_id")
      .notNull()
      .references(() => memberships.id, { onDelete: "cascade" }),
    tenantId: tenantId(),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.membershipId] })],
);

// ---------- Locations ----------

/** Reference line of a linear asset. Chainage is measured along it from startChainage. */
export const alignments = pgTable("alignments", {
  id: id(),
  tenantId: tenantId(),
  projectId: projectId(),
  name: text("name").notNull(),
  startChainage: qty("start_chainage").notNull().default("0"),
  endChainage: qty("end_chainage").notNull(),
  geom: geometry("geom"),
});

export const locationNodes = pgTable(
  "location_nodes",
  {
    id: id(),
    tenantId: tenantId(),
    projectId: projectId(),
    parentId: uuid("parent_id"),
    nodeType: text("node_type").notNull(),
    code: text("code").notNull(),
    name: text("name").notNull(),
    /** Materialised path of node ids (hyphens removed), for cheap subtree queries. */
    path: ltree("path").notNull(),
    sort: integer("sort").notNull().default(0),
    alignmentId: uuid("alignment_id").references(() => alignments.id),
    /** Chainage range in metres for linear nodes. */
    fromChainage: qty("from_chainage"),
    toChainage: qty("to_chainage"),
    side: text("side"),
    /** Optional manual roll-up weight; default roll-up weight is allocated value. */
    weight: qty("weight"),
    geom: geometry("geom"),
    attrs: jsonb("attrs").$type<Record<string, unknown>>().notNull().default({}),
  },
  (t) => [
    index("location_nodes_project").on(t.projectId),
    index("location_nodes_path").using("gist", t.path),
    uniqueIndex("location_nodes_project_code").on(t.tenantId, t.projectId, t.code),
  ],
);

// ---------- 3D space (ADR 0027) ----------

/**
 * The shape of a location node in the 3D space (domain model 18.2). A column node (tower) holds the footprint; a level
 * node (floor) holds its base elevation (metres from ground level, negative below) and height, with a null footprint
 * that inherits the nearest ancestor's. Regenerating from the building questions rewrites `generated` rows only, never
 * `dxf` or `ifc` ones.
 */
export const nodeShapes = pgTable(
  "node_shapes",
  {
    id: id(),
    tenantId: tenantId(),
    projectId: projectId(),
    nodeId: uuid("node_id")
      .notNull()
      .references(() => locationNodes.id, { onDelete: "cascade" }),
    source: text("source").notNull(),
    footprint: polygon("footprint"),
    baseElevationM: metres("base_elevation_m"),
    heightM: metres("height_m"),
    /** The placement a `dxf` shape came from (plan slice 6): deleting the plan, or its file, deletes the shape. */
    placementId: uuid("placement_id").references((): AnyPgColumn => modelPlacements.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("node_shapes_node").on(t.nodeId),
    check("node_shapes_provenance", sql`${t.source} = 'generated' or ${t.placementId} is not null`),
    index("node_shapes_project").on(t.tenantId, t.projectId),
    check("node_shapes_source", sql`${t.source} in ${shapeSourceList}`),
    check("node_shapes_height", sql`${t.heightM} is null or ${t.heightM} > 0`),
  ],
);

/**
 * The cross-section template of a road, one per alignment and the same along all of it (shortcut 103): carriageway,
 * median and shoulder widths in metres, and the pavement layers bottom up with their thicknesses.
 */
export const crossSections = pgTable(
  "cross_sections",
  {
    id: id(),
    tenantId: tenantId(),
    projectId: projectId(),
    alignmentId: uuid("alignment_id")
      .notNull()
      .references(() => alignments.id, { onDelete: "cascade" }),
    carriagewayWidthM: metres("carriageway_width_m").notNull(),
    medianWidthM: metres("median_width_m").notNull(),
    shoulderWidthM: metres("shoulder_width_m").notNull(),
    layers: jsonb("layers").$type<CrossSectionInput["layers"]>().notNull().default([]),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("cross_sections_alignment").on(t.alignmentId),
    index("cross_sections_project").on(t.tenantId, t.projectId),
    check("cross_sections_widths", sql`${t.carriagewayWidthM} > 0 and ${t.medianWidthM} >= 0 and ${t.shoulderWidthM} >= 0`),
  ],
);

// ---------- Contracts and BOQ ----------

export const contracts = pgTable("contracts", {
  id: id(),
  tenantId: tenantId(),
  projectId: projectId(),
  partyId: uuid("party_id").references(() => parties.id),
  /** upstream = with customer (revenue); downstream = with vendor (cost). */
  direction: text("direction").notNull(),
  /** item_rate or lump_sum. */
  contractType: text("contract_type").notNull().default("item_rate"),
  code: text("code").notNull(),
  name: text("name").notNull(),
  /** Credit days, retention and release, advance and recovery (domain model 10.1). Copied to each bill (ADR 0013). */
  paymentTerms: jsonb("payment_terms").$type<PaymentTerms>().notNull().default(DEFAULT_PAYMENT_TERMS),
  createdAt: createdAt(),
});

/** BOQ items form a tree. Only leaf items carry quantity and rate; parents roll up (domain model 10.2). */
export const boqItems = pgTable(
  "boq_items",
  {
    id: id(),
    tenantId: tenantId(),
    projectId: projectId(),
    contractId: uuid("contract_id")
      .notNull()
      .references(() => contracts.id, { onDelete: "cascade" }),
    parentId: uuid("parent_id"),
    path: ltree("path").notNull(),
    depth: integer("depth").notNull().default(0),
    sort: integer("sort").notNull().default(0),
    code: text("code").notNull(),
    name: text("name").notNull(),
    description: text("description"),
    category: text("category"),
    unit: text("unit"),
    /** Current quantity and rate: original plus approved variation lines (ADR 0012). Draft items: as entered. */
    quantity: qty("quantity"),
    rate: money("rate"),
    /** What the item was confirmed at; never changed afterwards. Null on draft and non-tendered items (ADR 0012). */
    originalQuantity: qty("original_quantity"),
    originalRate: money("original_rate"),
    budgetQuantity: qty("budget_quantity"),
    budgetRate: money("budget_rate"),
    isLeaf: boolean("is_leaf").notNull().default(true),
    /**
     * draft, requested (BOQ submitted for confirmation), confirmed, proposed (new item on a submitted variation),
     * cancelled. Confirmed items change only through variations (ADR 0012).
     */
    status: text("status").notNull().default("draft"),
    nonTendered: boolean("non_tendered").notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [
    index("boq_items_project").on(t.projectId),
    index("boq_items_path").using("gist", t.path),
    uniqueIndex("boq_items_contract_code").on(t.contractId, t.code),
  ],
);

/** A leaf BOQ item placed at a location, optionally over a chainage range and layer (domain model 10.4). */
export const allocations = pgTable(
  "allocations",
  {
    id: id(),
    tenantId: tenantId(),
    projectId: projectId(),
    boqItemId: uuid("boq_item_id")
      .notNull()
      .references(() => boqItems.id, { onDelete: "cascade" }),
    locationNodeId: uuid("location_node_id")
      .notNull()
      .references(() => locationNodes.id, { onDelete: "cascade" }),
    quantity: qty("quantity").notNull(),
    fromChainage: qty("from_chainage"),
    toChainage: qty("to_chainage"),
    side: text("side"),
    layer: text("layer"),
    createdAt: createdAt(),
  },
  // allocations_project: the BOQ tree sums a project's allocations in one scan (backlog F2).
  (t) => [index("allocations_item").on(t.boqItemId), index("allocations_node").on(t.locationNodeId), index("allocations_project").on(t.projectId)],
);

// ---------- Variations (domain model 10.7, ADR 0012) ----------

/** A change to a confirmed upstream contract, approved through the approval engine (record type `variation`). */
export const variations = pgTable(
  "variations",
  {
    id: id(),
    tenantId: tenantId(),
    projectId: projectId(),
    contractId: uuid("contract_id")
      .notNull()
      .references(() => contracts.id, { onDelete: "cascade" }),
    /** Per contract, from 1. Shown as V-001. */
    number: integer("number").notNull(),
    title: text("title").notNull(),
    /** Reason key (VARIATION_REASONS in @pmis/shared). */
    reason: text("reason").notNull(),
    customerReference: text("customer_reference"),
    description: text("description"),
    /** draft, submitted, approved, partly_approved, rejected */
    status: text("status").notNull().default("draft"),
    /** manual, import, migration */
    source: text("source").notNull().default("manual"),
    createdBy: uuid("created_by").references(() => identities.id),
    createdAt: createdAt(),
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
  },
  (t) => [uniqueIndex("variations_contract_number").on(t.contractId, t.number), index("variations_project").on(t.projectId, t.status)],
);

/**
 * One change on a variation. Proposed values are kept when the approved values differ. before_* hold the item's
 * current values when the line was last valued (at submission, then at the decision), so line values add up exactly.
 */
export const variationLines = pgTable(
  "variation_lines",
  {
    id: id(),
    tenantId: tenantId(),
    variationId: uuid("variation_id")
      .notNull()
      .references(() => variations.id, { onDelete: "cascade" }),
    sort: integer("sort").notNull().default(0),
    /** quantity, rate, new_item, cancel */
    kind: text("kind").notNull(),
    /** The item changed; for a new item, the item created when the variation is submitted. */
    boqItemId: uuid("boq_item_id").references(() => boqItems.id, { onDelete: "set null" }),
    /** New item: where it goes in the BOQ tree, and what it is. */
    parentItemId: uuid("parent_item_id").references(() => boqItems.id, { onDelete: "set null" }),
    code: text("code"),
    name: text("name"),
    unit: text("unit"),
    /** Quantity change (+ or -) for `quantity`; the item's quantity for `new_item`. */
    proposedQuantity: qty("proposed_quantity"),
    /** New rate for `rate` and `new_item`. */
    proposedRate: money("proposed_rate"),
    /** Rate changes: the day the new rate applies from. */
    effectiveDate: date("effective_date"),
    approvedQuantity: qty("approved_quantity"),
    approvedRate: money("approved_rate"),
    beforeQuantity: qty("before_quantity"),
    beforeRate: money("before_rate"),
    /** proposed, approved, rejected */
    status: text("status").notNull().default("proposed"),
    note: text("note"),
  },
  (t) => [index("variation_lines_variation").on(t.variationId), index("variation_lines_item").on(t.boqItemId)],
);

/** One BOQ import: update (merge), replace, or a confirmed BOQ's changes turned into a draft variation. */
export const boqRevisions = pgTable(
  "boq_revisions",
  {
    id: id(),
    tenantId: tenantId(),
    projectId: projectId(),
    contractId: uuid("contract_id")
      .notNull()
      .references(() => contracts.id, { onDelete: "cascade" }),
    number: integer("number").notNull(),
    /** merge or variation (replace: imports before the import engine) */
    mode: text("mode").notNull(),
    fileName: text("file_name"),
    sheet: text("sheet"),
    /** Counts: created, updated, removed, variationLines, unchanged. */
    summary: jsonb("summary").$type<Record<string, number>>().notNull().default({}),
    variationId: uuid("variation_id").references(() => variations.id, { onDelete: "set null" }),
    /** The import batch that made this revision (ADR 0021), so reverting the batch finds its draft variation. */
    importBatchId: uuid("import_batch_id").references((): AnyPgColumn => importBatches.id, { onDelete: "set null" }),
    createdBy: uuid("created_by").references(() => identities.id),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("boq_revisions_contract_number").on(t.contractId, t.number)],
);

// ---------- Schedule ----------

/**
 * Activity code assignments (code type name to value name, for example Tower: A) and UDF values (UDF name to value;
 * dates as ISO text) of an activity, as its schedule file holds them. A summary made from a Primavera P6 WBS node,
 * whose WBS is the node's stable key ("WBS:5001"), has the node's WBS code ("TWR-01.SUB") as `wbsCode`: the code
 * people see for it (activityCode).
 */
export type ActivitySourceFields = {
  codes: Record<string, string>;
  udfs: Record<string, string | number | boolean | null>;
  wbsCode?: string;
};

export const activities = pgTable(
  "activities",
  {
    id: id(),
    tenantId: tenantId(),
    projectId: projectId(),
    parentId: uuid("parent_id"),
    wbs: text("wbs").notNull(),
    name: text("name").notNull(),
    sort: integer("sort").notNull().default(0),
    isSummary: boolean("is_summary").notNull().default(false),
    plannedStart: date("planned_start"),
    plannedFinish: date("planned_finish"),
    actualStart: date("actual_start"),
    actualFinish: date("actual_finish"),
    ownerName: text("owner_name"),
    /** Id in the source system (MS Project UID, Primavera task id). Owned by the import adapter. */
    externalId: text("external_id"),
    /**
     * The schedule file's own Activity ID (Primavera P6 task_code, for example A1010), unique in the project; re-imports
     * of P6 files match activities by it, never by WBS code. Null for activities not from such a file.
     */
    sourceActivityId: text("source_activity_id"),
    /** The file's activity code assignments and UDF values, owned by the file and replaced on re-import. */
    sourceFields: jsonb("source_fields").$type<ActivitySourceFields>(),
    /**
     * The location and BOQ items an import linked the activity by (a code or name path; item codes), as the file wrote
     * them, so a re-import that names the same ones in the same words changes nothing and a revert writes them back.
     */
    linkLocation: text("link_location"),
    linkItems: text("link_items"),
    /** Cost loading curve of this activity's value (C6). Null follows the item category's curve, then linear. */
    costCurve: text("cost_curve").$type<CostCurve>(),
    createdAt: createdAt(),
  },
  (t) => [
    index("activities_project").on(t.projectId),
    uniqueIndex("activities_project_wbs").on(t.projectId, t.wbs),
    uniqueIndex("activities_project_source_activity_id").on(t.projectId, t.sourceActivityId).where(sql`${t.sourceActivityId} is not null`),
    check("activities_cost_curve", sql`${t.costCurve} in ${curveList}`),
  ],
);

export const activityAllocations = pgTable(
  "activity_allocations",
  {
    activityId: uuid("activity_id")
      .notNull()
      .references(() => activities.id, { onDelete: "cascade" }),
    allocationId: uuid("allocation_id")
      .notNull()
      .references(() => allocations.id, { onDelete: "cascade" }),
    tenantId: tenantId(),
    /**
     * Relative weight of this link among the allocation's links (C6): an allocation linked to several activities is
     * split by weight / sum of its weights. All 1 is an even split.
     */
    weight: numeric("weight", { precision: 12, scale: 4 }).notNull().default("1"),
  },
  (t) => [primaryKey({ columns: [t.activityId, t.allocationId] }), check("activity_allocations_weight", sql`${t.weight} > 0`)],
);

export const activityDependencies = pgTable(
  "activity_dependencies",
  {
    predecessorId: uuid("predecessor_id")
      .notNull()
      .references(() => activities.id, { onDelete: "cascade" }),
    successorId: uuid("successor_id")
      .notNull()
      .references(() => activities.id, { onDelete: "cascade" }),
    /** fs, ss, ff, sf */
    kind: text("kind").notNull().default("fs"),
    lagDays: integer("lag_days").notNull().default(0),
    tenantId: tenantId(),
  },
  (t) => [primaryKey({ columns: [t.predecessorId, t.successorId] })],
);

export const baselines = pgTable("baselines", {
  id: id(),
  tenantId: tenantId(),
  projectId: projectId(),
  name: text("name").notNull(),
  active: boolean("active").notNull().default(true),
  frozenAt: timestamp("frozen_at", { withTimezone: true }).notNull().defaultNow(),
  frozenBy: uuid("frozen_by").references(() => identities.id),
});

/** Frozen planned dates and cost-loaded value per activity. */
export const baselineActivities = pgTable(
  "baseline_activities",
  {
    baselineId: uuid("baseline_id")
      .notNull()
      .references(() => baselines.id, { onDelete: "cascade" }),
    activityId: uuid("activity_id")
      .notNull()
      .references(() => activities.id, { onDelete: "cascade" }),
    tenantId: tenantId(),
    plannedStart: date("planned_start"),
    plannedFinish: date("planned_finish"),
    plannedValue: money("planned_value").notNull().default("0"),
  },
  (t) => [primaryKey({ columns: [t.baselineId, t.activityId] })],
);

/**
 * Frozen cost loading per allocation: which share of an allocation each baseline activity plans, and along which curve.
 * An allocation linked to several activities is split by link weight between them, so its value is never counted twice.
 * Planned progress per location comes from these rows and the baseline activity dates, so later link changes
 * never move a frozen plan.
 */
export const baselineAllocations = pgTable(
  "baseline_allocations",
  {
    baselineId: uuid("baseline_id")
      .notNull()
      .references(() => baselines.id, { onDelete: "cascade" }),
    activityId: uuid("activity_id")
      .notNull()
      .references(() => activities.id, { onDelete: "cascade" }),
    allocationId: uuid("allocation_id")
      .notNull()
      .references(() => allocations.id, { onDelete: "cascade" }),
    tenantId: tenantId(),
    plannedQuantity: qty("planned_quantity").notNull(),
    plannedValue: money("planned_value").notNull(),
    /** Planned cost: planned quantity x budget rate at freeze time. Feeds the baseline outflow (domain model 13.1). */
    plannedCost: money("planned_cost").notNull().default("0"),
    /** Cost loading curve frozen with the baseline: the activity's curve, else its item category's, else linear. */
    costCurve: text("cost_curve").$type<CostCurve>().notNull().default("linear"),
  },
  (t) => [
    primaryKey({ columns: [t.baselineId, t.activityId, t.allocationId] }),
    index("baseline_allocations_allocation").on(t.allocationId),
    check("baseline_allocations_cost_curve", sql`${t.costCurve} in ${curveList}`),
  ],
);

// ---------- Progress and AI ----------

/** Append-only. Current progress is the sum of entries (domain model 12.2). */
export const progressEntries = pgTable(
  "progress_entries",
  {
    id: id(),
    tenantId: tenantId(),
    projectId: projectId(),
    allocationId: uuid("allocation_id")
      .notNull()
      .references(() => allocations.id, { onDelete: "cascade" }),
    quantity: qty("quantity").notNull(),
    stage: text("stage"),
    fromChainage: qty("from_chainage"),
    toChainage: qty("to_chainage"),
    side: text("side"),
    /** A range correction: the chainage range is taken out of the covered work instead of added (domain model 8.2). */
    removesRange: boolean("removes_range").notNull().default(false),
    /** Order the entry was recorded in, across transactions: coverage applies range entries in this order (ADR 0018). */
    seq: bigint("seq", { mode: "number" }).notNull().generatedAlwaysAsIdentity(),
    workDate: date("work_date").notNull(),
    source: text("source").notNull(),
    observationId: uuid("observation_id"),
    /** Required for corrections (negative quantity or a range removal). */
    note: text("note"),
    createdBy: uuid("created_by").references(() => identities.id),
    createdAt: createdAt(),
  },
  (t) => [index("progress_entries_allocation").on(t.allocationId), index("progress_entries_project_date").on(t.projectId, t.workDate)],
);

export const observations = pgTable(
  "observations",
  {
    id: id(),
    tenantId: tenantId(),
    projectId: projectId(),
    idempotencyKey: text("idempotency_key").notNull(),
    locationNodeId: uuid("location_node_id")
      .notNull()
      .references(() => locationNodes.id, { onDelete: "cascade" }),
    /** The work observed: an allocation, an activity, or both (ADR 0006 revision 1). At least one is set. */
    allocationId: uuid("allocation_id").references(() => allocations.id, { onDelete: "cascade" }),
    activityId: uuid("activity_id").references(() => activities.id, { onDelete: "cascade" }),
    stage: text("stage"),
    estimatedPercent: numeric("estimated_percent", { precision: 6, scale: 2 }).notNull(),
    fromChainage: qty("from_chainage"),
    toChainage: qty("to_chainage"),
    /** Estimated percent is of the chainage range (100 done, 0 not done), not of the work (ADR 0006 revision 2). */
    percentOfRange: boolean("percent_of_range").notNull().default(false),
    layer: text("layer"),
    confidence: numeric("confidence", { precision: 4, scale: 3 }).notNull(),
    modelName: text("model_name").notNull(),
    modelVersion: text("model_version").notNull(),
    captureDeviceId: text("capture_device_id"),
    /** Where the frame was taken: a WGS84 point, and the GPS accuracy in metres when Photon knows it. */
    position: point("position"),
    positionAccuracyM: doublePrecision("position_accuracy_m"),
    capturedAt: timestamp("captured_at", { withTimezone: true }).notNull(),
    processedAt: timestamp("processed_at", { withTimezone: true }),
    evidence: jsonb("evidence").$type<{ kind: string; url: string }[]>().notNull().default([]),
    note: text("note"),
    status: text("status").notNull(),
    rejectReason: text("reject_reason"),
    reviewedBy: uuid("reviewed_by").references(() => identities.id),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("observations_tenant_idem").on(t.tenantId, t.idempotencyKey),
    index("observations_project").on(t.projectId),
    index("observations_allocation").on(t.allocationId, t.capturedAt),
    index("observations_activity").on(t.activityId, t.capturedAt),
    check("observations_work", sql`${t.allocationId} is not null or ${t.activityId} is not null`),
    check("observations_percent_of_range", sql`not ${t.percentOfRange} or (${t.allocationId} is not null and ${t.fromChainage} is not null and ${t.toChainage} is not null and ${t.estimatedPercent} in (0, 100))`),
  ],
);

/**
 * A stored file (ADR 0008). Bytes live in object storage under `storage_key`; images also get a thumbnail and a
 * preview. A file is `pending` from the moment an upload link is issued until the server has checked the bytes.
 * One file can be evidence for several records through media_links (one photo for every entry of an update).
 */
export const media = pgTable(
  "media",
  {
    id: id(),
    tenantId: tenantId(),
    projectId: projectId(),
    status: text("status").notNull().default("pending"),
    storageKey: text("storage_key").notNull(),
    thumbKey: text("thumb_key"),
    previewKey: text("preview_key"),
    fileName: text("file_name").notNull(),
    mimeType: text("mime_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    width: integer("width"),
    height: integer("height"),
    takenAt: timestamp("taken_at", { withTimezone: true }),
    lat: numeric("lat", { precision: 9, scale: 6 }),
    lon: numeric("lon", { precision: 9, scale: 6 }),
    createdBy: uuid("created_by").references(() => identities.id),
    createdAt: createdAt(),
  },
  (t) => [index("media_project").on(t.projectId, t.status), index("media_pending").on(t.status, t.createdAt)],
);

/** Which records a file is attached to. entity_type is a fixed key such as `progress_entry`. */
export const mediaLinks = pgTable(
  "media_links",
  {
    tenantId: tenantId(),
    mediaId: uuid("media_id")
      .notNull()
      .references(() => media.id, { onDelete: "cascade" }),
    entityType: text("entity_type").notNull(),
    entityId: uuid("entity_id").notNull(),
  },
  (t) => [primaryKey({ columns: [t.mediaId, t.entityType, t.entityId] }), index("media_links_entity").on(t.tenantId, t.entityType, t.entityId)],
);

// ---------- Measurement and billing (domain model 13, ADR 0013) ----------

/** A measurement book entry: verified quantity of work at one allocation, with dimensions. Maker-checker through the approval engine. */
export const measurements = pgTable(
  "measurements",
  {
    id: id(),
    tenantId: tenantId(),
    projectId: projectId(),
    /** No cascade: measured work stays with its allocation. */
    allocationId: uuid("allocation_id")
      .notNull()
      .references(() => allocations.id),
    /** Per project, from 1. Shown as M-001. */
    number: integer("number").notNull(),
    measuredOn: date("measured_on").notNull(),
    /** Dimension rows as entered (measurementRowInput in @pmis/shared). */
    rows: jsonb("rows").$type<MeasurementRowInput[]>().notNull(),
    /** Sum of the rows, computed by the API. Negative for a correction. */
    quantity: qty("quantity").notNull(),
    fromChainage: qty("from_chainage"),
    toChainage: qty("to_chainage"),
    note: text("note"),
    /** draft, submitted, approved, rejected */
    status: text("status").notNull().default("draft"),
    createdBy: uuid("created_by").references(() => identities.id),
    createdAt: createdAt(),
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("measurements_project_number").on(t.projectId, t.number),
    index("measurements_allocation").on(t.allocationId, t.status, t.measuredOn),
  ],
);

/**
 * A cumulative running bill on the upstream contract (domain model 13). Terms are copied from the contract when the
 * bill is created. Totals are kept with the bill and frozen once certified.
 */
export const runningBills = pgTable(
  "running_bills",
  {
    id: id(),
    tenantId: tenantId(),
    projectId: projectId(),
    contractId: uuid("contract_id")
      .notNull()
      .references(() => contracts.id, { onDelete: "cascade" }),
    /** Per contract, from 1. */
    number: integer("number").notNull(),
    billDate: date("bill_date").notNull(),
    /** Approved measurements dated up to this day are billed. */
    measuredUpTo: date("measured_up_to").notNull(),
    /** draft, submitted, claimed, certified */
    status: text("status").notNull().default("draft"),
    terms: jsonb("terms").$type<PaymentTerms>().notNull(),
    /** Gross up-to-date amounts; certified is null until certification. previous is the previous bill's certified up-to-date amount. */
    claimedAmount: money("claimed_amount").notNull().default("0"),
    certifiedAmount: money("certified_amount"),
    previousAmount: money("previous_amount").notNull().default("0"),
    /** This bill's deductions and net payable: on the claim until certified, then on the certified amount. */
    retentionAmount: money("retention_amount").notNull().default("0"),
    advanceRecovery: money("advance_recovery").notNull().default("0"),
    netPayable: money("net_payable").notNull().default("0"),
    certifiedOn: date("certified_on"),
    certificationReference: text("certification_reference"),
    createdBy: uuid("created_by").references(() => identities.id),
    createdAt: createdAt(),
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
    claimedAt: timestamp("claimed_at", { withTimezone: true }),
    certifiedAt: timestamp("certified_at", { withTimezone: true }),
  },
  (t) => [uniqueIndex("running_bills_contract_number").on(t.contractId, t.number), index("running_bills_project").on(t.projectId, t.status)],
);

/** One allocation on a running bill: cumulative quantities and amounts (up-to-previous, claimed and certified up-to-date). */
export const runningBillLines = pgTable(
  "running_bill_lines",
  {
    id: id(),
    tenantId: tenantId(),
    billId: uuid("bill_id")
      .notNull()
      .references(() => runningBills.id, { onDelete: "cascade" }),
    allocationId: uuid("allocation_id")
      .notNull()
      .references(() => allocations.id),
    boqItemId: uuid("boq_item_id")
      .notNull()
      .references(() => boqItems.id),
    sort: integer("sort").notNull().default(0),
    /** Approved measured quantity up to the bill's measured-up-to date, when the bill was made. */
    measuredQuantity: qty("measured_quantity").notNull(),
    /** Certified up-to-date on the previous bill. */
    previousQuantity: qty("previous_quantity").notNull(),
    previousAmount: money("previous_amount").notNull(),
    claimedQuantity: qty("claimed_quantity").notNull(),
    claimedAmount: money("claimed_amount").notNull(),
    certifiedQuantity: qty("certified_quantity"),
    certifiedAmount: money("certified_amount"),
    /** Certification reason key (settings) when certified below the claim, and the comment. */
    reason: text("reason"),
    comment: text("comment"),
  },
  (t) => [uniqueIndex("running_bill_lines_bill_allocation").on(t.billId, t.allocationId), index("running_bill_lines_allocation").on(t.allocationId)],
);

// ---------- Money ----------

/**
 * Money movements (domain model 13.1). Inflow is money received from the customer (basis `received`), linked to the
 * bill it settles, or without a bill and with a note (a mobilisation advance). Billed and certified amounts come from
 * running bills, not from here. Outflow (committed, invoiced, paid) is a project amount until vendor bills exist.
 */
export const cashTransactions = pgTable(
  "cash_transactions",
  {
    id: id(),
    tenantId: tenantId(),
    projectId: projectId(),
    direction: text("direction").notNull(),
    basis: text("basis").notNull(),
    amount: money("amount").notNull(),
    txnDate: date("txn_date").notNull(),
    reference: text("reference"),
    note: text("note"),
    /** The running bill a receipt settles. */
    billId: uuid("bill_id").references(() => runningBills.id),
    /** The client invoice a receipt pays, the vendor payment or the expense an outflow records (ADR 0032). */
    clientInvoiceId: uuid("client_invoice_id").references((): AnyPgColumn => clientInvoices.id),
    vendorPaymentId: uuid("vendor_payment_id").references((): AnyPgColumn => vendorPayments.id),
    expenseId: uuid("expense_id").references((): AnyPgColumn => expenses.id),
    /** The entry this one takes back: a wrong payment is reversed by a negative entry, never deleted. */
    reversalOf: uuid("reversal_of").references((): AnyPgColumn => cashTransactions.id),
    /** A set-off of a negative bill against a later one: two entries that cancel out, each naming the other bill. No money moves. */
    setOffBillId: uuid("set_off_bill_id").references(() => runningBills.id),
    /** Retention of this bill received back. Kept apart from bill_id: it settles no bill's net payable. */
    retentionBillId: uuid("retention_bill_id").references(() => runningBills.id),
    createdBy: uuid("created_by").references(() => identities.id),
    createdAt: createdAt(),
  },
  (t) => [index("cash_transactions_project_date").on(t.projectId, t.txnDate), index("cash_transactions_bill").on(t.billId), uniqueIndex("cash_transactions_reversal_of").on(t.reversalOf)],
);


// ---------- Buy side: orders, invoices, payments, expenses (domain model 14 and 13, ADR 0032) ----------

/** What site needs. Lines name a BOQ item or a cost code. Staff record vendors' documents; vendors never bid (ADR 0032). */
export const purchaseRequests = pgTable(
  "purchase_requests",
  {
    id: id(),
    tenantId: tenantId(),
    projectId: projectId(),
    /** Per project, from 1. */
    number: integer("number").notNull(),
    name: text("name").notNull(),
    type: text("type").notNull().default("generic"),
    /** draft, submitted, approved, rejected, cancelled. */
    status: text("status").notNull().default("draft"),
    dueDate: date("due_date"),
    note: text("note"),
    createdBy: uuid("created_by").references(() => identities.id),
    createdAt: createdAt(),
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
  },
  (t) => [uniqueIndex("purchase_requests_project_number").on(t.projectId, t.number)],
);

export const purchaseRequestLines = pgTable(
  "purchase_request_lines",
  {
    id: id(),
    tenantId: tenantId(),
    requestId: uuid("request_id")
      .notNull()
      .references(() => purchaseRequests.id, { onDelete: "cascade" }),
    sort: integer("sort").notNull().default(0),
    boqItemId: uuid("boq_item_id").references(() => boqItems.id),
    costCode: text("cost_code"),
    description: text("description").notNull(),
    unit: text("unit"),
    quantity: qty("quantity").notNull(),
  },
  (t) => [index("purchase_request_lines_request").on(t.requestId), check("purchase_request_lines_target", sql`boq_item_id is not null or cost_code is not null`)],
);

/** An offer a vendor sent, recorded by staff. One per record; there is no comparison or award (ADR 0032). */
export const vendorProposals = pgTable(
  "vendor_proposals",
  {
    id: id(),
    tenantId: tenantId(),
    projectId: projectId(),
    number: integer("number").notNull(),
    partyId: uuid("party_id")
      .notNull()
      .references(() => parties.id),
    requestId: uuid("request_id").references(() => purchaseRequests.id),
    title: text("title").notNull(),
    amount: money("amount").notNull(),
    gstPercent: numeric("gst_percent", { precision: 5, scale: 2 }).notNull().default("0"),
    receivedOn: date("received_on").notNull(),
    validUntil: date("valid_until"),
    reference: text("reference"),
    note: text("note"),
    /** draft, submitted, approved, rejected. */
    status: text("status").notNull().default("draft"),
    createdBy: uuid("created_by").references(() => identities.id),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("vendor_proposals_project_number").on(t.projectId, t.number)],
);

/** An order to a vendor, on that vendor's downstream contract of the project. */
export const vendorOrders = pgTable(
  "vendor_orders",
  {
    id: id(),
    tenantId: tenantId(),
    projectId: projectId(),
    contractId: uuid("contract_id")
      .notNull()
      .references(() => contracts.id, { onDelete: "cascade" }),
    number: integer("number").notNull(),
    partyId: uuid("party_id")
      .notNull()
      .references(() => parties.id),
    type: text("type").notNull().default("regular"),
    /** draft, submitted, approved, sent, closed, cancelled. */
    status: text("status").notNull().default("draft"),
    issueDate: date("issue_date").notNull(),
    dueDate: date("due_date"),
    requestId: uuid("request_id").references(() => purchaseRequests.id),
    proposalId: uuid("proposal_id").references(() => vendorProposals.id),
    billingEntity: text("billing_entity"),
    billingGstNumber: text("billing_gst_number"),
    shippingAddress: text("shipping_address"),
    contactName: text("contact_name"),
    /** Days from invoice to payment; the cash forecast uses it for outflow. */
    creditDays: integer("credit_days").notNull().default(30),
    note: text("note"),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    createdBy: uuid("created_by").references(() => identities.id),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("vendor_orders_project_number").on(t.projectId, t.number), index("vendor_orders_party").on(t.partyId)],
);

export const vendorOrderLines = pgTable(
  "vendor_order_lines",
  {
    id: id(),
    tenantId: tenantId(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => vendorOrders.id, { onDelete: "cascade" }),
    sort: integer("sort").notNull().default(0),
    requestLineId: uuid("request_line_id").references(() => purchaseRequestLines.id),
    boqItemId: uuid("boq_item_id").references(() => boqItems.id),
    costCode: text("cost_code"),
    description: text("description").notNull(),
    unit: text("unit"),
    quantity: qty("quantity").notNull(),
    rate: money("rate").notNull(),
    gstPercent: numeric("gst_percent", { precision: 5, scale: 2 }).notNull().default("0"),
  },
  (t) => [index("vendor_order_lines_order").on(t.orderId), index("vendor_order_lines_item").on(t.boqItemId), check("vendor_order_lines_target", sql`boq_item_id is not null or cost_code is not null`)],
);

/** Goods received and work executed at an order line. Entries are added, never overwritten. */
export const vendorOrderProgress = pgTable(
  "vendor_order_progress",
  {
    id: id(),
    tenantId: tenantId(),
    projectId: projectId(),
    lineId: uuid("line_id")
      .notNull()
      .references(() => vendorOrderLines.id, { onDelete: "cascade" }),
    /** received or executed. */
    kind: text("kind").notNull(),
    quantity: qty("quantity").notNull(),
    recordedOn: date("recorded_on").notNull(),
    note: text("note"),
    createdBy: uuid("created_by").references(() => identities.id),
    createdAt: createdAt(),
  },
  (t) => [index("vendor_order_progress_line").on(t.lineId)],
);

/** A vendor's invoice or credit note against an order, from quantities of its lines. */
export const vendorInvoices = pgTable(
  "vendor_invoices",
  {
    id: id(),
    tenantId: tenantId(),
    projectId: projectId(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => vendorOrders.id, { onDelete: "cascade" }),
    number: integer("number").notNull(),
    /** invoice or credit_note. */
    kind: text("kind").notNull().default("invoice"),
    vendorInvoiceNumber: text("vendor_invoice_number").notNull(),
    invoiceDate: date("invoice_date").notNull(),
    dueDate: date("due_date"),
    /** draft, submitted, approved, rejected, cancelled. */
    status: text("status").notNull().default("draft"),
    amount: money("amount").notNull().default("0"),
    gst: money("gst").notNull().default("0"),
    note: text("note"),
    createdBy: uuid("created_by").references(() => identities.id),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("vendor_invoices_project_number").on(t.projectId, t.number), index("vendor_invoices_order").on(t.orderId)],
);

export const vendorInvoiceLines = pgTable(
  "vendor_invoice_lines",
  {
    id: id(),
    tenantId: tenantId(),
    invoiceId: uuid("invoice_id")
      .notNull()
      .references(() => vendorInvoices.id, { onDelete: "cascade" }),
    orderLineId: uuid("order_line_id")
      .notNull()
      .references(() => vendorOrderLines.id),
    quantity: qty("quantity").notNull(),
    rate: money("rate").notNull(),
    gstPercent: numeric("gst_percent", { precision: 5, scale: 2 }).notNull().default("0"),
  },
  (t) => [index("vendor_invoice_lines_invoice").on(t.invoiceId), index("vendor_invoice_lines_order_line").on(t.orderLineId)],
);

/** A request to pay an approved invoice, and the entry that records the money going out. */
export const vendorPayments = pgTable(
  "vendor_payments",
  {
    id: id(),
    tenantId: tenantId(),
    projectId: projectId(),
    invoiceId: uuid("invoice_id")
      .notNull()
      .references(() => vendorInvoices.id, { onDelete: "cascade" }),
    number: integer("number").notNull(),
    amount: money("amount").notNull(),
    /** draft, submitted, approved, paid, rejected, cancelled. */
    status: text("status").notNull().default("draft"),
    note: text("note"),
    paidOn: date("paid_on"),
    reference: text("reference"),
    createdBy: uuid("created_by").references(() => identities.id),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("vendor_payments_project_number").on(t.projectId, t.number), index("vendor_payments_invoice").on(t.invoiceId)],
);

/** Cost with no order behind it, paid by the company. */
export const expenses = pgTable(
  "expenses",
  {
    id: id(),
    tenantId: tenantId(),
    projectId: projectId(),
    number: integer("number").notNull(),
    category: text("category").notNull(),
    /** The name typed for the "Other" category. */
    categoryName: text("category_name"),
    partyId: uuid("party_id").references(() => parties.id),
    description: text("description").notNull(),
    amount: money("amount").notNull(),
    expenseDate: date("expense_date").notNull(),
    incurredBy: text("incurred_by"),
    /** draft, submitted, approved, paid, rejected, cancelled. */
    status: text("status").notNull().default("draft"),
    paidOn: date("paid_on"),
    reference: text("reference"),
    createdBy: uuid("created_by").references(() => identities.id),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("expenses_project_number").on(t.projectId, t.number)],
);

// ---------- Sell side: proposals, orders and invoices around the running bills (ADR 0032) ----------

/** A priced proposal to the customer from BOQ items. Approved inside the company, sent, then the customer's decision is recorded. */
export const clientProposals = pgTable(
  "client_proposals",
  {
    id: id(),
    tenantId: tenantId(),
    projectId: projectId(),
    number: integer("number").notNull(),
    title: text("title").notNull(),
    /** draft, submitted, approved, sent, accepted, declined. */
    status: text("status").notNull().default("draft"),
    validUntil: date("valid_until"),
    note: text("note"),
    sentOn: date("sent_on"),
    decidedOn: date("decided_on"),
    decisionNote: text("decision_note"),
    createdBy: uuid("created_by").references(() => identities.id),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("client_proposals_project_number").on(t.projectId, t.number)],
);

export const clientProposalLines = pgTable(
  "client_proposal_lines",
  {
    id: id(),
    tenantId: tenantId(),
    proposalId: uuid("proposal_id")
      .notNull()
      .references(() => clientProposals.id, { onDelete: "cascade" }),
    sort: integer("sort").notNull().default(0),
    boqItemId: uuid("boq_item_id")
      .notNull()
      .references(() => boqItems.id),
    quantity: qty("quantity").notNull(),
    rate: money("rate").notNull(),
    gstPercent: numeric("gst_percent", { precision: 5, scale: 2 }).notNull().default("0"),
  },
  (t) => [index("client_proposal_lines_proposal").on(t.proposalId)],
);

/** The customer's order, on the project's customer contract. */
export const clientOrders = pgTable(
  "client_orders",
  {
    id: id(),
    tenantId: tenantId(),
    projectId: projectId(),
    contractId: uuid("contract_id")
      .notNull()
      .references(() => contracts.id, { onDelete: "cascade" }),
    number: integer("number").notNull(),
    proposalId: uuid("proposal_id").references(() => clientProposals.id),
    reference: text("reference").notNull(),
    orderDate: date("order_date").notNull(),
    amount: money("amount").notNull(),
    note: text("note"),
    /** active, closed, cancelled. */
    status: text("status").notNull().default("active"),
    createdBy: uuid("created_by").references(() => identities.id),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("client_orders_project_number").on(t.projectId, t.number)],
);

/** An invoice for one certified running bill: what that bill certified, plus tax. At most one live invoice per bill. */
export const clientInvoices = pgTable(
  "client_invoices",
  {
    id: id(),
    tenantId: tenantId(),
    projectId: projectId(),
    number: integer("number").notNull(),
    billId: uuid("bill_id")
      .notNull()
      .references(() => runningBills.id),
    clientOrderId: uuid("client_order_id").references(() => clientOrders.id),
    invoiceDate: date("invoice_date").notNull(),
    dueDate: date("due_date"),
    taxable: money("taxable").notNull(),
    gstPercent: numeric("gst_percent", { precision: 5, scale: 2 }).notNull().default("0"),
    gst: money("gst").notNull(),
    /** draft, issued, cancelled. */
    status: text("status").notNull().default("draft"),
    note: text("note"),
    createdBy: uuid("created_by").references(() => identities.id),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("client_invoices_project_number").on(t.projectId, t.number),
    uniqueIndex("client_invoices_live_bill").on(t.billId).where(sql`status <> 'cancelled'`),
  ],
);

// ---------- Period review ----------

export const periods = pgTable(
  "periods",
  {
    id: id(),
    tenantId: tenantId(),
    projectId: projectId(),
    kind: text("kind").notNull(),
    startDate: date("start_date").notNull(),
    endDate: date("end_date").notNull(),
    /** open or closed */
    status: text("status").notNull().default("open"),
    /** The baseline active when the period opened. Its plan is the period's plan, even if a new baseline is frozen later. */
    baselineId: uuid("baseline_id").references(() => baselines.id),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    closedBy: uuid("closed_by").references(() => identities.id),
    /** The behind-target threshold in force at close, so a closed review never changes when the setting does. */
    behindThresholdPct: numeric("behind_threshold_pct", { precision: 5, scale: 2 }),
  },
  (t) => [uniqueIndex("periods_project_start").on(t.projectId, t.startDate)],
);

export const periodTargets = pgTable(
  "period_targets",
  {
    periodId: uuid("period_id")
      .notNull()
      .references(() => periods.id, { onDelete: "cascade" }),
    allocationId: uuid("allocation_id")
      .notNull()
      .references(() => allocations.id, { onDelete: "cascade" }),
    tenantId: tenantId(),
    targetQuantity: qty("target_quantity").notNull(),
    /**
     * Variance reason key, recovery action and its task, recorded while the period is still open for an item already
     * behind. Copied into the snapshot at close, where the review continues.
     */
    reason: text("reason"),
    recoveryAction: text("recovery_action"),
    taskId: uuid("task_id"),
  },
  (t) => [primaryKey({ columns: [t.periodId, t.allocationId] })],
);

/** Frozen at period close. Never edited afterwards except reason and action fields. */
export const periodSnapshots = pgTable(
  "period_snapshots",
  {
    periodId: uuid("period_id")
      .notNull()
      .references(() => periods.id, { onDelete: "cascade" }),
    /** No cascade: an allocation with period history cannot be deleted, so snapshots stay append-only. */
    allocationId: uuid("allocation_id")
      .notNull()
      .references(() => allocations.id),
    tenantId: tenantId(),
    /** Allocated quantity and rate at close, so value-weighted totals regenerate exactly. */
    allocatedQuantity: qty("allocated_quantity").notNull().default("0"),
    rate: money("rate"),
    /** Planned in the period, from the active baseline. */
    planQuantity: qty("plan_quantity").notNull(),
    /** Planned by period end, cumulative. */
    planCumulativeQuantity: qty("plan_cumulative_quantity").notNull().default("0"),
    targetQuantity: qty("target_quantity"),
    /** Sum of progress entries dated in the period. */
    achievedQuantity: qty("achieved_quantity").notNull(),
    /** Sum of progress entries dated up to period end. */
    cumulativeQuantity: qty("cumulative_quantity").notNull(),
    aiPercent: numeric("ai_percent", { precision: 6, scale: 2 }),
    /** Approved measurement book quantity dated up to period end. Null on periods closed before measured was frozen. */
    measuredQuantity: qty("measured_quantity"),
    /** Budget rate at close, for the internal period report's cost and margin. */
    budgetRate: money("budget_rate"),
    /** Variance reason key (VARIANCE_REASONS) and recovery action, recorded at review. */
    reason: text("reason"),
    recoveryAction: text("recovery_action"),
    taskId: uuid("task_id"),
  },
  (t) => [primaryKey({ columns: [t.periodId, t.allocationId] })],
);

/** Frozen per activity at period close, as at the period's last day. Never edited (ADR 0007, ADR 0017). */
export const periodActivitySnapshots = pgTable(
  "period_activity_snapshots",
  {
    periodId: uuid("period_id")
      .notNull()
      .references(() => periods.id, { onDelete: "cascade" }),
    /** No cascade, like allocation snapshots: an activity with period history cannot be deleted. */
    activityId: uuid("activity_id")
      .notNull()
      .references(() => activities.id),
    tenantId: tenantId(),
    /** WBS code, name and place at close, so the report regenerates exactly after a schedule re-import. */
    wbs: text("wbs").notNull(),
    name: text("name").notNull(),
    isSummary: boolean("is_summary").notNull(),
    sort: integer("sort").notNull(),
    /** not_started, in_progress or done, as at period end. */
    status: text("status").notNull(),
    /** From the baseline the period opened with; the activity's planned dates without one. */
    plannedStart: date("planned_start"),
    plannedFinish: date("planned_finish"),
    actualStart: date("actual_start"),
    actualFinish: date("actual_finish"),
    projectedStart: date("projected_start"),
    projectedFinish: date("projected_finish"),
    delayDays: integer("delay_days"),
    critical: boolean("critical").notNull(),
    /** Shares of the activity's linked work in percent, weighted by value: planned by, done in, done by and measured by period end. */
    plannedPercent: numeric("planned_percent", { precision: 6, scale: 2 }),
    achievedPercent: numeric("achieved_percent", { precision: 6, scale: 2 }),
    donePercent: numeric("done_percent", { precision: 6, scale: 2 }),
    measuredPercent: numeric("measured_percent", { precision: 6, scale: 2 }),
  },
  (t) => [primaryKey({ columns: [t.periodId, t.activityId] })],
);

// ---------- Imports (domain model 20) ----------

/** Lifecycle of a project import (ADR 0026), in order; failed can follow any step. */
export const PROJECT_IMPORT_STATUSES = ["uploaded", "previewed", "committing", "committed", "reverted", "failed"] as const;
export type ProjectImportStatus = (typeof PROJECT_IMPORT_STATUSES)[number];

/**
 * A whole project skeleton built from one schedule file (ADR 0026): the uploaded file and its converted schedule
 * document in object storage, the project the person asked for, the outline roles of the preview, the file's calendar,
 * and what the commit created. The commit runs child import batches (import_batches.parent_import_id), so revert,
 * dry run and the import log are the import engine's own. project_id is null until the commit creates the project.
 * The jsonb shapes are owned and validated by the project-imports module.
 */
export const projectImports = pgTable(
  "project_imports",
  {
    id: id(),
    tenantId: tenantId(),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "cascade" }),
    /** Who imported; the membership gives the role the background jobs act with, as on import_batches. */
    membershipId: uuid("membership_id")
      .notNull()
      .references(() => memberships.id),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => identities.id),
    /** Object storage key, name and size of the uploaded schedule file (ADR 0008). */
    sourceFileKey: text("source_file_key").notNull(),
    sourceFileName: text("source_file_name").notNull(),
    sourceFileSize: integer("source_file_size").notNull(),
    /** File reader that read it (msproject, converted_schedule). */
    sourceReader: text("source_reader").notNull(),
    /** Object storage key of the converted schedule document JSON; null until converted. */
    convertedFileKey: text("converted_file_key"),
    /** The project picked inside a file that holds several (its key in the schedule document); null for one-project files. */
    scheduleProjectKey: text("schedule_project_key"),
    /** The project to create: code, name, vertical, customer and the like, as the person entered them. */
    projectInput: jsonb("project_input").$type<Record<string, unknown>>().notNull(),
    /** Outline role overrides per level or branch, as the person set them on the preview. */
    outlineRoles: jsonb("outline_roles").$type<Record<string, unknown>>().notNull().default({}),
    /** Working days and holidays taken from the file; null until converted. */
    calendar: jsonb("calendar").$type<Record<string, unknown>>(),
    /** What the preview plans and the commit created, skipped or inferred. */
    summary: jsonb("summary").$type<Record<string, unknown>>().notNull().default({}),
    status: text("status").$type<ProjectImportStatus>().notNull().default("uploaded"),
    /** Why a background step failed, for people. */
    error: text("error"),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    committedAt: timestamp("committed_at", { withTimezone: true }),
    revertedAt: timestamp("reverted_at", { withTimezone: true }),
    revertedBy: uuid("reverted_by").references(() => identities.id),
  },
  (t) => [
    index("project_imports_tenant").on(t.tenantId, t.createdAt),
    index("project_imports_project").on(t.tenantId, t.projectId),
    check("project_imports_status", sql`${t.status} in ${sql.raw(`(${PROJECT_IMPORT_STATUSES.map((s) => `'${s}'`).join(", ")})`)}`),
  ],
);
export type ProjectImport = typeof projectImports.$inferSelect;
export type NewProjectImport = typeof projectImports.$inferInsert;

/** A party's GST lookup state as an import found it, with the tax id it was about. */
export interface GstLookupBefore {
  taxId: string | null;
  state: string | null;
  gstin: string | null;
  batchId: string | null;
  attempts: number;
  filled: Record<string, string> | null;
}

/**
 * One file imported into one entity (domain model 20.2, ADR 0021): the uploaded file in object storage, the column
 * mapping, the dry-run and commit counts, and whether it was reverted. Tenant entities (parties) have no project.
 */
export const importBatches = pgTable(
  "import_batches",
  {
    id: id(),
    tenantId: tenantId(),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "cascade" }),
    /** Entity key of the definition (party, location_node, ...). */
    entity: text("entity").notNull(),
    /** Who imported; their membership gives the role a background job acts with. */
    identityId: uuid("identity_id")
      .notNull()
      .references(() => identities.id),
    membershipId: uuid("membership_id")
      .notNull()
      .references(() => memberships.id),
    fileName: text("file_name").notNull(),
    /** Object storage key of the uploaded file (ADR 0008). */
    fileKey: text("file_key").notNull(),
    fileSize: integer("file_size").notNull(),
    /** File reader that read it (excel). */
    reader: text("reader").notNull(),
    sheet: text("sheet"),
    /** 0-based row of the column headers. */
    headerRow: integer("header_row").notNull().default(0),
    /** Field key to 0-based column index, as confirmed by the person. */
    mapping: jsonb("mapping").$type<Record<string, number>>(),
    /** uploaded, validating, validated, committing, committed, reverted, failed */
    status: text("status").notNull().default("uploaded"),
    /** Why a background step failed, for people. */
    error: text("error"),
    /** Data rows of the sheet, and the dry-run or commit outcome. */
    totalRows: integer("total_rows").notNull().default(0),
    createCount: integer("create_count").notNull().default(0),
    updateCount: integer("update_count").notNull().default(0),
    skipCount: integer("skip_count").notNull().default(0),
    /** Existing records the import removed because the file replaced or left them out (ADR 0047). */
    deleteCount: integer("delete_count").notNull().default(0),
    errorCount: integer("error_count").notNull().default(0),
    /** Warnings of the dry run that are not about one row (ignored columns). */
    warnings: jsonb("warnings").$type<string[]>().notNull().default([]),
    /** What the dry run looked up outside the database (party import: a GSTIN's details), kept so the commit saves what the check showed. */
    lookups: jsonb("lookups").$type<Record<string, unknown>>(),
    /** Set once, by the claim that tells the importer the background GST fetch of this batch has ended, so it is told once. */
    gstNotifiedAt: timestamp("gst_notified_at", { withTimezone: true }),
    /** Party import: the GST lookup state each updated party had before the commit changed it, by party id, for the revert to put back (ADR 0035). */
    gstLookupBefore: jsonb("gst_lookup_before").$type<Record<string, GstLookupBefore>>(),
    createdAt: createdAt(),
    validatedAt: timestamp("validated_at", { withTimezone: true }),
    committedAt: timestamp("committed_at", { withTimezone: true }),
    revertedAt: timestamp("reverted_at", { withTimezone: true }),
    revertedBy: uuid("reverted_by").references(() => identities.id),
    /**
     * The project import that ran this batch as one of its steps; null for files people imported themselves.
     * No action on delete: a project import cannot be deleted while its batches remain, so a batch never loses the
     * import that a revert walks back through. Deleting the project removes both.
     */
    parentImportId: uuid("parent_import_id").references((): AnyPgColumn => projectImports.id),
    /**
     * Rows of the file a person paired with existing records whose business key differs (a BOQ file merged into the
     * draft items of a project import, plan C7): the row's key as the file writes it and the record's id. The adapter
     * matches each paired row to its record; the record keeps its own key. Empty for most batches.
     */
    pairs: jsonb("pairs").$type<{ key: string; recordId: string }[]>().notNull().default([]),
  },
  (t) => [
    index("import_batches_project").on(t.tenantId, t.projectId, t.createdAt),
    index("import_batches_parent_import").on(t.tenantId, t.parentImportId),
    check("import_batches_status", sql`${t.status} in ('uploaded', 'validating', 'validated', 'committing', 'committed', 'reverted', 'failed')`),
  ],
);

/**
 * One data row of an import batch: the dry run's planned action and its cell errors, then after commit the record it
 * created or updated and, for updates, the values before, so the batch can be reverted.
 */
export const importBatchRows = pgTable(
  "import_batch_rows",
  {
    tenantId: tenantId(),
    batchId: uuid("batch_id")
      .notNull()
      .references(() => importBatches.id, { onDelete: "cascade" }),
    /** 1-based row number in the sheet, as people see it in Excel. */
    rowNumber: integer("row_number").notNull(),
    /** create, update, skip or error; delete for an existing record the import removed, numbered after the file's rows */
    action: text("action").notNull(),
    /** The row's business key as written, for people. */
    businessKey: text("business_key").notNull().default(""),
    recordId: uuid("record_id"),
    /** Values the row writes, by field key. */
    values: jsonb("values").$type<Record<string, unknown>>().notNull().default({}),
    /** Updates: the record's values of the same fields before the import. */
    before: jsonb("before").$type<Record<string, unknown>>(),
    /**
     * Creates: the record's input fields as the commit left it, read back once the whole batch was written (with the
     * values the system derived: durations, parents, budget quantities). A revert refuses when the record differs.
     * Null on rows of batches committed before it was kept.
     * Deletes: everything the adapter needs to put the record back as it was (ImportAdapter.remove).
     */
    committedValues: jsonb("committed_values").$type<Record<string, unknown>>(),
    /** Errors: field key (or "" for the row) with column index and message. */
    issues: jsonb("issues").$type<{ field: string; column: number | null; message: string }[]>().notNull().default([]),
  },
  (t) => [
    primaryKey({ columns: [t.batchId, t.rowNumber] }),
    index("import_batch_rows_record").on(t.tenantId, t.recordId),
    check("import_batch_rows_action", sql`${t.action} in ('create', 'update', 'skip', 'error', 'delete')`),
  ],
);

/** A person's last column mapping for an entity: field key to the header it was matched to, reused on the next upload. */
export const importMappings = pgTable(
  "import_mappings",
  {
    id: id(),
    tenantId: tenantId(),
    identityId: uuid("identity_id")
      .notNull()
      .references(() => identities.id, { onDelete: "cascade" }),
    entity: text("entity").notNull(),
    /** Field key to normalised header text. */
    mapping: jsonb("mapping").$type<Record<string, string>>().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("import_mappings_owner").on(t.tenantId, t.identityId, t.entity)],
);

// ---------- Snags (domain model 15.1, ADR 0033) ----------

/**
 * A defect to fix before handover. Numbered per project (SNG-001). open, then resolved (marked fixed, waiting to be
 * checked), then closed by someone other than the person who resolved it. Every step is also a row of snag_events, so
 * a second attempt never loses the first.
 */
export const snags = pgTable(
  "snags",
  {
    id: id(),
    tenantId: tenantId(),
    projectId: projectId(),
    number: integer("number").notNull(),
    title: text("title").notNull(),
    description: text("description"),
    locationNodeId: uuid("location_node_id")
      .notNull()
      .references(() => locationNodes.id),
    spot: text("spot"),
    /** own or customer */
    raisedFor: text("raised_for").notNull().default("own"),
    boqItemId: uuid("boq_item_id").references(() => boqItems.id, { onDelete: "set null" }),
    partyId: uuid("party_id").references(() => parties.id, { onDelete: "set null" }),
    assigneeId: uuid("assignee_id").references(() => identities.id),
    dueDate: date("due_date"),
    /** open, resolved or closed */
    status: text("status").notNull().default("open"),
    /** fixed or not_applicable, of the latest resolution */
    resolution: text("resolution"),
    resolutionRemarks: text("resolution_remarks"),
    resolvedBy: uuid("resolved_by").references(() => identities.id),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    closedBy: uuid("closed_by").references(() => identities.id),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    /** When it was last sent back or reopened; a new fix needs a photo taken into the system after this. */
    reopenedAt: timestamp("reopened_at", { withTimezone: true }),
    /** The assignee's task to fix it, and the checker's task to check the fix. Both follow the snag, never by hand. */
    fixTaskId: uuid("fix_task_id").references((): AnyPgColumn => tasks.id, { onDelete: "set null" }),
    checkTaskId: uuid("check_task_id").references((): AnyPgColumn => tasks.id, { onDelete: "set null" }),
    createdBy: uuid("created_by").references(() => identities.id),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("snags_project_number").on(t.projectId, t.number),
    index("snags_project_status").on(t.tenantId, t.projectId, t.status),
    index("snags_location").on(t.locationNodeId),
    check("snags_status", sql`${t.status} in ('open', 'resolved', 'closed')`),
    check("snags_resolution", sql`${t.resolution} in ('fixed', 'not_applicable')`),
    check("snags_raised_for", sql`${t.raisedFor} in ('own', 'customer')`),
  ],
);

/** What happened to a snag, in order. Appended only. */
export const snagEvents = pgTable(
  "snag_events",
  {
    id: id(),
    tenantId: tenantId(),
    snagId: uuid("snag_id")
      .notNull()
      .references(() => snags.id, { onDelete: "cascade" }),
    /** SNAG_EVENT_KINDS in @pmis/shared. */
    kind: text("kind").notNull(),
    note: text("note"),
    actorId: uuid("actor_id").references(() => identities.id),
    createdAt: createdAt(),
  },
  (t) => [index("snag_events_snag").on(t.tenantId, t.snagId, t.createdAt)],
);

// ---------- Collaboration and audit ----------

/** A task (domain model 17, ADR 0022): on a project, usually about one record of it. Created through TasksService, which notifies the assignee. */
export const tasks = pgTable(
  "tasks",
  {
    id: id(),
    tenantId: tenantId(),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    description: text("description"),
    assigneeId: uuid("assignee_id").references(() => identities.id),
    dueDate: date("due_date"),
    /** TASK_STATUSES in @pmis/shared: open, done, or cancelled (no longer needed, closed by the feature that owns it). */
    status: text("status").notNull().default("open"),
    /** What the task is about: an entity type key (ENTITY_TYPES in @pmis/shared) or approval_request. */
    entityType: text("entity_type"),
    entityId: uuid("entity_id"),
    /** Period whose review created the task, for recovery actions. */
    periodId: uuid("period_id").references(() => periods.id, { onDelete: "cascade" }),
    /** The comment the task was made from. One task per comment. */
    sourceCommentId: uuid("source_comment_id").references((): AnyPgColumn => comments.id, { onDelete: "set null" }),
    createdBy: uuid("created_by").references(() => identities.id),
    createdAt: createdAt(),
    doneAt: timestamp("done_at", { withTimezone: true }),
    closedBy: uuid("closed_by").references(() => identities.id),
    /** When the assignee was last reminded the task is overdue; at most once a day in the project's timezone. */
    lastRemindedAt: timestamp("last_reminded_at", { withTimezone: true }),
    /**
     * TASK_MANAGERS in @pmis/shared: the feature that made the task and keeps it in step (approval, period, snag, design); null
     * for a task made by a person. Set once and never cleared, so a managed task stays locked after the feature lets go of it.
     */
    managedBy: text("managed_by"),
  },
  (t) => [
    index("tasks_assignee").on(t.tenantId, t.assigneeId, t.status),
    index("tasks_entity").on(t.tenantId, t.entityType, t.entityId),
    index("tasks_overdue").on(t.dueDate).where(sql`status = 'open' and due_date is not null`),
    uniqueIndex("tasks_source_comment").on(t.sourceCommentId),
    check("tasks_status", sql`${t.status} in ('open', 'done', 'cancelled')`),
    check("tasks_managed_by", sql`${t.managedBy} in ('approval', 'period', 'snag', 'design')`),
  ],
);

/** A comment on a record of a project (domain model 17, ADR 0022). Who may read it follows view on the record's module. */
export const comments = pgTable(
  "comments",
  {
    id: id(),
    tenantId: tenantId(),
    projectId: projectId(),
    /** An entity type key (ENTITY_TYPES in @pmis/shared). */
    entityType: text("entity_type").notNull(),
    entityId: uuid("entity_id").notNull(),
    body: text("body").notNull(),
    authorId: uuid("author_id")
      .notNull()
      .references(() => identities.id),
    createdAt: createdAt(),
  },
  (t) => [index("comments_entity").on(t.tenantId, t.entityType, t.entityId, t.createdAt)],
);

/** People mentioned in a comment. Each is notified once. */
export const commentMentions = pgTable(
  "comment_mentions",
  {
    tenantId: tenantId(),
    commentId: uuid("comment_id")
      .notNull()
      .references(() => comments.id, { onDelete: "cascade" }),
    identityId: uuid("identity_id")
      .notNull()
      .references(() => identities.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.commentId, t.identityId] }), index("comment_mentions_identity").on(t.tenantId, t.identityId)],
);

/**
 * Something a person is told (domain model 17, ADR 0022). Every notification shows in the app; `email_status` says
 * whether it also goes by email: none (not by email), pending (a job will send it) or sent.
 * Title and body are written when it is created, in the project's labels, so the inbox never changes afterwards.
 */
export const notifications = pgTable(
  "notifications",
  {
    id: id(),
    tenantId: tenantId(),
    recipientId: uuid("recipient_id")
      .notNull()
      .references(() => identities.id, { onDelete: "cascade" }),
    /** NOTIFICATION_KINDS in @pmis/shared: mention, task_assigned, task_reminder, gst_lookup_done and the statutory approval kinds. */
    kind: text("kind").notNull(),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "cascade" }),
    /** The record it is about. */
    entityType: text("entity_type"),
    entityId: uuid("entity_id"),
    taskId: uuid("task_id").references(() => tasks.id, { onDelete: "cascade" }),
    commentId: uuid("comment_id").references(() => comments.id, { onDelete: "cascade" }),
    /** Who caused it; null for the system (reminders). */
    actorId: uuid("actor_id").references(() => identities.id),
    title: text("title").notNull(),
    body: text("body"),
    emailStatus: text("email_status").notNull().default("none"),
    emailSentAt: timestamp("email_sent_at", { withTimezone: true }),
    readAt: timestamp("read_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    index("notifications_recipient").on(t.tenantId, t.recipientId, t.createdAt),
    index("notifications_unread").on(t.tenantId, t.recipientId).where(sql`read_at is null`),
    check("notifications_email_status", sql`${t.emailStatus} in ('none', 'pending', 'sent')`),
  ],
);

// ---------- Approvals (domain model 17, ADR 0011) ----------

/**
 * A tenant's approval workflow for one record type (`boq`, later `variation`, `measurement`, `running_bill`).
 * Steps are validated by approvalWorkflowInput in @pmis/shared. Without a row the record type's default applies.
 */
export const approvalWorkflows = pgTable(
  "approval_workflows",
  {
    id: id(),
    tenantId: tenantId(),
    recordType: text("record_type").notNull(),
    steps: jsonb("steps").$type<ApprovalStepDef[]>().notNull(),
    updatedBy: uuid("updated_by").references(() => identities.id),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("approval_workflows_tenant_type").on(t.tenantId, t.recordType)],
);

/** One submission of a record for approval. At most one pending request per record. */
export const approvalRequests = pgTable(
  "approval_requests",
  {
    id: id(),
    tenantId: tenantId(),
    projectId: projectId(),
    recordType: text("record_type").notNull(),
    recordId: uuid("record_id").notNull(),
    /** What was submitted, in words, for task titles and lists. */
    title: text("title").notNull(),
    /** Submitted amount in major units; steps with a minimum amount are chosen from it. Null for records without one. */
    amount: money("amount"),
    /** pending, approved, rejected, changes_requested */
    status: text("status").notNull().default("pending"),
    note: text("note"),
    submittedBy: uuid("submitted_by")
      .notNull()
      .references(() => identities.id),
    submittedAt: timestamp("submitted_at", { withTimezone: true }).notNull().defaultNow(),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
  },
  (t) => [
    index("approval_requests_record").on(t.tenantId, t.recordType, t.recordId),
    index("approval_requests_project").on(t.projectId, t.status),
    uniqueIndex("approval_requests_one_pending").on(t.tenantId, t.recordType, t.recordId).where(sql`status = 'pending'`),
  ],
);

/** The steps of a request, copied from the workflow at submission so later workflow changes never move it. */
export const approvalSteps = pgTable(
  "approval_steps",
  {
    id: id(),
    tenantId: tenantId(),
    requestId: uuid("request_id")
      .notNull()
      .references(() => approvalRequests.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    name: text("name").notNull(),
    /** Exactly one of role and person. */
    approverRole: text("approver_role"),
    approverId: uuid("approver_id").references(() => identities.id),
    minAmount: money("min_amount"),
    /** waiting, pending, approved, rejected, changes_requested */
    status: text("status").notNull(),
    decidedBy: uuid("decided_by").references(() => identities.id),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    comment: text("comment"),
  },
  (t) => [
    uniqueIndex("approval_steps_request_position").on(t.requestId, t.position),
    check("approval_steps_one_approver", sql`(approver_role is null) <> (approver_id is null)`),
    foreignKey({ name: "approval_steps_role_fk", columns: [t.tenantId, t.approverRole], foreignColumns: [roles.tenantId, roles.key] }),
  ],
);

/** Append-only audit trail (domain model section 23). */
export const auditLog = pgTable(
  "audit_log",
  {
    id: id(),
    tenantId: tenantId(),
    actorId: uuid("actor_id"),
    action: text("action").notNull(),
    entityType: text("entity_type").notNull(),
    entityId: uuid("entity_id"),
    before: jsonb("before"),
    after: jsonb("after"),
    /** ui, import, adapter, ai, system */
    source: text("source").notNull(),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("audit_log_entity").on(t.entityType, t.entityId)],
);

/** API keys for adapters (Photon, schedule sync). Only the SHA-256 hash is stored. */
export const apiKeys = pgTable("api_keys", {
  id: id(),
  tenantId: tenantId(),
  name: text("name").notNull(),
  prefix: text("prefix").notNull(),
  keyHash: text("key_hash").notNull().unique(),
  createdAt: createdAt(),
  /** Last authenticated call; ApiKeyService throttles how often it is written. */
  lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
});

/**
 * One request for a one-time login code (ADR 0016). Not tenant data: it holds a phone number as typed at the login
 * screen, before any tenant is known, and is kept for numbers that belong to no identity too, so rate limits count them.
 * The code is stored only as an HMAC; rows older than a day are deleted.
 */
export const otpChallenges = pgTable(
  "otp_challenges",
  {
    id: id(),
    /** E.164. */
    phone: text("phone").notNull(),
    /** Client address the request came from, for the per-address rate limit. */
    ip: text("ip").notNull(),
    codeHash: text("code_hash").notNull(),
    /** False when the phone belongs to no active identity: nothing was sent and no code can match. */
    sent: boolean("sent").notNull(),
    failedAttempts: integer("failed_attempts").notNull().default(0),
    createdAt: createdAt(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    /** Set when the code was used to sign in; a used code never works again. */
    consumedAt: timestamp("consumed_at", { withTimezone: true }),
  },
  (t) => [
    index("otp_challenges_phone").on(t.phone, t.createdAt),
    index("otp_challenges_ip").on(t.ip, t.createdAt),
    index("otp_challenges_created").on(t.createdAt),
    check("otp_challenges_failed_attempts", sql`${t.failedAttempts} >= 0`),
  ],
);

/**
 * Failed sign-ins (ADR 0016): a wrong one-time code (`otp`, subject the phone) or a wrong password (`password`,
 * subject the lower-case email). Counted in rolling windows to lock a phone, an email or a client address, whether
 * or not it has an account; a successful sign-in deletes nothing. Like OTP challenges this comes before any tenant
 * is known and holds no tenant data, so it has no tenant_id. Rows older than a day are deleted on the next write.
 */
export const loginFailures = pgTable(
  "login_failures",
  {
    id: id(),
    method: text("method").notNull(),
    subject: text("subject").notNull(),
    ip: text("ip").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index("login_failures_subject").on(t.method, t.subject, t.createdAt),
    index("login_failures_ip").on(t.method, t.ip, t.createdAt),
    index("login_failures_created").on(t.createdAt),
    check("login_failures_method", sql`${t.method} in ('otp', 'password')`),
  ],
);

// ---------- Help module (ADR 0028, ADR 0029) ----------

/**
 * A tester's checklist state of one walkthrough step, in a test company. One row per tester and step, written when the
 * tester first sets a status; a step without a row is not started. `step_id` is the id in the step file's front
 * matter, which never changes once published; rows of a retired step stay and are no longer shown.
 */
export const helpChecklistEntries = pgTable(
  "help_checklist_entries",
  {
    id: id(),
    tenantId: tenantId(),
    identityId: uuid("identity_id")
      .notNull()
      .references(() => identities.id, { onDelete: "cascade" }),
    stepId: text("step_id").notNull(),
    /** HELP_CHECKLIST_STATUSES in @pmis/shared. */
    status: text("status").notNull(),
    /** What failed or what blocked the step; required for failed and blocked. */
    note: text("note"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("help_checklist_entries_step").on(t.tenantId, t.identityId, t.stepId),
    check("help_checklist_entries_status", sql`${t.status} in ('not_started', 'passed', 'failed', 'blocked')`),
    check("help_checklist_entries_note", sql`${t.status} in ('not_started', 'passed') or ${t.note} is not null`),
  ],
);

/**
 * One person's note for one day of a project (domain model 12.5, ADR 0041): today's work, blockers and tomorrow's plan,
 * all optional, with photos attached through media_links. The report for a day lists every note of that day.
 */
export const dailyNotes = pgTable(
  "daily_notes",
  {
    id: id(),
    tenantId: tenantId(),
    projectId: projectId(),
    noteDate: date("note_date").notNull(),
    todayWork: text("today_work"),
    blockers: text("blockers"),
    tomorrowPlan: text("tomorrow_plan"),
    createdBy: uuid("created_by").references(() => identities.id),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("daily_notes_project_date_author").on(t.projectId, t.noteDate, t.createdBy), index("daily_notes_project_date").on(t.tenantId, t.projectId, t.noteDate)],
);

// ---------- Design files (domain model 16, ADR 0043) ----------

/** A tab of design files, or one sub-folder inside a tab (one level only). Deleted only when empty. */
export const designFolders = pgTable(
  "design_folders",
  {
    id: id(),
    tenantId: tenantId(),
    projectId: projectId(),
    parentId: uuid("parent_id").references((): AnyPgColumn => designFolders.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    position: integer("position").notNull().default(0),
    createdBy: uuid("created_by").references(() => identities.id),
    createdAt: createdAt(),
  },
  (t) => [index("design_folders_project").on(t.tenantId, t.projectId, t.parentId)],
);

/** A drawing or document, numbered per project (DSG-001). Its content and status are in its versions. */
export const designFiles = pgTable(
  "design_files",
  {
    id: id(),
    tenantId: tenantId(),
    projectId: projectId(),
    folderId: uuid("folder_id")
      .notNull()
      .references(() => designFolders.id),
    number: integer("number").notNull(),
    name: text("name").notNull(),
    /** Free text, with suggestions in @pmis/shared. */
    fileType: text("file_type"),
    createdBy: uuid("created_by").references(() => identities.id),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("design_files_project_number").on(t.projectId, t.number), index("design_files_folder").on(t.tenantId, t.projectId, t.folderId)],
);

/**
 * One uploaded revision of a file: V1, V2 ... with its own status. A row is `ready` once its bytes are in storage;
 * rows that never became ready are ignored everywhere.
 */
export const designVersions = pgTable(
  "design_versions",
  {
    id: id(),
    tenantId: tenantId(),
    fileId: uuid("file_id")
      .notNull()
      .references(() => designFiles.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    /** draft, reviewed, approved, rejected or client_rejected */
    status: text("status").notNull().default("draft"),
    ready: boolean("ready").notNull().default(false),
    storageKey: text("storage_key").notNull(),
    fileName: text("file_name").notNull(),
    mimeType: text("mime_type").notNull(),
    sizeBytes: bigint("size_bytes", { mode: "number" }).notNull(),
    note: text("note"),
    uploadedBy: uuid("uploaded_by").references(() => identities.id),
    uploadedAt: timestamp("uploaded_at", { withTimezone: true }).notNull().defaultNow(),
    reviewedBy: uuid("reviewed_by").references(() => identities.id),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    /** Who approved, rejected or client-rejected it last, and why. */
    decidedBy: uuid("decided_by").references(() => identities.id),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    decisionNote: text("decision_note"),
    /** The reviewer's task for this version, and the uploader's task to rework it. Both follow the version. */
    reviewTaskId: uuid("review_task_id").references((): AnyPgColumn => tasks.id, { onDelete: "set null" }),
    reworkTaskId: uuid("rework_task_id").references((): AnyPgColumn => tasks.id, { onDelete: "set null" }),
  },
  (t) => [
    uniqueIndex("design_versions_file_version").on(t.fileId, t.version),
    index("design_versions_tenant_file").on(t.tenantId, t.fileId),
    check("design_versions_status", sql`${t.status} in ('draft', 'reviewed', 'approved', 'rejected', 'client_rejected')`),
  ],
);

/**
 * What the server made of one design file version (ADR 0037): queued, running, ready, failed or unsupported. Only CAD
 * files (DWG, DXF) have one. `summary` is for the list and the notice under the viewer; the drawing itself is a file.
 */
export const designDerivations = pgTable(
  "design_derivations",
  {
    id: id(),
    tenantId: tenantId(),
    versionId: uuid("version_id")
      .notNull()
      .references(() => designVersions.id, { onDelete: "cascade" }),
    status: text("status").notNull().default("queued"),
    /** A message for people when failed or unsupported. */
    error: text("error"),
    /** Converter name and version. */
    converter: text("converter"),
    summary: jsonb("summary"),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("design_derivations_version").on(t.versionId),
    check("design_derivations_status", sql`${t.status} in ('queued', 'running', 'ready', 'failed', 'unsupported')`),
  ],
);

/** A file derived from a version: the converted DXF, the drawing document, the thumbnail. Removed with the version. */
export const designArtifacts = pgTable(
  "design_artifacts",
  {
    id: id(),
    tenantId: tenantId(),
    versionId: uuid("version_id")
      .notNull()
      .references(() => designVersions.id, { onDelete: "cascade" }),
    /** DERIVED_KINDS in @pmis/shared. */
    kind: text("kind").notNull(),
    storageKey: text("storage_key").notNull(),
    sizeBytes: bigint("size_bytes", { mode: "number" }).notNull(),
    sha256: text("sha256").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("design_artifacts_version_kind").on(t.versionId, t.kind),
    check("design_artifacts_kind", sql`${t.kind} in ('converted_dxf', 'drawing', 'thumbnail')`),
  ],
);

/** A design file linked to a location node (plan slice 4): a node shows the files linked to it and to what is below it. */
export const designFileNodes = pgTable(
  "design_file_nodes",
  {
    tenantId: tenantId(),
    fileId: uuid("file_id")
      .notNull()
      .references(() => designFiles.id, { onDelete: "cascade" }),
    nodeId: uuid("node_id")
      .notNull()
      .references(() => locationNodes.id, { onDelete: "cascade" }),
    createdBy: uuid("created_by").references(() => identities.id),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.fileId, t.nodeId] }), index("design_file_nodes_node").on(t.tenantId, t.nodeId)],
);

/** A named point of a column (for example a grid intersection) with its place in the project's frame, so every placed plan of the column lines up on the same origin (plan slice 5, ADR 0039). */
export const referencePoints = pgTable(
  "reference_points",
  {
    id: id(),
    tenantId: tenantId(),
    projectId: projectId(),
    columnNodeId: uuid("column_node_id")
      .notNull()
      .references(() => locationNodes.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    /** Metres east and north of the project origin (space-frame.ts). */
    east: numeric("east_m", { precision: 14, scale: 4 }).notNull(),
    north: numeric("north_m", { precision: 14, scale: 4 }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("reference_points_column_name").on(t.columnNodeId, t.name)],
);

/** A design file version placed on levels of one column: units, a clip box and two reference points give the transform. */
export const modelPlacements = pgTable(
  "model_placements",
  {
    id: id(),
    tenantId: tenantId(),
    projectId: projectId(),
    /** `plan`; `ifc` comes with slice 8. */
    kind: text("kind").notNull().default("plan"),
    fileId: uuid("file_id")
      .notNull()
      .references(() => designFiles.id, { onDelete: "cascade" }),
    versionId: uuid("version_id")
      .notNull()
      .references(() => designVersions.id, { onDelete: "cascade" }),
    columnNodeId: uuid("column_node_id")
      .notNull()
      .references(() => locationNodes.id, { onDelete: "cascade" }),
    metresPerUnit: numeric("metres_per_unit", { precision: 20, scale: 10 }).notNull(),
    /** [minX, minY, maxX, maxY] in drawing units, or null for the whole drawing. */
    clip: jsonb("clip").$type<[number, number, number, number] | null>(),
    /** The two reference points' names and where they are in the drawing, as picked: `[{ name, drawing: [x, y] }, ...]`. */
    references: jsonb("references").$type<{ name: string; drawing: [number, number] }[]>().notNull(),
    /** The name pattern that matches a drawing's region labels to location names (plan slice 6). */
    regionPattern: text("region_pattern").notNull().default("{label}"),
    /** PlanTransform from @pmis/shared, computed when saved. */
    transform: jsonb("transform").$type<{ metresPerUnit: number; rotation: number; east: number; north: number }>().notNull(),
    createdBy: uuid("created_by").references(() => identities.id),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // One placement of a file per column: placing it again replaces the old one.
    uniqueIndex("model_placements_file_column").on(t.fileId, t.columnNodeId),
    index("model_placements_project").on(t.tenantId, t.projectId),
    check("model_placements_kind", sql`${t.kind} in ('plan', 'ifc')`),
  ],
);

/** The levels a placement shows on. `providesRegions` is for slice 6: one placement per level gives its regions. */
export const modelPlacementLevels = pgTable(
  "model_placement_levels",
  {
    tenantId: tenantId(),
    placementId: uuid("placement_id")
      .notNull()
      .references(() => modelPlacements.id, { onDelete: "cascade" }),
    levelNodeId: uuid("level_node_id")
      .notNull()
      .references(() => locationNodes.id, { onDelete: "cascade" }),
    providesRegions: boolean("provides_regions").notNull().default(false),
  },
  (t) => [
    primaryKey({ columns: [t.placementId, t.levelNodeId] }),
    index("model_placement_levels_level").on(t.tenantId, t.levelNodeId),
    // One placement gives the regions of a level.
    uniqueIndex("model_placement_levels_regions").on(t.levelNodeId).where(sql`${t.providesRegions}`),
  ],
);

/** A room picked inside by hand on a placed plan (plan slice 6b): its outline in drawing units, kept with the placement. */
export const planRegions = pgTable(
  "plan_regions",
  {
    id: id(),
    tenantId: tenantId(),
    projectId: projectId(),
    placementId: uuid("placement_id")
      .notNull()
      .references(() => modelPlacements.id, { onDelete: "cascade" }),
    /** A hash of the outline, so picking the same room again finds the same region. */
    key: text("key").notNull(),
    /** x, y pairs in the drawing document's coordinates, not repeating the first point. */
    ring: jsonb("ring").$type<number[]>().notNull(),
    label: text("label"),
    createdBy: uuid("created_by").references(() => identities.id),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("plan_regions_key").on(t.placementId, t.key)],
);

/**
 * How a placement's drawing maps onto the location tree (plan slice 6): the role of each layer (`layer`, source key the
 * layer name, role in `role`), and for each placed level which node each region becomes (`region`, source key the
 * region key, `node_id` null for a region left out).
 */
export const modelMappings = pgTable(
  "model_mappings",
  {
    id: id(),
    tenantId: tenantId(),
    placementId: uuid("placement_id")
      .notNull()
      .references(() => modelPlacements.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    sourceKey: text("source_key").notNull(),
    levelNodeId: uuid("level_node_id").references(() => locationNodes.id, { onDelete: "cascade" }),
    nodeId: uuid("node_id").references(() => locationNodes.id, { onDelete: "cascade" }),
    role: text("role"),
  },
  (t) => [
    uniqueIndex("model_mappings_per_level").on(t.placementId, t.kind, t.sourceKey, t.levelNodeId).where(sql`${t.levelNodeId} is not null`),
    uniqueIndex("model_mappings_whole").on(t.placementId, t.kind, t.sourceKey).where(sql`${t.levelNodeId} is null`),
    check("model_mappings_kind", sql`${t.kind} in ('layer', 'region', 'ifc_storey', 'ifc_space')`),
  ],
);

/** What happened to a file, in order. Appended only. */
export const designEvents = pgTable(
  "design_events",
  {
    id: id(),
    tenantId: tenantId(),
    fileId: uuid("file_id")
      .notNull()
      .references(() => designFiles.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    /** DESIGN_EVENT_KINDS in @pmis/shared. */
    kind: text("kind").notNull(),
    note: text("note"),
    actorId: uuid("actor_id").references(() => identities.id),
    createdAt: createdAt(),
  },
  (t) => [index("design_events_file").on(t.tenantId, t.fileId, t.createdAt)],
);

/** The design of a project frozen, and later maybe reopened. A row without `reopenedAt` is the current freeze. */
export const designFreezes = pgTable(
  "design_freezes",
  {
    id: id(),
    tenantId: tenantId(),
    projectId: projectId(),
    frozenBy: uuid("frozen_by").references(() => identities.id),
    frozenAt: timestamp("frozen_at", { withTimezone: true }).notNull().defaultNow(),
    note: text("note"),
    reopenedBy: uuid("reopened_by").references(() => identities.id),
    reopenedAt: timestamp("reopened_at", { withTimezone: true }),
    reopenNote: text("reopen_note"),
  },
  (t) => [index("design_freezes_project").on(t.tenantId, t.projectId, t.frozenAt)],
);

// ---------- Cortex Analyst conversations (ADR 0045) ----------

/** One chat with Cortex Analyst. Only the person who had it opens it; it is removed 90 days after its last question. */
export const assistantConversations = pgTable(
  "assistant_conversations",
  {
    id: id(),
    tenantId: tenantId(),
    identityId: uuid("identity_id")
      .notNull()
      .references(() => identities.id, { onDelete: "cascade" }),
    /** The project on screen when it started, if any. */
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
    /** Its first question, shortened. */
    title: text("title").notNull(),
    createdAt: createdAt(),
    lastQuestionAt: timestamp("last_question_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("assistant_conversations_owner").on(t.tenantId, t.identityId, t.lastQuestionAt), index("assistant_conversations_age").on(t.lastQuestionAt)],
);

/** One question of a conversation and its reply, with what answering took and what the person could see when asking. */
export const assistantQuestions = pgTable(
  "assistant_questions",
  {
    id: id(),
    tenantId: tenantId(),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => assistantConversations.id, { onDelete: "cascade" }),
    /** The person asking, kept with the question for the daily share of tokens and the usage. */
    identityId: uuid("identity_id")
      .notNull()
      .references(() => identities.id, { onDelete: "cascade" }),
    askedAt: timestamp("asked_at", { withTimezone: true }).notNull().defaultNow(),
    question: text("question").notNull(),
    /** The answers chosen to questions asked back, shown instead of the question's text. */
    answers: jsonb("answers").$type<{ question: string; answer: string }[]>(),
    /** answer, clarify, refuse or error. */
    action: text("action").notNull(),
    /** The reply as plain text, or the error that was shown. */
    answer: text("answer").notNull(),
    /** The reply as shown, each table cut to its first rows; null for an error. */
    reply: jsonb("reply").$type<AssistantReply>(),
    /** Permissions, money fields and project ids when asking: the answer is shown again only while the person keeps them. */
    seen: jsonb("seen").$type<{ permissions: Permissions; fields: SensitivityTag[]; projects: string[] }>().notNull(),
    /** The reads, handbook sections and model calls of the answer. */
    trace: jsonb("trace").$type<{ intent: string | null; steps: AssistantStep[]; knowledge: string[]; calls: AssistantCall[] }>().notNull(),
    tokens: integer("tokens").notNull().default(0),
    ms: integer("ms").notNull().default(0),
  },
  (t) => [index("assistant_questions_conversation").on(t.conversationId, t.askedAt), index("assistant_questions_asker").on(t.tenantId, t.identityId, t.askedAt)],
);

/**
 * The model tokens each question used, apart from the conversations, so deleting a chat never gives the daily share back
 * (ADR 0045). Only the last day is needed; the daily clean-up removes older rows.
 */
export const assistantTokenUse = pgTable(
  "assistant_token_use",
  {
    id: id(),
    tenantId: tenantId(),
    identityId: uuid("identity_id")
      .notNull()
      .references(() => identities.id, { onDelete: "cascade" }),
    usedAt: timestamp("used_at", { withTimezone: true }).notNull().defaultNow(),
    tokens: integer("tokens").notNull(),
  },
  (t) => [index("assistant_token_use_person").on(t.tenantId, t.identityId, t.usedAt)],
);

// ---------- Statutory approvals (domain model 16.2, ADR 0046) ----------

/**
 * A government or statutory approval a project needs (building plan sanction, fire NOC ...), with the authority that
 * gives it. Its status follows its documents until the authority answers; approved and rejected are set by people.
 */
export const statutoryApprovals = pgTable(
  "statutory_approvals",
  {
    id: id(),
    tenantId: tenantId(),
    projectId: projectId(),
    name: text("name").notNull(),
    authority: text("authority").notNull(),
    /** STATUTORY_APPROVAL_STATUSES in @pmis/shared. */
    status: text("status").notNull().default("not_submitted"),
    dueDate: date("due_date"),
    note: text("note"),
    /** The authority's file or application number. */
    referenceNo: text("reference_no"),
    approvedOn: date("approved_on"),
    /** For approvals that expire, such as a fire NOC. */
    validUntil: date("valid_until"),
    sortOrder: integer("sort_order").notNull().default(0),
    createdBy: uuid("created_by").references(() => identities.id),
    createdAt: createdAt(),
    updatedBy: uuid("updated_by").references(() => identities.id),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("statutory_approvals_project").on(t.tenantId, t.projectId, t.sortOrder),
    uniqueIndex("statutory_approvals_name").on(t.projectId, sql`lower(${t.name})`),
    check("statutory_approvals_status", sql`${t.status} in ${sqlList(STATUTORY_APPROVAL_STATUSES)}`),
  ],
);

/**
 * A file behind a statutory approval: what was sent to the authority or received from it. Bytes live in object
 * storage under `storage_key` (ADR 0008). Uploaded by one person and verified or rejected by another, never the same.
 */
export const statutoryDocuments = pgTable(
  "statutory_documents",
  {
    id: id(),
    tenantId: tenantId(),
    projectId: projectId(),
    approvalId: uuid("approval_id")
      .notNull()
      .references(() => statutoryApprovals.id, { onDelete: "cascade" }),
    /** STATUTORY_DOCUMENT_KINDS in @pmis/shared. */
    kind: text("kind").notNull(),
    /** The authority's number for this document, such as an inward or acknowledgement number. */
    referenceNo: text("reference_no"),
    fileName: text("file_name").notNull(),
    /** As checked from the bytes once uploaded; as announced before. */
    contentType: text("content_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    storageKey: text("storage_key").notNull(),
    /** STATUTORY_DOCUMENT_STATUSES in @pmis/shared. */
    status: text("status").notNull().default("uploading"),
    uploadedBy: uuid("uploaded_by")
      .notNull()
      .references(() => identities.id),
    uploadedAt: timestamp("uploaded_at", { withTimezone: true }),
    reviewedBy: uuid("reviewed_by").references(() => identities.id),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    reviewComment: text("review_comment"),
    /** The rejected document this one was uploaded to replace. */
    replacesId: uuid("replaces_id").references((): AnyPgColumn => statutoryDocuments.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [
    index("statutory_documents_approval").on(t.approvalId, t.createdAt),
    index("statutory_documents_project").on(t.tenantId, t.projectId, t.status),
    index("statutory_documents_uploading").on(t.status, t.createdAt),
    check("statutory_documents_kind", sql`${t.kind} in ${sqlList(STATUTORY_DOCUMENT_KINDS)}`),
    check("statutory_documents_status", sql`${t.status} in ${sqlList(STATUTORY_DOCUMENT_STATUSES)}`),
    check("statutory_documents_reviewer", sql`${t.reviewedBy} is null or ${t.reviewedBy} <> ${t.uploadedBy}`),
    check("statutory_documents_rejected_comment", sql`${t.status} <> 'rejected' or ${t.reviewComment} is not null`),
  ],
);
