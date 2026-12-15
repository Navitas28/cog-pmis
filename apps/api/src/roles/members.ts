import { ConflictException } from "@nestjs/common";
import { sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { auditLog } from "../db/schema";

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

export interface NewMember {
  name: string;
  /** Lower case. */
  email: string;
  /** E.164 (normalizePhone in @pmis/shared). */
  phone: string;
  /** Key of a role of the tenant. */
  role: string;
  projectIds: string[];
  /** Only admins sign in with a password (ADR 0016); null for everyone else. */
  passwordHash?: string | null;
}

/** Who adds the person, for the audit log: a signed-in admin from the app, or the command line. */
export interface MemberAuthor {
  actorId: string | null;
  source: string;
}

/**
 * Adds a person to a tenant (shortcut 68): an identity in the tenant, a membership of the own company with the role,
 * the projects they work on, and an audit entry. Refuses an email or phone the tenant already has. The caller checks
 * that the role and the projects are the tenant's and that whoever adds the person may give them; this is the part
 * Company settings, Users and `npm run user:create` share, so both make the same person.
 */
export async function insertMember(tx: Tx, tenantId: string, input: NewMember, author: MemberAuthor): Promise<string> {
  const taken = await tx.execute(sql`
    select i.name, i.email, i.phone, m.active from identities i left join memberships m on m.identity_id = i.id and m.tenant_id = i.home_tenant_id
    where i.home_tenant_id = ${tenantId} and (i.email = ${input.email} or i.phone = ${input.phone})
  `);
  for (const t of taken.rows as { name: string; email: string; phone: string | null; active: boolean | null }[]) {
    const what = t.phone === input.phone ? "phone number" : "email";
    throw new ConflictException(t.active === false ? `${t.name} already has this ${what} and is inactive. Reactivate them instead.` : `${t.name} already has this ${what}.`);
  }
  const party = await tx.execute(sql`select id from parties where tenant_id = ${tenantId} and 'own' = any(roles) order by created_at limit 1`);
  const partyId = (party.rows[0] as { id: string } | undefined)?.id ?? null;
  const identity = await tx.execute(sql`
    insert into identities (home_tenant_id, email, phone, name, password_hash)
    values (${tenantId}, ${input.email}, ${input.phone}, ${input.name}, ${input.passwordHash ?? null}) returning id
  `);
  const identityId = (identity.rows[0] as { id: string }).id;
  const membership = await tx.execute(sql`
    insert into memberships (tenant_id, identity_id, party_id, role) values (${tenantId}, ${identityId}, ${partyId}, ${input.role}) returning id
  `);
  const id = (membership.rows[0] as { id: string }).id;
  const projectIds = [...new Set(input.projectIds)];
  for (const projectId of projectIds) {
    await tx.execute(sql`insert into project_members (project_id, membership_id, tenant_id) values (${projectId}, ${id}, ${tenantId})`);
  }
  await tx.insert(auditLog).values({
    tenantId,
    actorId: author.actorId,
    action: "add_member",
    entityType: "membership",
    entityId: id,
    after: { name: input.name, email: input.email, phone: input.phone, role: input.role, projectIds },
    source: author.source,
  });
  return id;
}
