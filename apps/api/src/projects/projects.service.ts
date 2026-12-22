import { ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { ARCHIVED_PROJECT_STATUS, getPack, gstinProblemOf, inSentence, type VerticalKey, withLabels } from "@pmis/shared";
import { and, eq, sql } from "drizzle-orm";
import { AuditService } from "../common/audit.service";
import { InjectDb, type Db } from "../common/db.module";
import { projectLabels, tenantLabels } from "../common/labels";
import type { RequestContext } from "../common/request-context";
import { childPath, newId } from "../common/tree";
import { alignments, contracts, locationNodes, parties, portfolioGroups, projectMembers, projects } from "../db/schema";
import { projectAlignment } from "../spatial/project-alignment";
import { ProjectAccessService } from "./project-access.service";

/**
 * How a table that points at a party reads in the message that refuses its removal: the label key of what the row is,
 * so the company's own words are used. A table not listed reads as "other records".
 */
const PARTY_USES: Record<string, string> = {
  contracts: "contract",
  projects: "project",
  vendor_orders: "vendor_order",
  vendor_invoices: "vendor_invoice",
  vendor_proposals: "vendor_proposal",
  vendor_payments: "vendor_payment",
};

/** Why a project code cannot be used again: another project has it, or an archived one keeps it reserved. */
export function projectCodeTaken(code: string, status: string, projectLabel: string) {
  return status === ARCHIVED_PROJECT_STATUS ? `${projectLabel} code "${code}" is kept by an archived ${inSentence(projectLabel)}` : `${projectLabel} code "${code}" is already used`;
}

export interface CreateProjectInput {
  code: string;
  name: string;
  vertical: VerticalKey;
  customerPartyId?: string;
  newCustomerName?: string;
  portfolioGroupId?: string | null;
  city?: string;
  startDate?: string;
  endDate?: string;
  /** Road projects: total length in metres, used to create the alignment and the first package. */
  lengthM?: number;
}

/** The customer to set on a project: an existing party, or a new one by name. Exactly one of the two. */
export type SetCustomerInput = { customerPartyId: string; newCustomerName?: undefined } | { newCustomerName: string; customerPartyId?: undefined };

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
  /** Where to pin the project on a map: a point on the site, else the middle of the alignment. [lon, lat]. */
  position: [number, number] | null;
}

@Injectable()
export class ProjectsService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly audit: AuditService,
    private readonly access: ProjectAccessService,
  ) {}

  /**
   * Creates a project with its upstream (customer) contract and adds the creator as a member.
   * Road projects also get an alignment and a first package covering the full length.
   */
  async create(ctx: RequestContext, input: CreateProjectInput) {
    const pack = getPack(input.vertical);
    const exists = await this.db.query.projects.findFirst({ where: and(eq(projects.tenantId, ctx.tenantId), eq(projects.code, input.code)) });
    if (exists) throw new ConflictException(projectCodeTaken(input.code, exists.status, "Project"));
    if (input.customerPartyId) {
      const party = await this.db.query.parties.findFirst({ where: and(eq(parties.id, input.customerPartyId), eq(parties.tenantId, ctx.tenantId)) });
      if (!party) throw new NotFoundException("Customer not found");
    }
    if (input.portfolioGroupId) {
      const g = await this.db.query.portfolioGroups.findFirst({ where: and(eq(portfolioGroups.id, input.portfolioGroupId), eq(portfolioGroups.tenantId, ctx.tenantId)) });
      if (!g) throw new NotFoundException("Region not found");
    }

    try {
      return await this.createInTx(ctx, input, pack);
    } catch (e) {
      // Two requests with the same new code can both pass the check above; the unique index decides.
      if (String((e as { cause?: unknown })?.cause ?? e).includes("projects_tenant_code")) throw new ConflictException(`Project code "${input.code}" is already used`);
      throw e;
    }
  }

  private createInTx(ctx: RequestContext, input: CreateProjectInput, pack: ReturnType<typeof getPack>) {
    return this.db.transaction(async (tx) => {
      let customerId = input.customerPartyId ?? null;
      if (!customerId && input.newCustomerName) {
        customerId = newId();
        await tx.insert(parties).values({ id: customerId, tenantId: ctx.tenantId, name: input.newCustomerName.trim(), roles: ["customer"] });
      }
      const projectId = newId();
      const [project] = await tx
        .insert(projects)
        .values({
          id: projectId,
          tenantId: ctx.tenantId,
          code: input.code.trim(),
          name: input.name.trim(),
          vertical: input.vertical,
          packVersion: pack.version,
          customerPartyId: customerId,
          portfolioGroupId: input.portfolioGroupId ?? null,
          city: input.city?.trim() || null,
          startDate: input.startDate ?? null,
          endDate: input.endDate ?? null,
        })
        .returning();
      if (ctx.membershipId) await tx.insert(projectMembers).values({ projectId, membershipId: ctx.membershipId, tenantId: ctx.tenantId });
      await tx.insert(contracts).values({
        tenantId: ctx.tenantId,
        projectId,
        partyId: customerId,
        direction: "upstream",
        code: `${input.code.trim()}-MAIN`,
        name: "Main contract",
      });
      // A linear project created with its length gets the alignment and a first top-level location over all of it.
      if (pack.nodeTypes.some((t) => t.linear) && input.lengthM) {
        const { label } = await projectLabels(tx, ctx.tenantId, projectId);
        const root = pack.nodeTypes.find((t) => t.key === pack.rootNodeType)!;
        const alignmentId = newId();
        await tx.insert(alignments).values({ id: alignmentId, tenantId: ctx.tenantId, projectId, name: "Centreline", endChainage: String(input.lengthM) });
        const rootId = newId();
        await tx.insert(locationNodes).values({
          id: rootId,
          tenantId: ctx.tenantId,
          projectId,
          nodeType: pack.rootNodeType,
          code: `${root.codePrefix}1`,
          name: `${label(root.key)} 1`,
          path: childPath(null, rootId),
          alignmentId,
          fromChainage: "0",
          toChainage: String(input.lengthM),
          side: "both",
        });
      }
      await this.audit.record(ctx, { action: "create", entityType: "project", entityId: projectId, after: project }, tx);
      return project!;
    });
  }

  /**
   * Sets or changes the project's customer: the party of its upstream contracts, the one running bills go to, and the
   * project's own customer. Closes the contract_no_customer gap. Once a bill went to a customer, the customer stays:
   * the claim is a record. Audited on the project.
   */
  async setCustomer(ctx: RequestContext, projectId: string, input: SetCustomerInput) {
    const project = await this.access.get(ctx, projectId);
    if (input.customerPartyId) {
      const party = await this.db.query.parties.findFirst({ where: and(eq(parties.id, input.customerPartyId), eq(parties.tenantId, ctx.tenantId)) });
      if (!party) throw new NotFoundException("Customer not found");
    }
    const { label } = await projectLabels(this.db, ctx.tenantId, projectId);
    return this.db.transaction(async (tx) => {
      // Locks the contracts, as creating a bill does, so a bill cannot go out to the old customer meanwhile.
      await tx.execute(sql`select id from contracts where project_id = ${projectId} and tenant_id = ${ctx.tenantId} and direction = 'upstream' for update`);
      // A bill sent to another customer than the one asked for (a new customer is another one by definition).
      const keep = input.customerPartyId ? sql`and c.party_id <> ${input.customerPartyId}` : sql``;
      const billed = await tx.execute(sql`
        select p.name from running_bills b
        join contracts c on c.id = b.contract_id and c.tenant_id = b.tenant_id
        join parties p on p.id = c.party_id and p.tenant_id = c.tenant_id
        where c.project_id = ${projectId} and c.tenant_id = ${ctx.tenantId} and c.direction = 'upstream' and b.status in ('claimed', 'certified') ${keep}
        limit 1
      `);
      const sentTo = (billed.rows[0] as { name: string } | undefined)?.name;
      if (sentTo) throw new ConflictException(withLabels(`{running_bill:many} already went to ${sentTo}, so the {customer} cannot change.`, label));
      let customerId: string;
      if (input.newCustomerName !== undefined) {
        customerId = newId();
        await tx.insert(parties).values({ id: customerId, tenantId: ctx.tenantId, name: input.newCustomerName.trim(), roles: ["customer"] });
      } else customerId = input.customerPartyId;
      await tx.update(contracts).set({ partyId: customerId }).where(and(eq(contracts.projectId, projectId), eq(contracts.tenantId, ctx.tenantId), eq(contracts.direction, "upstream")));
      await tx.update(projects).set({ customerPartyId: customerId }).where(and(eq(projects.id, projectId), eq(projects.tenantId, ctx.tenantId)));
      await this.audit.record(ctx, { action: "set_customer", entityType: "project", entityId: projectId, before: { customerPartyId: project.customerPartyId }, after: { customerPartyId: customerId } }, tx);
      const [party] = await tx.select({ name: parties.name }).from(parties).where(and(eq(parties.id, customerId), eq(parties.tenantId, ctx.tenantId)));
      return { customerPartyId: customerId, customerName: party!.name };
    });
  }

  /** People who can own work on a project: its members and those whose role sees every project. */
  async members(ctx: RequestContext, projectId: string) {
    const res = await this.db.execute(sql`
      select distinct i.id, i.name, m.role, r.name as role_name
      from memberships m join identities i on i.id = m.identity_id join roles r on r.tenant_id = m.tenant_id and r.key = m.role
      where m.tenant_id = ${ctx.tenantId} and m.active
        and (r.all_projects or exists (select 1 from project_members pm where pm.project_id = ${projectId} and pm.membership_id = m.id and pm.tenant_id = ${ctx.tenantId}))
      order by i.name
    `);
    return (res.rows as Record<string, unknown>[]).map((r) => ({ id: String(r.id), name: String(r.name), role: String(r.role), roleName: (r.role_name as string) ?? null }));
  }

  async parties(ctx: RequestContext, role?: string) {
    const rows = await this.db.query.parties.findMany({ where: eq(parties.tenantId, ctx.tenantId), orderBy: (p, { asc }) => asc(p.name) });
    return rows
      .filter((p) => !role || p.roles.includes(role))
      .map((p) => ({
        id: p.id,
        name: p.name,
        roles: p.roles,
        taxId: p.taxId,
        legalName: p.legalName,
        tradeName: p.tradeName,
        address: p.address,
        state: p.state,
        gstStatus: p.gstStatus,
        // What the lookup found wrong with the GSTIN, or what its check digit shows without a lookup (ADR 0035).
        gstProblem: p.gstProblem ?? gstinProblemOf(p.taxId),
      }));
  }

  /**
   * Removes a party nobody uses (ADR 0035): refused for the company's own party and for a party named anywhere
   * else (a contract, a project's customer, an order, a person who works for it), saying where. Audited.
   */
  async removeParty(ctx: RequestContext, id: string) {
    await this.db.transaction(async (tx) => {
      const party = await tx.query.parties.findFirst({ where: and(eq(parties.id, id), eq(parties.tenantId, ctx.tenantId)) });
      if (!party) throw new NotFoundException("Party not found");
      const { label } = await tenantLabels(tx, ctx.tenantId);
      if (party.roles.includes("own")) throw new ConflictException(`${party.name} is your own company and cannot be removed.`);
      const refs = await tx.execute(sql`
        select c.conrelid::regclass::text as tbl, a.attname as col,
          exists (select 1 from pg_attribute t where t.attrelid = c.conrelid and t.attname = 'tenant_id' and not t.attisdropped) as has_tenant
        from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
        where c.contype = 'f' and c.confrelid = 'parties'::regclass
      `);
      const where: string[] = [];
      for (const r of refs.rows as { tbl: string; col: string; has_tenant: boolean }[]) {
        // Table and column names come from the catalogue, never from the request; every table that has a tenant is searched within this one.
        const inTenant = r.has_tenant ? sql`and tenant_id = ${ctx.tenantId}` : sql``;
        const hit = await tx.execute(sql`select 1 from ${sql.raw(r.tbl)} where ${sql.raw(`"${r.col}"`)} = ${id} ${inTenant} limit 1`);
        if (!hit.rows.length) continue;
        const table = r.tbl.replace(/"/g, "");
        if (table === "memberships") where.push("people who work for it");
        else if (PARTY_USES[table]) where.push(`a ${label(PARTY_USES[table]!, "one").toLowerCase()}`);
        else where.push("other records");
      }
      if (where.length) throw new ConflictException(`${party.name} is used by ${[...new Set(where)].join(", ")}, so it cannot be removed. Remove or change those first.`);
      await tx.delete(parties).where(and(eq(parties.id, id), eq(parties.tenantId, ctx.tenantId)));
      await this.audit.record(ctx, { action: "delete_party", entityType: "party", entityId: id, before: party }, tx);
    });
  }

  async portfolioGroups(ctx: RequestContext) {
    const res = await this.db.execute(sql`
      select g.id, g.name, g.parent_id, nlevel(g.path) - 1 as depth,
             (select string_agg(a.name, ' > ' order by nlevel(a.path)) from portfolio_groups a where g.path <@ a.path and a.tenant_id = g.tenant_id) as full_name
      from portfolio_groups g where g.tenant_id = ${ctx.tenantId} order by full_name
    `);
    return res.rows.map((r: Record<string, unknown>) => ({ id: String(r.id), name: String(r.name), parentId: (r.parent_id as string) ?? null, depth: Number(r.depth), fullName: String(r.full_name) }));
  }

  /**
   * Projects visible to the caller with headline figures, archived projects left out (domain model 20.5): the
   * portfolio, its counts and every project picker read this list.
   * Progress is value-weighted: achieved allocated value / total allocated value (domain model 8.4).
   */
  async list(ctx: RequestContext): Promise<ProjectSummary[]> {
    const memberFilter =
      ctx.access.allProjects ? sql`true` : sql`exists (select 1 from project_members pm where pm.project_id = p.id and pm.membership_id = ${ctx.membershipId} and pm.tenant_id = ${ctx.tenantId})`;
    const res = await this.db.execute(sql`
      with done as (
        select pe.allocation_id, sum(pe.quantity) as quantity from progress_entries pe where pe.tenant_id = ${ctx.tenantId} group by pe.allocation_id
      ),
      -- Allocated and achieved value per project, summed in one pass over the tenant's allocations.
      alloc as (
        select a.project_id, sum(a.quantity * coalesce(b.rate, 0)) as allocated, sum(least(coalesce(d.quantity, 0), a.quantity) * coalesce(b.rate, 0)) as achieved
        from allocations a join boq_items b on b.id = a.boq_item_id and b.tenant_id = a.tenant_id
        left join done d on d.allocation_id = a.id
        where a.tenant_id = ${ctx.tenantId}
        group by a.project_id
      )
      select p.id, p.code, p.name, p.vertical, p.city, p.status, p.start_date, p.end_date,
             c.name as customer_name, g.name as group_name,
             (select count(*) from location_nodes n where n.project_id = p.id and n.tenant_id = p.tenant_id)::int as location_count,
             coalesce((select sum(b.quantity * b.rate) from boq_items b where b.project_id = p.id and b.tenant_id = p.tenant_id and b.is_leaf), 0)::text as boq_value,
             coalesce(alloc.allocated, 0)::text as allocated_value,
             coalesce(alloc.achieved, 0)::text as achieved_value,
             ST_AsGeoJSON(coalesce(
               ST_PointOnSurface(p.geom),
               (select ST_LineInterpolatePoint(a.geom, 0.5) from ${projectAlignment(sql`p.id`, sql`p.tenant_id`)} a where GeometryType(a.geom) = 'LINESTRING')
             ), 6) as position
      from projects p
      left join parties c on c.id = p.customer_party_id and c.tenant_id = p.tenant_id
      left join portfolio_groups g on g.id = p.portfolio_group_id and g.tenant_id = p.tenant_id
      left join alloc on alloc.project_id = p.id
      where p.tenant_id = ${ctx.tenantId} and p.status <> ${ARCHIVED_PROJECT_STATUS} and ${memberFilter}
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
        position: r.position ? (JSON.parse(String(r.position)).coordinates as [number, number]) : null,
      };
    });
  }
}
