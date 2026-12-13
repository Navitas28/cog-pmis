import { sql } from "drizzle-orm";
import type { AuditService } from "../common/audit.service";
import type { RequestContext } from "../common/request-context";
import { activityAllocations } from "../db/schema";
import type { Label, Tx } from "../imports/adapter";
import { ActivityLinks } from "./activity-links";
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
 * Links the project's pending activities to the new allocations their location and items resolve to, the way the
 * activity import resolves them (ActivityLinks), with the default weight of 1. Runs in the transaction that created the
 * allocations, so both commit together. Each linked activity gets one audit entry ("auto_link"), with the import batch
 * when an import made the allocations, so reverting that batch can tell these links from links made since.
 * Activities that already have links, summaries, and names that resolve to none of the new allocations stay as they are.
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
  if (!pending.length) return [];

  // Loads only this project's locations, items and allocations, so nothing of another project or tenant can match.
  const links = await ActivityLinks.load(tx, tenantId, projectId, input.label);
  const created = new Set(input.allocationIds);
  const byActivity = new Map<string, string[]>();
  for (const a of pending) {
    // The texts as the activity import reads them (activity-rows.ts).
    const location = a.link_location?.trim() || null;
    const codes = itemsText(a.link_items)?.split(", ") ?? [];
    if (!location && !codes.length) continue;
    const res = links.resolve(location, codes);
    if ("error" in res) continue;
    const ids = res.allocationIds.filter((id) => created.has(id));
    if (ids.length) byActivity.set(a.id, ids);
  }
  const rows = [...byActivity].flatMap(([activityId, ids]) => ids.map((allocationId) => ({ activityId, allocationId })));
  if (!rows.length) return [];

  await tx.insert(activityAllocations).values(rows.map((r) => ({ ...r, tenantId })));
  for (const [activityId, ids] of byActivity) {
    const after = { links: ids.map((allocationId) => ({ allocationId, weight: 1 })), ...(input.importBatchId ? { importBatchId: input.importBatchId } : {}) };
    await input.audit.record(ctx, { action: AUTO_LINK_ACTION, entityType: "activity", entityId: activityId, before: { links: [] }, after }, tx);
  }
  return rows;
}
