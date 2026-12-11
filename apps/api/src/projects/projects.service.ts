import { Injectable } from "@nestjs/common";
import { sql } from "drizzle-orm";
import { InjectDb, type Db } from "../common/db.module";
import type { RequestContext } from "../common/request-context";

export interface ProjectSummary {
  id: string;
  code: string;
  name: string;
  vertical: string;
  city: string | null;
  status: string;
  startDate: string | null;
  endDate: string | null;
  customerName: string | null;
  groupName: string | null;
  locationCount: number;
  boqValue: string;
  allocatedValue: string;
  achievedValue: string;
  progressPercent: number;
}

@Injectable()
export class ProjectsService {
  constructor(@InjectDb() private readonly db: Db) {}

  /**
   * Projects visible to the caller with headline figures.
   * Progress is value-weighted: achieved allocated value / total allocated value (domain model 8.4).
   */
  async list(ctx: RequestContext): Promise<ProjectSummary[]> {
    const memberFilter =
      ctx.role === "admin" ? sql`true` : sql`exists (select 1 from project_members pm where pm.project_id = p.id and pm.membership_id = ${ctx.membershipId})`;
    const res = await this.db.execute(sql`
      with alloc as (
        select a.project_id, a.id, a.quantity, coalesce(b.rate, 0) as rate,
               least(coalesce((select sum(pe.quantity) from progress_entries pe where pe.allocation_id = a.id), 0), a.quantity) as done
        from allocations a join boq_items b on b.id = a.boq_item_id
        where a.tenant_id = ${ctx.tenantId}
      )
      select p.id, p.code, p.name, p.vertical, p.city, p.status, p.start_date, p.end_date,
             c.name as customer_name, g.name as group_name,
             (select count(*) from location_nodes n where n.project_id = p.id)::int as location_count,
             coalesce((select sum(b.quantity * b.rate) from boq_items b where b.project_id = p.id and b.is_leaf), 0)::text as boq_value,
             coalesce((select sum(quantity * rate) from alloc where alloc.project_id = p.id), 0)::text as allocated_value,
             coalesce((select sum(done * rate) from alloc where alloc.project_id = p.id), 0)::text as achieved_value
      from projects p
      left join parties c on c.id = p.customer_party_id
      left join portfolio_groups g on g.id = p.portfolio_group_id
      where p.tenant_id = ${ctx.tenantId} and ${memberFilter}
      order by p.created_at
    `);
    return res.rows.map((r: Record<string, unknown>) => {
      const allocated = Number(r.allocated_value);
      const achieved = Number(r.achieved_value);
      return {
        id: String(r.id),
        code: String(r.code),
        name: String(r.name),
        vertical: String(r.vertical),
        city: (r.city as string) ?? null,
        status: String(r.status),
        startDate: (r.start_date as string) ?? null,
        endDate: (r.end_date as string) ?? null,
        customerName: (r.customer_name as string) ?? null,
        groupName: (r.group_name as string) ?? null,
        locationCount: Number(r.location_count),
        boqValue: String(r.boq_value),
        allocatedValue: String(r.allocated_value),
        achievedValue: String(r.achieved_value),
        progressPercent: allocated > 0 ? Math.round((achieved / allocated) * 1000) / 10 : 0,
      };
    });
  }
}
