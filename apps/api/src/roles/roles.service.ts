import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import {
  type Access,
  accessBeyond,
  ADMIN_ROLE,
  isWithin,
  type MemberInput,
  MODULES,
  normalizePermissions,
  type Permissions,
  type RoleInput,
  roleKeyFrom,
  SENSITIVITY_TAGS,
  type SensitivityTag,
} from "@pmis/shared";
import { sql } from "drizzle-orm";
import type { Tx } from "../approvals/approval-registry";
import { AuditService } from "../common/audit.service";
import { InjectDb, type Db } from "../common/db.module";
import { isUuid } from "../common/ids";
import type { RequestContext } from "../common/request-context";
import { accessOf, loadAccess } from "./access";

export interface RoleView {
  key: string;
  /** Null for system roles: their label names them. */
  name: string | null;
  description: string | null;
  system: boolean;
  /** The admin role cannot change: it always has every permission. */
  locked: boolean;
  allProjects: boolean;
  permissions: Permissions;
  fields: SensitivityTag[];
  memberCount: number;
}

export interface MemberView {
  id: string;
  identityId: string;
  name: string;
  email: string;
  /** E.164; they sign in with a one-time code sent to it (ADR 0016). */
  phone: string | null;
  role: string;
  active: boolean;
  projectCount: number;
  /** The projects they are a member of. A role that sees every project needs none. */
  projectIds: string[];
}

const toView = (r: Record<string, unknown>): RoleView => {
  const access: Access = accessOf({
    key: String(r.key),
    name: (r.name as string) ?? null,
    system: Boolean(r.system),
    allProjects: Boolean(r.all_projects),
    permissions: (r.permissions as Permissions) ?? {},
    fields: (r.fields as SensitivityTag[]) ?? [],
  });
  return {
    key: access.role.key,
    name: access.role.name,
    description: (r.description as string) ?? null,
    system: access.role.system,
    locked: access.role.key === ADMIN_ROLE,
    allProjects: access.allProjects,
    permissions: access.permissions,
    fields: access.fields,
    memberCount: Number(r.member_count ?? 0),
  };
};

/**
 * Roles as tenant data (domain model 5, ADR 0019): admins create and edit roles and assign them to members.
 * System roles cannot be deleted, and the admin role cannot change. Every change is audited and applies to the
 * next request of everyone with the role, since the guard loads the role per request.
 */
@Injectable()
export class RolesService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly audit: AuditService,
  ) {}

  async list(ctx: RequestContext): Promise<RoleView[]> {
    const res = await this.db.execute(sql`
      select r.*, (select count(*) from memberships m where m.tenant_id = r.tenant_id and m.role = r.key and m.active)::int as member_count
      from roles r where r.tenant_id = ${ctx.tenantId}
      order by r.system desc, case r.key when 'admin' then 0 when 'project_manager' then 1 when 'site_engineer' then 2 else 3 end, lower(coalesce(r.name, r.key))
    `);
    return (res.rows as Record<string, unknown>[]).map(toView);
  }

  async get(ctx: RequestContext, key: string, tx: Tx | Db = this.db): Promise<RoleView> {
    const res = await tx.execute(sql`
      select r.*, (select count(*) from memberships m where m.tenant_id = r.tenant_id and m.role = r.key and m.active)::int as member_count
      from roles r where r.tenant_id = ${ctx.tenantId} and r.key = ${key}
    `);
    const row = res.rows[0] as Record<string, unknown> | undefined;
    if (!row) throw new NotFoundException("Role not found");
    return toView(row);
  }

  async create(ctx: RequestContext, input: RoleInput): Promise<RoleView> {
    const key = await this.db.transaction(async (tx) => {
      await this.lockTenant(tx, ctx.tenantId);
      await this.refuseDuplicateName(tx, ctx.tenantId, input.name, null);
      const caller = await this.callerAccess(tx, ctx);
      this.refuseBeyond(caller, this.values(input), "create a role with it");
      const taken = new Set(((await tx.execute(sql`select key from roles where tenant_id = ${ctx.tenantId}`)).rows as { key: string }[]).map((r) => r.key));
      const base = roleKeyFrom(input.name);
      let key = base;
      for (let n = 2; taken.has(key); n++) key = `${base}_${n}`;
      const values = this.values(input);
      await tx.execute(sql`
        insert into roles (tenant_id, key, name, description, system, all_projects, permissions, fields, updated_by)
        values (${ctx.tenantId}, ${key}, ${input.name}, ${input.description || null}, false, ${values.allProjects}, ${JSON.stringify(values.permissions)}::jsonb, ${JSON.stringify(values.fields)}::jsonb, ${ctx.identityId})
      `);
      await this.audit.record(ctx, { action: "create_role", entityType: "role", after: { key, ...values, name: input.name } }, tx);
      return key;
    });
    return this.get(ctx, key);
  }

  /** Replaces a role's permissions. A system role keeps its key and its name (its label); the admin role cannot change. */
  async update(ctx: RequestContext, key: string, input: RoleInput): Promise<RoleView> {
    await this.db.transaction(async (tx) => {
      await this.lockTenant(tx, ctx.tenantId);
      const before = await this.get(ctx, key, tx);
      if (before.locked) throw new ConflictException("The admin role always has every permission, so it cannot change. Create a role for narrower access.");
      const caller = await this.callerAccess(tx, ctx);
      this.refuseBeyond(caller, before, "change this role");
      if (!before.system) await this.refuseDuplicateName(tx, ctx.tenantId, input.name, key);
      const values = this.values(input);
      this.refuseBeyond(caller, values, "give it to this role");
      await tx.execute(sql`
        update roles set name = ${before.system ? null : input.name}, description = ${input.description || null}, all_projects = ${values.allProjects},
          permissions = ${JSON.stringify(values.permissions)}::jsonb, fields = ${JSON.stringify(values.fields)}::jsonb, updated_by = ${ctx.identityId}, updated_at = now()
        where tenant_id = ${ctx.tenantId} and key = ${key}
      `);
      await this.audit.record(ctx, { action: "update_role", entityType: "role", before, after: { key, ...values, name: before.system ? null : input.name } }, tx);
    });
    return this.get(ctx, key);
  }

  /** Deletes a custom role nobody has and nothing refers to. */
  async remove(ctx: RequestContext, key: string) {
    await this.db.transaction(async (tx) => {
      await this.lockTenant(tx, ctx.tenantId);
      const role = await this.get(ctx, key, tx);
      if (role.system) throw new ConflictException("System roles cannot be deleted.");
      this.refuseBeyond(await this.callerAccess(tx, ctx), role, "delete this role");
      const members = await tx.execute(sql`select 1 from memberships where tenant_id = ${ctx.tenantId} and role = ${key} limit 1`);
      if (members.rows.length) throw new ConflictException("People have this role. Give them another role first.");
      const workflows = await tx.execute(sql`
        select 1 from approval_workflows w, jsonb_array_elements(w.steps) s
        where w.tenant_id = ${ctx.tenantId} and s -> 'approver' ->> 'kind' = 'role' and s -> 'approver' ->> 'role' = ${key} limit 1
      `);
      if (workflows.rows.length) throw new ConflictException("An approval workflow names this role. Change the workflow first.");
      const history = await tx.execute(sql`select 1 from approval_steps where tenant_id = ${ctx.tenantId} and approver_role = ${key} limit 1`);
      if (history.rows.length) throw new ConflictException("Approvals were routed to this role, so it stays for their history. Take its permissions away instead.");
      await tx.execute(sql`delete from roles where tenant_id = ${ctx.tenantId} and key = ${key}`);
      await this.audit.record(ctx, { action: "delete_role", entityType: "role", before: role }, tx);
    });
  }

  // ---------- Members ----------

  async members(ctx: RequestContext, tx: Tx | Db = this.db): Promise<MemberView[]> {
    const res = await tx.execute(sql`
      select m.id, i.id as identity_id, i.name, i.email, i.phone, m.role, m.active,
             coalesce((select array_agg(pm.project_id::text order by pm.project_id) from project_members pm where pm.membership_id = m.id and pm.tenant_id = m.tenant_id), '{}') as project_ids
      from memberships m join identities i on i.id = m.identity_id
      where m.tenant_id = ${ctx.tenantId}
      order by m.active desc, lower(i.name)
    `);
    return (res.rows as Record<string, unknown>[]).map((r) => {
      const projectIds = r.project_ids as string[];
      return {
        id: String(r.id),
        identityId: String(r.identity_id),
        name: String(r.name),
        email: String(r.email),
        phone: (r.phone as string) ?? null,
        role: String(r.role),
        active: Boolean(r.active),
        projectCount: projectIds.length,
        projectIds,
      };
    });
  }

  private async member(ctx: RequestContext, membershipId: string): Promise<MemberView> {
    const m = (await this.members(ctx)).find((x) => x.id === membershipId);
    if (!m) throw new NotFoundException("Member not found");
    return m;
  }

  /**
   * Adds a person (shortcut 68): an identity in this tenant, a membership of the own company with a role, and the
   * projects they work on. They sign in with a one-time code sent to the phone (ADR 0016). The role follows the same
   * rules as assigning one: within the caller's own access, and the admin role only from an admin.
   */
  async addMember(ctx: RequestContext, input: MemberInput): Promise<MemberView> {
    const membershipId = await this.db.transaction(async (tx) => {
      await this.lockTenant(tx, ctx.tenantId);
      const caller = await this.callerAccess(tx, ctx);
      const role = await this.assignableRole(tx, ctx, caller, input.role);
      const taken = await tx.execute(sql`
        select i.name, i.email, i.phone, m.active from identities i left join memberships m on m.identity_id = i.id and m.tenant_id = i.home_tenant_id
        where i.home_tenant_id = ${ctx.tenantId} and (i.email = ${input.email} or i.phone = ${input.phone})
      `);
      for (const t of taken.rows as { name: string; email: string; phone: string | null; active: boolean | null }[]) {
        const what = t.phone === input.phone ? "phone number" : "email";
        throw new ConflictException(t.active === false ? `${t.name} already has this ${what} and is inactive. Reactivate them instead.` : `${t.name} already has this ${what}.`);
      }
      await this.refuseHiddenProjects(tx, ctx, caller, input.projectIds);
      const party = await tx.execute(sql`select id from parties where tenant_id = ${ctx.tenantId} and 'own' = any(roles) order by created_at limit 1`);
      const partyId = (party.rows[0] as { id: string } | undefined)?.id ?? null;
      const identity = await tx.execute(sql`
        insert into identities (home_tenant_id, email, phone, name) values (${ctx.tenantId}, ${input.email}, ${input.phone}, ${input.name}) returning id
      `);
      const identityId = (identity.rows[0] as { id: string }).id;
      const membership = await tx.execute(sql`
        insert into memberships (tenant_id, identity_id, party_id, role) values (${ctx.tenantId}, ${identityId}, ${partyId}, ${role.key}) returning id
      `);
      const id = (membership.rows[0] as { id: string }).id;
      for (const projectId of new Set(input.projectIds)) {
        await tx.execute(sql`insert into project_members (project_id, membership_id, tenant_id) values (${projectId}, ${id}, ${ctx.tenantId})`);
      }
      await this.audit.record(
        ctx,
        { action: "add_member", entityType: "membership", entityId: id, after: { name: input.name, email: input.email, phone: input.phone, role: role.key, projectIds: [...new Set(input.projectIds)] } },
        tx,
      );
      return id;
    });
    return this.member(ctx, membershipId);
  }

  /**
   * Sets the projects a member works on. Only projects the caller can open change: a member keeps the projects the
   * caller cannot see. Members whose role is above the caller's are left alone, as for their role.
   */
  async setMemberProjects(ctx: RequestContext, membershipId: string, projectIds: string[]): Promise<MemberView> {
    if (!isUuid(membershipId)) throw new NotFoundException("Member not found");
    await this.db.transaction(async (tx) => {
      await this.lockTenant(tx, ctx.tenantId);
      const m = await this.lockedMember(tx, ctx, membershipId);
      const caller = await this.callerAccess(tx, ctx);
      this.refuseBeyond(caller, await this.get(ctx, m.role, tx), "change the projects of this person");
      const wanted = [...new Set(projectIds)];
      await this.refuseHiddenProjects(tx, ctx, caller, wanted);
      const visible = caller.allProjects ? sql`true` : sql`exists (select 1 from project_members mine where mine.project_id = pm.project_id and mine.membership_id = ${ctx.membershipId} and mine.tenant_id = ${ctx.tenantId})`;
      const before = ((await tx.execute(sql`select project_id from project_members pm where pm.membership_id = ${membershipId} and pm.tenant_id = ${ctx.tenantId} and ${visible}`)).rows as { project_id: string }[]).map((r) => r.project_id);
      const removed = before.filter((p) => !wanted.includes(p));
      const added = wanted.filter((p) => !before.includes(p));
      if (!removed.length && !added.length) return;
      if (removed.length) {
        await tx.execute(sql`delete from project_members where membership_id = ${membershipId} and tenant_id = ${ctx.tenantId} and project_id in (${sql.join(removed.map((p) => sql`${p}`), sql`, `)})`);
      }
      for (const projectId of added) await tx.execute(sql`insert into project_members (project_id, membership_id, tenant_id) values (${projectId}, ${membershipId}, ${ctx.tenantId})`);
      await this.audit.record(ctx, { action: "set_member_projects", entityType: "membership", entityId: membershipId, before: { projectIds: before }, after: { added, removed } }, tx);
    });
    return this.member(ctx, membershipId);
  }

  /**
   * Deactivates or reactivates a member. A deactivated member is refused on their next request and gets no new
   * approval tasks; their history stays. Nobody deactivates themselves, and the tenant keeps at least one active admin.
   */
  async setMemberActive(ctx: RequestContext, membershipId: string, active: boolean): Promise<MemberView> {
    if (!isUuid(membershipId)) throw new NotFoundException("Member not found");
    await this.db.transaction(async (tx) => {
      await this.lockTenant(tx, ctx.tenantId);
      const m = await this.lockedMember(tx, ctx, membershipId);
      if (m.id === ctx.membershipId) throw new ForbiddenException("Nobody deactivates themselves. Ask another person who manages users.");
      const caller = await this.callerAccess(tx, ctx);
      if (m.role === ADMIN_ROLE && caller.role.key !== ADMIN_ROLE) throw new ForbiddenException("Only an admin can deactivate or reactivate an admin.");
      this.refuseBeyond(caller, await this.get(ctx, m.role, tx), active ? "reactivate this person" : "deactivate this person");
      if (m.active === active) return;
      if (!active && m.role === ADMIN_ROLE) await this.refuseLastAdmin(tx, ctx.tenantId, "Make someone else an admin before deactivating this one.");
      await tx.execute(sql`update memberships set active = ${active} where id = ${membershipId} and tenant_id = ${ctx.tenantId}`);
      await this.audit.record(ctx, { action: active ? "reactivate_member" : "deactivate_member", entityType: "membership", entityId: membershipId, before: { active: m.active }, after: { active } }, tx);
    });
    return this.member(ctx, membershipId);
  }

  /** Gives a member another role. The tenant always keeps at least one active admin. */
  async setMemberRole(ctx: RequestContext, membershipId: string, role: string): Promise<MemberView> {
    if (!isUuid(membershipId)) throw new NotFoundException("Member not found");
    await this.db.transaction(async (tx) => {
      await this.lockTenant(tx, ctx.tenantId);
      const m = await this.lockedMember(tx, ctx, membershipId);
      if (m.id === ctx.membershipId) throw new ForbiddenException("Nobody changes their own role. Ask another person who manages users.");
      const caller = await this.callerAccess(tx, ctx);
      if (m.role === ADMIN_ROLE && role !== ADMIN_ROLE && caller.role.key !== ADMIN_ROLE) throw new ForbiddenException("Only an admin can change the role of an admin.");
      await this.assignableRole(tx, ctx, caller, role);
      this.refuseBeyond(caller, await this.get(ctx, m.role, tx), "change the role of this person");
      if (m.role === role) return;
      if (m.role === ADMIN_ROLE && m.active) await this.refuseLastAdmin(tx, ctx.tenantId, "This is the only admin. Make someone else an admin first.");
      await tx.execute(sql`update memberships set role = ${role} where id = ${membershipId} and tenant_id = ${ctx.tenantId}`);
      await this.audit.record(ctx, { action: "set_member_role", entityType: "membership", entityId: membershipId, before: { role: m.role }, after: { role } }, tx);
    });
    return this.member(ctx, membershipId);
  }

  // ---------- internals ----------

  private async lockedMember(tx: Tx, ctx: RequestContext, membershipId: string) {
    const res = await tx.execute(sql`select id, role, active from memberships where id = ${membershipId} and tenant_id = ${ctx.tenantId}`);
    const m = res.rows[0] as { id: string; role: string; active: boolean } | undefined;
    if (!m) throw new NotFoundException("Member not found");
    return m;
  }

  /** A role of the tenant the caller may hand out: within their own access, and the admin role only from an admin. */
  private async assignableRole(tx: Tx, ctx: RequestContext, caller: Access, key: string): Promise<RoleView> {
    const exists = await tx.execute(sql`select 1 from roles where tenant_id = ${ctx.tenantId} and key = ${key}`);
    if (!exists.rows.length) throw new BadRequestException("That role does not exist");
    if (key === ADMIN_ROLE && caller.role.key !== ADMIN_ROLE) throw new ForbiddenException("Only an admin can make someone an admin.");
    const role = await this.get(ctx, key, tx);
    this.refuseBeyond(caller, role, "give this role");
    return role;
  }

  /** Refuses projects that are not the tenant's, or that the caller cannot open themselves. */
  private async refuseHiddenProjects(tx: Tx, ctx: RequestContext, caller: Access, projectIds: string[]) {
    if (!projectIds.length) return;
    const ids = sql.join([...new Set(projectIds)].map((p) => sql`${p}`), sql`, `);
    const visible = caller.allProjects ? sql`true` : sql`exists (select 1 from project_members pm where pm.project_id = p.id and pm.membership_id = ${ctx.membershipId} and pm.tenant_id = ${ctx.tenantId})`;
    const res = await tx.execute(sql`select count(*)::int as n from projects p where p.tenant_id = ${ctx.tenantId} and p.id in (${ids}) and ${visible}`);
    if (Number((res.rows[0] as { n: number }).n) !== new Set(projectIds).size) throw new BadRequestException("One of the projects does not exist, or you are not a member of it");
  }

  private async refuseLastAdmin(tx: Tx, tenantId: string, message: string) {
    const admins = await tx.execute(sql`select count(*)::int as n from memberships where tenant_id = ${tenantId} and role = ${ADMIN_ROLE} and active`);
    if (Number((admins.rows[0] as { n: number }).n) <= 1) throw new ConflictException(message);
  }

  private values(input: RoleInput) {
    return {
      allProjects: input.allProjects,
      permissions: normalizePermissions(input.permissions),
      fields: SENSITIVITY_TAGS.filter((t) => input.fields.includes(t)),
    };
  }

  /**
   * The caller's access as it is now, read inside the locked transaction: role changes are serialised per tenant, so
   * a concurrent change to the caller's own role cannot slip past the checks below.
   */
  private async callerAccess(tx: Tx, ctx: RequestContext): Promise<Access> {
    const access = await loadAccess(tx, ctx.tenantId, ctx.membershipId);
    if (!access) throw new ForbiddenException("Your membership is no longer active");
    return access;
  }

  /**
   * Refuses a role that grants more than the caller has (ADR 0019): someone who manages roles may only create, edit,
   * delete or assign roles within their own access, so nobody can raise themselves or anyone else above their own role.
   */
  private refuseBeyond(caller: Access, role: Pick<Access, "allProjects" | "permissions" | "fields">, what: string) {
    const excess = accessBeyond(caller, role);
    if (isWithin(excess)) return;
    const parts = [
      ...MODULES.flatMap((m) => {
        const actions = excess.actions.filter((x) => x.module === m.key).map((x) => x.action);
        return actions.length ? [`${actions.join(", ")} on ${m.key}`] : [];
      }),
      ...(excess.allProjects ? ["every project"] : []),
      ...excess.fields.map((t) => `the ${t} amounts`),
    ];
    throw new ForbiddenException(`Your own role does not have ${parts.join("; ")}, so you cannot ${what}.`);
  }

  /**
   * Role changes and member role changes are serialised per tenant, so the last-admin check cannot race. "No key
   * update" so the lock does not wait for the company's other writes (see the settings service's lockTenant).
   */
  private async lockTenant(tx: Tx, tenantId: string) {
    await tx.execute(sql`select id from tenants where id = ${tenantId} for no key update`);
  }

  private async refuseDuplicateName(tx: Tx, tenantId: string, name: string, except: string | null) {
    const res = await tx.execute(sql`select 1 from roles where tenant_id = ${tenantId} and lower(name) = lower(${name.trim()}) ${except ? sql`and key <> ${except}` : sql``}`);
    if (res.rows.length) throw new ConflictException("A role with this name exists already");
  }
}
