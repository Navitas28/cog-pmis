import { ConflictException, Injectable } from "@nestjs/common";
import { ACTIVITY_DEFINITION, type CostCurve, type EntityDefinition } from "@pmis/shared";
import { and, eq, inArray, sql } from "drizzle-orm";
import { newId } from "../common/tree";
import { formatDate } from "../common/dates";
import { activities, type ActivitySourceFields, activityAllocations, activityDependencies, allocations, projects } from "../db/schema";
import { type BatchRecords, type DbOrTx, type ExistingRecord, type ImportAdapter, type ImportScope, type PlannedRow, RegisterImportAdapter, type Tx } from "../imports/adapter";
import type { ValidatedRow } from "../imports/engine";
import { uuidArray } from "../imports/sql";
import { ActivityLinks } from "./activity-links";
import { planBoqSchedule } from "./boq-schedule";
import { boqScheduleItems } from "./boq-schedule-items";
import { compareWbs, daysBetween, linkedWorkOf, linkedWorkText, outlineDepths, outlineParents, predecessorsOf, predecessorsText, prepareActivities, textOrNull, wbsKey } from "./activity-rows";
import type { DependencyKind } from "./schedule-calc";

const CHUNK = 500;
const key = wbsKey;
const text = textOrNull;

/** Activity columns an import writes, by definition field key. Predecessors and links are written apart. */
const COLUMNS = {
  name: "name",
  plannedStart: "plannedStart",
  plannedFinish: "plannedFinish",
  owner: "ownerName",
  costCurve: "costCurve",
  externalId: "externalId",
  sourceActivityId: "sourceActivityId",
  location: "linkLocation",
  boqItems: "linkItems",
} as const;

/** What `remove` keeps of an activity, as JSON. */
interface RemovedActivity {
  activity: Omit<typeof activities.$inferSelect, "createdAt"> & { createdAt: string };
  links: { allocationId: string; weight: string }[];
  dependencies: { predecessorId: string; successorId: string; kind: string; lagDays: number }[];
  /** Ids of the activities right under it. */
  children: string[];
}

/**
 * The source fields of an activity (activity codes and UDFs of its schedule file, and a P6 WBS summary's WBS code) as
 * one text, keys sorted, or null when there are none: how the schedule file readers write them
 * (schedule-activity-table.ts), how an import compares them with what is saved, and how a revert writes them back. Throws when the text is not such a JSON object.
 */
export function sourceFieldsText(v: unknown): string | null {
  if (v === null || v === undefined || v === "") return null;
  const parsed = (typeof v === "string" ? JSON.parse(v) : v) as Partial<ActivitySourceFields> | null;
  const ok = (o: unknown): o is Record<string, unknown> => !!o && typeof o === "object" && !Array.isArray(o);
  if (!ok(parsed) || !ok(parsed.codes ?? {}) || !ok(parsed.udfs ?? {})) throw new Error("not an object of codes and udfs");
  const codes = Object.entries(parsed.codes ?? {});
  const udfs = Object.entries(parsed.udfs ?? {});
  if (codes.some(([, x]) => typeof x !== "string") || udfs.some(([, x]) => x !== null && !["string", "number", "boolean"].includes(typeof x))) throw new Error("a code that is not text, or a UDF that is not a plain value");
  if (parsed.wbsCode !== undefined && parsed.wbsCode !== null && typeof parsed.wbsCode !== "string") throw new Error("a WBS code that is not text");
  const wbsCode = parsed.wbsCode?.trim() || null;
  if (!codes.length && !udfs.length && !wbsCode) return null;
  const sorted = (e: [string, unknown][]) => Object.fromEntries([...e].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  return JSON.stringify({ codes: sorted(codes), udfs: sorted(udfs), ...(wbsCode ? { wbsCode } : {}) });
}

/**
 * Imports schedule activities (domain model 11) from Excel and schedule files (MS Project XML; MPP, MPX, XER and PMXML
 * through the converter, ADR 0025), matched by WBS code, which for a P6 file is the Activity ID (ADR 0021). Schedule
 * files also give the Activity ID and the activity codes and UDFs (source fields), owned by the file. The file
 * owns names, planned dates, owners, predecessors and, when it has the columns, links to the work by location and BOQ
 * items; actual dates stay as recorded. Rows may name activities already in the schedule as parents and predecessors.
 * After every write the outline is worked out again over the whole schedule (parents by code, summaries spanning their
 * activities); projected dates, slack and the critical path follow on the next read (ADR 0014).
 */
@Injectable()
@RegisterImportAdapter()
export class ActivityImportAdapter implements ImportAdapter {
  readonly entity = "activity" as const;
  readonly parentField = "parent";

  /** The shared definition with the source tool's task id, which MS Project files carry. */
  definition(): EntityDefinition {
    return {
      ...ACTIVITY_DEFINITION,
      fields: [
        ...ACTIVITY_DEFINITION.fields,
        // The work the location and items link to, as the prepare step resolves them; compared and restored, never mapped.
        { key: "linkedWork", label: "Linked work", type: "text", source: "system", exported: false },
        { key: "externalId", label: "Unique ID", type: "text", source: "input", exported: false, validation: { maxLength: 100 }, aliases: ["uid", "task uid"], help: "The task's id in the schedule file (MS Project UID, Primavera P6 task id), kept with the {activity}" },
        // Schedule files read through the converter (ADR 0025): the P6 Activity ID, and the file's activity codes and UDFs.
        // The summary a row sits under when its code does not say it: a P6 activity under its WBS node (ADR 0025).
        {
          key: "parent",
          label: "Parent",
          type: "text",
          source: "input",
          exported: false,
          matchExact: true,
          validation: { maxLength: 60 },
          aliases: ["parent wbs"],
          help: "The WBS of the summary the {activity} sits under, when its own WBS code does not say it (a Primavera P6 WBS node)",
        },
        { key: "sourceActivityId", label: "Activity ID", type: "text", source: "input", exported: false, matchExact: true, validation: { maxLength: 100 }, help: "The Activity ID of a Primavera P6 file, kept with the {activity}" },
        {
          key: "sourceFields",
          label: "Source fields",
          type: "text",
          source: "input",
          exported: false,
          matchExact: true,
          importHidden: true,
          validation: { maxLength: 100_000 },
          help: "The activity codes and UDFs of the schedule file, as its reader writes them",
        },
      ],
    };
  }

  async load(scope: ImportScope, db: DbOrTx): Promise<ExistingRecord[]> {
    const res = await db.execute(sql`
      select a.id, a.wbs, a.name, a.planned_start::text as planned_start, a.planned_finish::text as planned_finish, a.owner_name, a.cost_curve,
             a.external_id, a.source_activity_id, a.source_fields, a.link_location, a.link_items,
             (select p.wbs from activities p where p.id = a.parent_id and p.tenant_id = a.tenant_id and p.project_id = a.project_id) as parent_wbs,
             coalesce((
               select json_agg(json_build_object('wbs', p.wbs, 'kind', d.kind, 'lagDays', d.lag_days))
               from activity_dependencies d join activities p on p.id = d.predecessor_id and p.tenant_id = d.tenant_id
               where d.successor_id = a.id and d.tenant_id = a.tenant_id
             ), '[]') as preds,
             coalesce((
               select json_agg(json_build_object('allocationId', aa.allocation_id, 'weight', aa.weight::text))
               from activity_allocations aa where aa.activity_id = a.id and aa.tenant_id = a.tenant_id
             ), '[]') as links
      from activities a
      where a.tenant_id = ${scope.ctx.tenantId} and a.project_id = ${scope.project!.id}
    `);
    return (res.rows as Record<string, unknown>[]).map((r) => {
      const start = text(r.planned_start);
      const finish = text(r.planned_finish);
      return {
        id: String(r.id),
        values: {
          wbs: String(r.wbs),
          name: String(r.name),
          plannedStart: start,
          plannedFinish: finish,
          duration: start && finish ? String(daysBetween(start, finish)) : null,
          predecessors: predecessorsText(r.preds as { wbs: string; kind: DependencyKind; lagDays: number }[]),
          owner: text(r.owner_name),
          costCurve: text(r.cost_curve),
          location: text(r.link_location),
          boqItems: text(r.link_items),
          externalId: text(r.external_id),
          parent: text(r.parent_wbs),
          sourceActivityId: text(r.source_activity_id),
          sourceFields: sourceFieldsText(r.source_fields),
          linkedWork: linkedWorkText(r.links as { allocationId: string; weight: string }[]),
        },
      };
    });
  }

  async prepare(scope: ImportScope, rows: (ValidatedRow & { row: Record<string, unknown> })[], existing: ExistingRecord[], db: DbOrTx): Promise<string[]> {
    this.prepareSourceFields(scope, rows, existing);
    const wantsLinks = rows.some((r) => "location" in r.row || "boqItems" in r.row);
    const links = wantsLinks ? await ActivityLinks.load(db, scope.ctx.tenantId, scope.project!.id, scope.label) : null;
    const [project] = await db
      .select({ start: projects.startDate, finish: projects.endDate })
      .from(projects)
      .where(and(eq(projects.id, scope.project!.id), eq(projects.tenantId, scope.ctx.tenantId)));
    return prepareActivities(rows, existing, {
      label: scope.label,
      links: links ? (location, items, wbs) => links.check(location, items, wbs) : undefined,
      projectDates: { start: project?.start ?? null, finish: project?.finish ?? null },
      formatDate,
    });
  }

  async apply(scope: ImportScope, tx: Tx, rows: PlannedRow[]): Promise<void> {
    const tenantId = scope.ctx.tenantId;
    const projectId = scope.project!.id;
    const creates = rows.filter((r) => r.action === "create");
    for (let i = 0; i < creates.length; i += CHUNK) {
      const values = creates.slice(i, i + CHUNK).map((r) => {
        r.recordId = newId();
        return { id: r.recordId, tenantId, projectId, wbs: String(r.values.wbs), name: String(r.values.name), ...this.columns(r.values) };
      });
      await tx.insert(activities).values(values);
    }
    for (const r of rows.filter((x) => x.action === "update")) {
      const set = this.columns(r.values);
      if (Object.keys(set).length) await tx.update(activities).set(set).where(and(eq(activities.id, r.recordId!), eq(activities.tenantId, tenantId), eq(activities.projectId, projectId)));
    }
    // Parents and dependencies after every activity exists, so a row may name a row further down.
    await this.writeParents(tx, scope, rows.filter((r) => "parent" in r.values).map((r) => ({ id: r.recordId!, parent: r.values.parent })));
    await this.writeDependencies(tx, scope, rows.filter((r) => "predecessors" in r.values).map((r) => ({ id: r.recordId!, predecessors: r.values.predecessors })));
    await this.writeLinks(tx, scope, rows.filter((r) => "linkedWork" in r.values).map((r) => ({ id: r.recordId!, linkedWork: r.values.linkedWork })));
    await this.rebuildOutline(tx, scope);
  }

  /**
   * What hangs on activities, so they cannot be removed: they are in a baseline or a closed period, work linked to them
   * has progress, or they have actual dates, observations, tasks or comments.
   */
  /** The BOQ a schedule was built from (ADR 0050) is still the one previewed. */
  async checkSource(scope: ImportScope, tx: Tx, revision: string): Promise<void> {
    const items = await boqScheduleItems(tx, scope.ctx.tenantId, scope.project!.id, true);
    if (planBoqSchedule(items, scope.label).revision !== revision) {
      throw new ConflictException(`The ${scope.label("boq", "one")} changed since the preview, so nothing was saved. Open it again.`);
    }
  }

  async inUse(scope: ImportScope, db: DbOrTx, ids: string[]): Promise<Map<string, string>> {
    if (!ids.length) return new Map();
    const res = await db.execute(sql`
      select a.id, a.wbs,
        (select b.name from baseline_activities ba join baselines b on b.id = ba.baseline_id and b.tenant_id = ba.tenant_id where ba.activity_id = a.id and ba.tenant_id = a.tenant_id order by b.frozen_at limit 1) as baseline,
        exists (select 1 from period_activity_snapshots s where s.activity_id = a.id and s.tenant_id = a.tenant_id) as reported,
        exists (select 1 from activity_allocations aa join progress_entries pe on pe.allocation_id = aa.allocation_id and pe.tenant_id = aa.tenant_id where aa.activity_id = a.id and aa.tenant_id = a.tenant_id) as progressed,
        (a.actual_start is not null or a.actual_finish is not null) as actual,
        exists (select 1 from observations o where o.activity_id = a.id and o.tenant_id = a.tenant_id) as observed,
        exists (select 1 from tasks t where t.entity_type = 'activity' and t.entity_id = a.id and t.tenant_id = a.tenant_id) as tasked,
        exists (select 1 from comments c where c.entity_type = 'activity' and c.entity_id = a.id and c.tenant_id = a.tenant_id) as commented
      from activities a
      where a.tenant_id = ${scope.ctx.tenantId} and a.project_id = ${scope.project!.id} and a.id = any(${uuidArray(ids)})
      order by a.wbs
    `);
    const word = (k: string, form: "one" | "many") => scope.label(k, form).toLowerCase();
    const out = new Map<string, string>();
    for (const r of res.rows as Record<string, unknown>[]) {
      const why = r.baseline
        ? `is in the ${word("baseline", "one")} "${r.baseline}"`
        : r.reported
          ? `is in the report of a closed ${word("period", "one")}`
          : r.progressed
            ? "has progress recorded on its linked work"
            : r.actual
              ? "has actual dates recorded"
              : r.observed
                ? `has ${word("observation", "many")}`
                : r.tasked
                  ? `has ${word("task", "many")}`
                  : r.commented
                    ? `has ${word("comment", "many")}`
                    : null;
      if (why) out.set(String(r.id), `${scope.label("activity", "one")} ${r.wbs} ${why}.`);
    }
    return out;
  }

  /** A created activity is used once something hangs on it (inUse), or activities were added under it or linked to it after the import. */
  async usage(scope: ImportScope, tx: Tx, records: BatchRecords): Promise<string | null> {
    if (!records.created.length) return null;
    const [used] = (await this.inUse(scope, tx, records.created)).values();
    if (used) return used;
    const ids = uuidArray(records.created);
    const batch = uuidArray([...records.created, ...records.updated.map((u) => u.id)]);
    const res = await tx.execute(sql`
      select a.wbs,
        (select c.wbs from activities c where c.parent_id = a.id and c.tenant_id = a.tenant_id and c.id <> all(${ids}) and c.created_at > a.created_at order by c.wbs limit 1) as child,
        (select s.wbs from activity_dependencies d join activities s on s.id = d.successor_id and s.tenant_id = d.tenant_id
          where d.predecessor_id = a.id and d.tenant_id = a.tenant_id and d.successor_id <> all(${batch}) order by s.wbs limit 1) as successor
      from activities a
      where a.tenant_id = ${scope.ctx.tenantId} and a.project_id = ${scope.project!.id} and a.id = any(${ids})
      order by a.wbs
    `);
    const A = scope.label("activity", "one");
    for (const r of res.rows as Record<string, unknown>[]) {
      if (r.child) return `${A} ${r.wbs} has ${scope.label("activity", "many").toLowerCase()} added under it after the import (${r.child}).`;
      if (r.successor) return `${A} ${r.successor} depends on ${A.toLowerCase()} ${r.wbs}, which this import added.`;
    }
    return null;
  }

  /** Removes activities, keeping each as it is with its links to work, its dependencies both ways and what sits under it. */
  async remove(scope: ImportScope, tx: Tx, ids: string[]): Promise<Map<string, Record<string, unknown>>> {
    const tenantId = scope.ctx.tenantId;
    const mine = and(eq(activities.tenantId, tenantId), eq(activities.projectId, scope.project!.id));
    const all = await tx.select().from(activities).where(mine);
    const wanted = new Set(ids);
    const deps = await tx
      .select()
      .from(activityDependencies)
      .where(and(eq(activityDependencies.tenantId, tenantId), sql`(${activityDependencies.predecessorId} = any(${uuidArray(ids)}) or ${activityDependencies.successorId} = any(${uuidArray(ids)}))`));
    const links = await tx.select().from(activityAllocations).where(and(eq(activityAllocations.tenantId, tenantId), sql`${activityAllocations.activityId} = any(${uuidArray(ids)})`));
    const group = <T,>(list: T[], keyOf: (x: T) => string | null) => {
      const m = new Map<string, T[]>();
      for (const x of list) {
        const k = keyOf(x);
        if (k) m.set(k, [...(m.get(k) ?? []), x]);
      }
      return m;
    };
    const children = group(all, (a) => a.parentId);
    const before = group(deps, (d) => d.successorId);
    const after = group(deps, (d) => d.predecessorId);
    const linked = group(links, (l) => l.activityId);
    const out = new Map(
      all
        .filter((a) => wanted.has(a.id))
        .map((a) => {
          const snapshot: RemovedActivity = {
            activity: { ...a, createdAt: a.createdAt.toISOString() },
            links: (linked.get(a.id) ?? []).map((l) => ({ allocationId: l.allocationId, weight: l.weight })),
            dependencies: [...(before.get(a.id) ?? []), ...(after.get(a.id) ?? [])].map(({ predecessorId, successorId, kind, lagDays }) => ({ predecessorId, successorId, kind, lagDays })),
            children: (children.get(a.id) ?? []).map((c) => c.id),
          };
          return [a.id, { ...snapshot }] as const;
        }),
    );
    // Links and dependencies go with the activities (on delete cascade).
    await tx.delete(activities).where(and(mine, sql`${activities.id} = any(${uuidArray(ids)})`));
    await this.rebuildOutline(tx, scope);
    return out;
  }

  /** Puts removed activities back as `remove` kept them: the same records, their links and dependencies, and what sat under them. */
  private async putBack(tx: Tx, scope: ImportScope, removed: RemovedActivity[]) {
    if (!removed.length) return;
    const tenantId = scope.ctx.tenantId;
    const projectId = scope.project!.id;
    for (let i = 0; i < removed.length; i += CHUNK) {
      await tx.insert(activities).values(removed.slice(i, i + CHUNK).map(({ activity: a }) => ({ ...a, createdAt: new Date(a.createdAt), tenantId, projectId })));
    }
    const all = new Set((await tx.select({ id: activities.id }).from(activities).where(and(eq(activities.tenantId, tenantId), eq(activities.projectId, projectId)))).map((a) => a.id));
    for (const r of removed) {
      const children = r.children.filter((c) => all.has(c));
      if (children.length) await tx.update(activities).set({ parentId: r.activity.id }).where(and(eq(activities.tenantId, tenantId), eq(activities.projectId, projectId), sql`${activities.id} = any(${uuidArray(children)})`));
    }
    const deps = removed.flatMap((r) => r.dependencies).filter((d) => all.has(d.predecessorId) && all.has(d.successorId));
    for (let i = 0; i < deps.length; i += CHUNK) await tx.insert(activityDependencies).values(deps.slice(i, i + CHUNK).map((d) => ({ ...d, tenantId }))).onConflictDoNothing();
    // Work unassigned since has no link to come back to.
    const own = new Set((await tx.select({ id: allocations.id }).from(allocations).where(and(eq(allocations.tenantId, tenantId), eq(allocations.projectId, projectId)))).map((a) => a.id));
    const links = removed.flatMap((r) => r.links.filter((l) => own.has(l.allocationId)).map((l) => ({ ...l, activityId: r.activity.id, tenantId })));
    for (let i = 0; i < links.length; i += CHUNK) await tx.insert(activityAllocations).values(links.slice(i, i + CHUNK));
  }

  async revert(scope: ImportScope, tx: Tx, records: BatchRecords): Promise<void> {
    const tenantId = scope.ctx.tenantId;
    const projectId = scope.project!.id;
    // First the activities themselves, so codes are free for the ones coming back and restored rows can name them.
    if (records.created.length) {
      // Links and dependencies go with the activities (on delete cascade).
      await tx.delete(activities).where(and(eq(activities.tenantId, tenantId), eq(activities.projectId, projectId), inArray(activities.id, records.created)));
    }
    await this.putBack(tx, scope, records.removed.map((r) => r.snapshot as unknown as RemovedActivity));
    for (const u of records.updated) {
      const set = this.columns(u.before);
      if (Object.keys(set).length) await tx.update(activities).set(set).where(and(eq(activities.id, u.id), eq(activities.tenantId, tenantId), eq(activities.projectId, projectId)));
    }
    await this.writeParents(tx, scope, records.updated.filter((u) => "parent" in u.before).map((u) => ({ id: u.id, parent: u.before.parent })));
    await this.writeDependencies(tx, scope, records.updated.filter((u) => "predecessors" in u.before).map((u) => ({ id: u.id, predecessors: u.before.predecessors })));
    // Links come back as they were, with their weights.
    await this.writeLinks(tx, scope, records.updated.filter((u) => "linkedWork" in u.before).map((u) => ({ id: u.id, linkedWork: u.before.linkedWork })));
    await this.rebuildOutline(tx, scope);
  }

  /**
   * Source fields in one form, so a file that writes them in another order is a skip; an Activity ID another
   * activity of the project already has, or another row gives, is an error (each is unique in the project).
   */
  private prepareSourceFields(scope: ImportScope, rows: (ValidatedRow & { row: Record<string, unknown> })[], existing: ExistingRecord[]) {
    const A = scope.label("activity", "one");
    const owner = new Map<string, string>();
    for (const e of existing) if (e.values.sourceActivityId) owner.set(String(e.values.sourceActivityId).toLowerCase(), String(e.values.wbs));
    // Rows take over the Activity IDs of the activities they are.
    const rowKeys = new Set(rows.map((r) => key(r.row.wbs)));
    for (const [id, wbs] of owner) if (rowKeys.has(key(wbs))) owner.delete(id);
    for (const r of rows) {
      if ("sourceFields" in r.row) {
        try {
          r.row.sourceFields = sourceFieldsText(r.row.sourceFields);
        } catch {
          r.issues.push({ field: "sourceFields", column: null, message: 'Source fields must be written as {"codes":{...},"udfs":{...}}, as schedule files give them.' });
        }
      }
      const id = text(r.row.sourceActivityId);
      if (!id) continue;
      const other = owner.get(id.toLowerCase());
      if (other !== undefined && key(other) !== key(r.row.wbs)) r.issues.push({ field: "sourceActivityId", column: null, message: `Activity ID ${id} is already used by ${A.toLowerCase()} ${other}.` });
      else owner.set(id.toLowerCase(), String(r.row.wbs));
    }
  }

  /** The activity columns of the fields in `values`. */
  private columns(values: Record<string, unknown>): Partial<typeof activities.$inferInsert> {
    const set: Record<string, unknown> = {};
    for (const [field, column] of Object.entries(COLUMNS)) if (field in values) set[column] = field === "name" ? String(values[field]) : text(values[field]);
    if ("costCurve" in set) set.costCurve = set.costCurve as CostCurve | null;
    if ("sourceFields" in values) {
      const t = sourceFieldsText(values.sourceFields);
      set.sourceFields = t ? (JSON.parse(t) as ActivitySourceFields) : null;
    }
    return set as Partial<typeof activities.$inferInsert>;
  }

  /** Replaces the predecessors of activities with the ones their text names (codes of the schedule's activities). */
  private async writeDependencies(tx: Tx, scope: ImportScope, list: { id: string; predecessors: unknown }[]) {
    if (!list.length) return;
    const tenantId = scope.ctx.tenantId;
    const all = await tx.select({ id: activities.id, wbs: activities.wbs }).from(activities).where(and(eq(activities.tenantId, tenantId), eq(activities.projectId, scope.project!.id)));
    const idOf = new Map(all.map((a) => [key(a.wbs), a.id]));
    // Only activities of the project.
    const own = new Set(all.map((a) => a.id));
    list = list.filter((l) => own.has(l.id));
    const ids = list.map((l) => l.id);
    for (let i = 0; i < ids.length; i += CHUNK) {
      await tx.delete(activityDependencies).where(and(eq(activityDependencies.tenantId, tenantId), inArray(activityDependencies.successorId, ids.slice(i, i + CHUNK))));
    }
    const deps = list.flatMap((l) =>
      predecessorsOf(l.predecessors).flatMap((p) => {
        const predecessorId = idOf.get(key(p.wbs));
        return predecessorId && predecessorId !== l.id ? [{ tenantId, predecessorId, successorId: l.id, kind: p.kind, lagDays: p.lagDays }] : [];
      }),
    );
    for (let i = 0; i < deps.length; i += CHUNK) await tx.insert(activityDependencies).values(deps.slice(i, i + CHUNK)).onConflictDoNothing();
  }

  /**
   * Sets the parents activities name (codes of the schedule's activities); rebuildOutline then follows them where
   * their own codes do not say otherwise. A parent that is not an activity of the project is none.
   */
  private async writeParents(tx: Tx, scope: ImportScope, list: { id: string; parent: unknown }[]) {
    if (!list.length) return;
    const tenantId = scope.ctx.tenantId;
    const projectId = scope.project!.id;
    const all = await tx.select({ id: activities.id, wbs: activities.wbs }).from(activities).where(and(eq(activities.tenantId, tenantId), eq(activities.projectId, projectId)));
    const idOf = new Map(all.map((a) => [key(a.wbs), a.id]));
    const own = new Set(all.map((a) => a.id));
    const rows = list.filter((l) => own.has(l.id)).map((l) => ({ id: l.id, parentId: (text(l.parent) && idOf.get(key(l.parent))) || null }));
    for (let i = 0; i < rows.length; i += CHUNK) {
      const values = sql.join(
        rows.slice(i, i + CHUNK).map((r) => sql`(${r.id}::uuid, ${r.parentId}::uuid)`),
        sql`, `,
      );
      await tx.execute(sql`
        update activities a set parent_id = v.parent_id
        from (values ${values}) as v(id, parent_id)
        where a.id = v.id and a.tenant_id = ${tenantId} and a.project_id = ${projectId}
      `);
    }
  }

  /** Replaces the links of activities with the given ones (allocation and weight), as `linkedWork` writes them. */
  private async writeLinks(tx: Tx, scope: ImportScope, list: { id: string; linkedWork: unknown }[]) {
    if (!list.length) return;
    const tenantId = scope.ctx.tenantId;
    // Only activities and allocations of the project.
    const own = await tx.select({ id: activities.id }).from(activities).where(and(eq(activities.tenantId, tenantId), eq(activities.projectId, scope.project!.id), inArray(activities.id, list.map((l) => l.id))));
    const ownIds = new Set(own.map((a) => a.id));
    list = list.filter((l) => ownIds.has(l.id));
    if (!list.length) return;
    const wanted = list.flatMap((l) => linkedWorkOf(l.linkedWork).map((w) => ({ activityId: l.id, allocationId: w.allocationId, weight: w.weight, tenantId })));
    const allocs = wanted.length
      ? new Set((await tx.select({ id: allocations.id }).from(allocations).where(and(eq(allocations.tenantId, tenantId), eq(allocations.projectId, scope.project!.id), inArray(allocations.id, [...new Set(wanted.map((w) => w.allocationId))])))).map((a) => a.id))
      : new Set<string>();
    await tx.delete(activityAllocations).where(and(eq(activityAllocations.tenantId, tenantId), inArray(activityAllocations.activityId, list.map((l) => l.id))));
    const rows = wanted.filter((w) => allocs.has(w.allocationId));
    for (let i = 0; i < rows.length; i += CHUNK) await tx.insert(activityAllocations).values(rows.slice(i, i + CHUNK));
  }

  /**
   * Works out the outline of the whole schedule again: each activity's parent is the one it names (stored by an import
   * with a Parent column, a P6 WBS node) unless its code says otherwise, else the activity with the longest code its
   * own code starts with ("1.2" for "1.2.3"), as outlineParents decides; an activity with activities under it is a
   * summary, summaries span the dates of their activities (deepest first), and activities sort in outline order:
   * each parent before its activities, brothers in order of their codes.
   */
  private async rebuildOutline(tx: Tx, scope: ImportScope) {
    const tenantId = scope.ctx.tenantId;
    const all = await tx
      .select({ id: activities.id, wbs: activities.wbs, sort: activities.sort, parentId: activities.parentId, isSummary: activities.isSummary, plannedStart: activities.plannedStart, plannedFinish: activities.plannedFinish })
      .from(activities)
      .where(and(eq(activities.tenantId, tenantId), eq(activities.projectId, scope.project!.id)));
    const byKey = new Map(all.map((a) => [key(a.wbs), a]));
    const wbsOf = new Map(all.map((a) => [a.id, a.wbs]));
    const { parents } = outlineParents(new Map(all.map((a) => [key(a.wbs), { wbs: a.wbs, parent: a.parentId ? (wbsOf.get(a.parentId) ?? null) : null }])));
    const next = new Map(all.map((a) => [a.id, { parentId: null as string | null, isSummary: false, start: a.plannedStart, finish: a.plannedFinish, sort: 0 }]));
    const children = new Map<string | null, string[]>();
    for (const a of all) {
      const p = parents.get(key(a.wbs));
      const parent = p ? byKey.get(p)! : null;
      if (parent) {
        next.get(a.id)!.parentId = parent.id;
        next.get(parent.id)!.isSummary = true;
      }
      children.set(parent?.id ?? null, [...(children.get(parent?.id ?? null) ?? []), a.id]);
    }
    // Outline order, kept in sort for the screens and reports that order by it.
    let sort = 0;
    const place = (parentId: string | null) => {
      for (const id of (children.get(parentId) ?? []).sort((x, y) => compareWbs(wbsOf.get(x)!, wbsOf.get(y)!))) {
        next.get(id)!.sort = ++sort;
        place(id);
      }
    };
    place(null);
    const depths = outlineDepths(parents);
    const depth = (wbs: string) => depths.get(key(wbs))!;
    for (const a of all.filter((x) => children.has(x.id)).sort((x, y) => depth(y.wbs) - depth(x.wbs))) {
      const kids = children.get(a.id)!.map((c) => next.get(c)!);
      const n = next.get(a.id)!;
      n.start = kids.map((k) => k.start).filter((x): x is string => !!x).sort()[0] ?? null;
      n.finish = kids.map((k) => k.finish).filter((x): x is string => !!x).sort().at(-1) ?? null;
    }
    const changed = all.filter((a) => {
      const n = next.get(a.id)!;
      return n.parentId !== a.parentId || n.isSummary !== a.isSummary || n.start !== a.plannedStart || n.finish !== a.plannedFinish || n.sort !== a.sort;
    });
    for (let i = 0; i < changed.length; i += CHUNK) {
      const values = sql.join(
        changed.slice(i, i + CHUNK).map((a) => {
          const n = next.get(a.id)!;
          return sql`(${a.id}::uuid, ${n.parentId}::uuid, ${n.isSummary}::boolean, ${n.start}::date, ${n.finish}::date, ${n.sort}::integer)`;
        }),
        sql`, `,
      );
      await tx.execute(sql`
        update activities a set parent_id = v.parent_id, is_summary = v.is_summary, planned_start = v.planned_start, planned_finish = v.planned_finish, sort = v.sort
        from (values ${values}) as v(id, parent_id, is_summary, planned_start, planned_finish, sort)
        where a.id = v.id and a.tenant_id = ${tenantId} and a.project_id = ${scope.project!.id}
      `);
    }
  }
}
