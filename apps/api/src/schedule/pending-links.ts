import { sql } from "drizzle-orm";
import type { AuditService } from "../common/audit.service";
import type { RequestContext } from "../common/request-context";
import { activityAllocations } from "../db/schema";
import type { Label, Tx } from "../imports/adapter";
import { ActivityLinks } from "./activity-links";
import { uuidArray } from "../imports/sql";
import { itemsText } from "./activity-rows";

/** The audit action of links made by `linkPendingActivities`; an import revert reads it to tell them from links made later. */
export const AUTO_LINK_ACTION = "auto_link";

/**
 * Pending linked work (plan C6): an activity that is not a summary, names its work by location or BOQ items
 * (`link_location`, `link_items`) and is linked to no allocation yet, because no quantity was assigned there when the
 * names were written. `activity` is the SQL alias of the activities table in the query.
 */
export const pendingLinkedWork = (activity: string) => {
  const a = sql.raw(activity);
  return sql`(not ${a}.is_summary and (${a}.link_location is not null or ${a}.link_items is not null)
    and not exists (select 1 from activity_allocations aa where aa.activity_id = ${a}.id and aa.tenant_id = ${a}.tenant_id))`;
};

/**
 * An import batch that built a schedule from the BOQ (ADR 0050): the only activity tables the API makes itself outside
 * a project import. `batch` is the SQL alias of import_batches.
 */
export const boqScheduleBatch = (batch: string) => {
  const b = sql.raw(batch);
  return sql`(${b}.entity = 'activity' and ${b}.reader = 'table_json' and ${b}.parent_import_id is null)`;
};

/**
 * Links the project's pending activities to the new allocations their location and items resolve to, the way the
 * activity import resolves them (ActivityLinks), with the default weight of 1. Runs in the transaction that created the
 * allocations, so both commit together. Each linked activity gets one audit entry ("auto_link"), with the import batch
 * when an import made the allocations, so reverting that batch can tell these links from links made since.
 * An activity built from the BOQ stands for its whole item, so it also takes work assigned after its first link, as
 * long as its links are still all of the item's: links someone chose by hand are never added to (ADR 0050).
 * Other activities that already have links, summaries, and names that resolve to none of the new allocations stay as
 * they are.
 */
export async function linkPendingActivities(
  tx: Tx,
  input: { ctx: RequestContext; projectId: string; allocationIds: readonly string[]; label: Label; audit: AuditService; importBatchId?: string },
): Promise<{ activityId: string; allocationId: string }[]> {
  const { ctx, projectId } = input;
  const tenantId = ctx.tenantId;
  if (!input.allocationIds.length) return [];
  const pending = (
    await tx.execute(sql`
      select a.id, a.link_location, a.link_items from activities a
      where a.tenant_id = ${tenantId} and a.project_id = ${projectId} and ${pendingLinkedWork("a")}
      order by a.sort, a.wbs
    `)
  ).rows as { id: string; link_location: string | null; link_items: string | null }[];
  const following = (
    await tx.execute(sql`
      select a.id, a.link_location, a.link_items,
             (select json_agg(json_build_object('allocationId', aa.allocation_id, 'weight', aa.weight::float8)) from activity_allocations aa where aa.activity_id = a.id and aa.tenant_id = a.tenant_id) as links
      from activities a
      where a.tenant_id = ${tenantId} and a.project_id = ${projectId} and not a.is_summary and a.link_items is not null
        and exists (
          select 1 from activity_allocations aa
          join allocations o on o.id = aa.allocation_id and o.tenant_id = aa.tenant_id
          join allocations n on n.boq_item_id = o.boq_item_id and n.tenant_id = o.tenant_id
          where aa.activity_id = a.id and aa.tenant_id = a.tenant_id and n.id = any(${uuidArray([...input.allocationIds])})
        )
        and exists (
          select 1 from import_batch_rows r join import_batches b on b.id = r.batch_id and b.tenant_id = r.tenant_id
          where r.record_id = a.id and r.tenant_id = a.tenant_id and r.action = 'create' and b.status = 'committed' and ${boqScheduleBatch("b")}
        )
      order by a.sort, a.wbs
    `)
  ).rows as { id: string; link_location: string | null; link_items: string | null; links: { allocationId: string; weight: number }[] }[];
  if (!pending.length && !following.length) return [];

  // Loads only this project's locations, items and allocations, so nothing of another project or tenant can match.
  const links = await ActivityLinks.load(tx, tenantId, projectId, input.label);
  const created = new Set(input.allocationIds);
  const byActivity = new Map<string, string[]>();
  const before = new Map(following.map((a) => [a.id, a.links]));
  for (const a of [...pending, ...following]) {
    // The texts as the activity import reads them (activity-rows.ts).
    const location = a.link_location?.trim() || null;
    const codes = itemsText(a.link_items)?.split(", ") ?? [];
    if (!location && !codes.length) continue;
    const res = links.resolve(location, codes);
    if ("error" in res) continue;
    const ids = res.allocationIds.filter((id) => created.has(id));
    const own = before.get(a.id);
    if (own) {
      const others = res.allocationIds.filter((id) => !created.has(id));
      const linked = new Set(own.map((l) => l.allocationId));
      // A weight that is not the default was set by hand.
      if (linked.size !== others.length || !others.every((id) => linked.has(id)) || own.some((l) => l.weight !== 1)) continue;
    }
    if (ids.length) byActivity.set(a.id, ids);
  }
  const rows = [...byActivity].flatMap(([activityId, ids]) => ids.map((allocationId) => ({ activityId, allocationId })));
  if (!rows.length) return [];

  await tx.insert(activityAllocations).values(rows.map((r) => ({ ...r, tenantId })));
  for (const [activityId, ids] of byActivity) {
    const old = before.get(activityId) ?? [];
    const after = { links: [...old, ...ids.map((allocationId) => ({ allocationId, weight: 1 }))], ...(input.importBatchId ? { importBatchId: input.importBatchId } : {}) };
    await input.audit.record(ctx, { action: AUTO_LINK_ACTION, entityType: "activity", entityId: activityId, before: { links: old }, after }, tx);
  }
  return rows;
}
