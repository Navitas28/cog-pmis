/**
 * What `npm run tenant:create` and `npm run user:create` do, apart from reading the command line and printing.
 * Kept apart from the scripts so tests can run them on the test database.
 */
import { parseArgs } from "node:util";
import bcrypt from "bcryptjs";
import { and, eq, inArray, ne, sql } from "drizzle-orm";
import { ADMIN_ROLE, memberInput, normalizePhone } from "@pmis/shared";
import type { Db } from "./client";
import * as s from "./schema";
import { newId } from "../common/tree";
import { systemRoleRows } from "../roles/access";
import { insertMember } from "../roles/members";

export const TENANT_USAGE =
  'Usage: npm run tenant:create -- --code <code> --name "<company>" --admin-name "<name>" --admin-email <email> --admin-phone <phone> [--test]';
export const USER_USAGE =
  'Usage: npm run user:create -- --company <code> --role <role key> --name "<name>" --email <email> --phone <phone> [--project <project code>]...';

/** Only admins sign in with a password (ADR 0016); it comes from the environment, never the command line. */
function passwordFrom(env: NodeJS.ProcessEnv): string | undefined {
  const password = env.ADMIN_PASSWORD;
  if (password !== undefined && password.length < 8) throw new Error("ADMIN_PASSWORD must have at least 8 characters");
  return password;
}

export interface TenantInput {
  code: string;
  name: string;
  adminName: string;
  adminEmail: string;
  adminPhone: string;
  /** A test company: every user in it sees the Help module (ADR 0028). Never a customer company. */
  test: boolean;
  password?: string;
}

export function tenantInput(args: string[], env: NodeJS.ProcessEnv = process.env): TenantInput {
  const { values } = parseArgs({
    args,
    options: {
      code: { type: "string" },
      name: { type: "string" },
      "admin-name": { type: "string" },
      "admin-email": { type: "string" },
      "admin-phone": { type: "string" },
      test: { type: "boolean", default: false },
    },
  });
  const code = values.code?.trim().toLowerCase();
  const name = values.name?.trim();
  const adminName = values["admin-name"]?.trim();
  const adminEmail = values["admin-email"]?.trim().toLowerCase();
  const rawPhone = values["admin-phone"]?.trim();
  if (!code || !name || !adminName || !adminEmail || !rawPhone) throw new Error(TENANT_USAGE);
  if (!/^[a-z][a-z0-9-]{1,39}$/.test(code)) throw new Error("--code: 2 to 40 lowercase letters, digits or dashes, starting with a letter");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(adminEmail)) throw new Error(`--admin-email: "${adminEmail}" is not an email address`);
  const adminPhone = normalizePhone(rawPhone);
  if (!adminPhone) throw new Error(`--admin-phone: "${rawPhone}" is not a phone number (an Indian mobile, or +<country><number>)`);
  return { code, name, adminName, adminEmail, adminPhone, test: values.test ?? false, password: passwordFrom(env) };
}

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/**
 * Refuses a phone that a person of another company already has. Sign-in by phone finds people by phone across
 * companies and asks whoever holds the phone to choose one (ADR 0016), so a made-up or mistyped number that is a real
 * person's would show that person this company, let them sign in to it, and add a question to their own sign-in.
 * Only for the command line, which makes people without the company's admin checking who they are; Company settings,
 * Users keeps the per-company rule of insertMember.
 */
async function refusePhoneOfAnotherCompany(tx: Tx, option: string, phone: string, tenantId: string | null) {
  const [other] = await tx
    .select({ name: s.identities.name, company: s.tenants.name, code: s.tenants.code })
    .from(s.identities)
    .innerJoin(s.tenants, eq(s.tenants.id, s.identities.homeTenantId))
    .where(tenantId ? and(eq(s.identities.phone, phone), ne(s.identities.homeTenantId, tenantId)) : eq(s.identities.phone, phone))
    .orderBy(s.tenants.code)
    .limit(1);
  if (other) {
    throw new Error(
      `${option}: ${phone} already belongs to ${other.name} in company "${other.company}" (${other.code}). ` +
        "Sign-in by phone would then ask that person to choose a company, and let them into this one. Use the person's own phone number.",
    );
  }
}

/** Creates a company: the tenant, its system roles, its own party and its first admin. */
export async function createTenant(db: Db, input: TenantInput): Promise<{ tenantId: string; withPassword: boolean }> {
  const taken = await db.select({ id: s.tenants.id }).from(s.tenants).where(eq(s.tenants.code, input.code));
  if (taken.length) throw new Error(`A company with code "${input.code}" already exists`);
  const passwordHash = input.password ? await bcrypt.hash(input.password, 10) : null;
  const tenantId = newId();
  await db.transaction(async (tx) => {
    await refusePhoneOfAnotherCompany(tx, "--admin-phone", input.adminPhone, null);
    const partyId = newId();
    const identityId = newId();
    await tx.insert(s.tenants).values({ id: tenantId, code: input.code, name: input.name, test: input.test });
    await tx.insert(s.roles).values(systemRoleRows(tenantId));
    await tx.insert(s.parties).values({ id: partyId, tenantId, name: input.name, roles: ["own"] });
    await tx.insert(s.identities).values({
      id: identityId,
      homeTenantId: tenantId,
      email: input.adminEmail,
      phone: input.adminPhone,
      name: input.adminName,
      passwordHash,
    });
    await tx.insert(s.memberships).values({ tenantId, identityId, partyId, role: ADMIN_ROLE });
  });
  return { tenantId, withPassword: passwordHash !== null };
}

export interface UserInput {
  company: string;
  role: string;
  name: string;
  email: string;
  phone: string;
  /** Project codes of the company. */
  projects: string[];
  password?: string;
}

export function userInput(args: string[], env: NodeJS.ProcessEnv = process.env): UserInput {
  const { values } = parseArgs({
    args,
    options: {
      company: { type: "string" },
      role: { type: "string" },
      name: { type: "string" },
      email: { type: "string" },
      phone: { type: "string" },
      project: { type: "string", multiple: true, default: [] },
    },
  });
  const company = values.company?.trim().toLowerCase();
  const role = values.role?.trim();
  if (!company || !role || !values.name?.trim() || !values.email?.trim() || !values.phone?.trim()) throw new Error(USER_USAGE);
  // The rules of Company settings, Users, so the command line makes the same people as the app.
  const person = memberInput.pick({ name: true, email: true, phone: true }).safeParse({ name: values.name, email: values.email, phone: values.phone });
  if (!person.success) {
    const [issue] = person.error.issues;
    throw new Error(issue ? `--${String(issue.path[0])}: ${issue.message}` : USER_USAGE);
  }
  const projects = [...new Set((values.project ?? []).map((p) => p.trim()).filter(Boolean))];
  const password = passwordFrom(env);
  if (password !== undefined && role !== ADMIN_ROLE) throw new Error("ADMIN_PASSWORD is only for --role admin: only admins sign in with a password. Unset it for other roles.");
  return { company, role, ...person.data, projects, password };
}

export interface CreatedUser {
  membershipId: string;
  tenantName: string;
  test: boolean;
  allProjects: boolean;
  withPassword: boolean;
}

/**
 * Adds a person to an existing company, as an admin does under Company settings, Users, and also refuses a phone a
 * person of another company has.
 */
export async function createUser(db: Db, input: UserInput): Promise<CreatedUser> {
  const [tenant] = await db.select({ id: s.tenants.id, name: s.tenants.name, test: s.tenants.test }).from(s.tenants).where(eq(s.tenants.code, input.company));
  if (!tenant) throw new Error(`--company: there is no company with code "${input.company}"`);
  const passwordHash = input.password ? await bcrypt.hash(input.password, 10) : null;
  return db.transaction(async (tx) => {
    // Serialised with role changes in the app (RolesService.lockTenant).
    await tx.execute(sql`select id from tenants where id = ${tenant.id} for no key update`);
    const roles = await tx.select({ key: s.roles.key, allProjects: s.roles.allProjects }).from(s.roles).where(eq(s.roles.tenantId, tenant.id)).orderBy(s.roles.key);
    const role = roles.find((r) => r.key === input.role);
    if (!role) throw new Error(`--role: "${input.role}" is not a role of ${tenant.name}. Its roles: ${roles.map((r) => r.key).join(", ")}`);
    await refusePhoneOfAnotherCompany(tx, "--phone", input.phone, tenant.id);
    const allProjects = role.key === ADMIN_ROLE || role.allProjects;
    if (allProjects && input.projects.length) throw new Error(`--project: the ${role.key} role sees every project, so it needs no --project`);
    const found = input.projects.length
      ? await tx.select({ id: s.projects.id, code: s.projects.code }).from(s.projects).where(and(eq(s.projects.tenantId, tenant.id), inArray(s.projects.code, input.projects)))
      : [];
    const missing = input.projects.filter((code) => !found.some((p) => p.code === code));
    if (missing.length) {
      const all = await tx.select({ code: s.projects.code }).from(s.projects).where(eq(s.projects.tenantId, tenant.id)).orderBy(s.projects.code);
      const known = all.length ? `Its projects: ${all.map((p) => p.code).join(", ")}` : "It has no projects yet";
      throw new Error(`--project: ${tenant.name} has no project ${missing.map((c) => `"${c}"`).join(", ")}. ${known}`);
    }
    const membershipId = await insertMember(
      tx,
      tenant.id,
      { name: input.name, email: input.email, phone: input.phone, role: role.key, projectIds: found.map((p) => p.id), passwordHash },
      { actorId: null, source: "system" },
    );
    return { membershipId, tenantName: tenant.name, test: tenant.test, allProjects, withPassword: passwordHash !== null };
  });
}
