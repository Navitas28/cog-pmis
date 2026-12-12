import { sql } from "drizzle-orm";
import type { Db } from "../db/client";

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

export interface AiEstimate {
  observationId: string;
  /** Percent of the allocation the AI sees as done. */
  percent: number;
  confidence: number;
  capturedAt: string;
}

/**
 * An observation is out of date when the site has recorded work dated after the day it was captured (in the
 * project's timezone), or when a newer observation of the same work exists (unless that one was rejected). Same work
 * is the same allocation; for an observation of an activity alone, a newer one of that activity alone. Two
 * observations that each give a percent of their chainage range are of the same work only where the ranges overlap,
 * so stretches of one long allocation can be reviewed one by one (ADR 0006 revision 2). Likewise later site work
 * outdates a range observation only when it overlaps the range or has no range.
 * Out-of-date observations are not the AI estimate and cannot be accepted: accepting one would undo later work.
 * Use with the observation aliased as `o`.
 */
export const outdatedByProgress = sql`exists (
  select 1 from progress_entries pe join projects p on p.id = o.project_id and p.tenant_id = o.tenant_id
  where pe.allocation_id = o.allocation_id and pe.tenant_id = o.tenant_id
    and pe.work_date > (o.captured_at at time zone p.timezone)::date
    and (not o.percent_of_range or pe.from_chainage is null or (pe.from_chainage < o.to_chainage and pe.to_chainage > o.from_chainage))
)`;
export const outdatedByNewer = sql`exists (
  select 1 from observations n
  where n.tenant_id = o.tenant_id and n.id <> o.id and n.status <> 'rejected' and n.captured_at > o.captured_at
    and (n.allocation_id = o.allocation_id or (o.allocation_id is null and n.allocation_id is null and n.activity_id = o.activity_id))
    and not (o.percent_of_range and n.percent_of_range and (n.to_chainage <= o.from_chainage or n.from_chainage >= o.to_chainage))
)`;

/**
 * The AI estimate per allocation: its latest shown or accepted observation by capture time (domain model 22.3).
 * Low-confidence observations wait in the review queue and are not an estimate until accepted; an estimate that
 * site progress has since overtaken is dropped, so it never raises a false variance. An observation that gives a
 * percent of its chainage range says nothing about the rest of the allocation, so it is not an estimate of it.
 */
export async function latestAiEstimates(db: Db | Tx, tenantId: string, projectId: string): Promise<Map<string, AiEstimate>> {
  const res = await db.execute(sql`
    select * from (
      select distinct on (o.allocation_id) o.allocation_id, o.id, o.estimated_percent, o.confidence, o.captured_at, o.tenant_id, o.project_id, o.percent_of_range, o.from_chainage, o.to_chainage
      from observations o
      where o.project_id = ${projectId} and o.tenant_id = ${tenantId} and o.allocation_id is not null and not o.percent_of_range and o.status in ('shown', 'accepted')
      order by o.allocation_id, o.captured_at desc, o.created_at desc
    ) o
    where not ${outdatedByProgress}
  `);
  return new Map(
    (res.rows as Record<string, unknown>[]).map((r) => [
      String(r.allocation_id),
      { observationId: String(r.id), percent: Number(r.estimated_percent), confidence: Number(r.confidence), capturedAt: new Date(r.captured_at as string).toISOString() },
    ]),
  );
}
