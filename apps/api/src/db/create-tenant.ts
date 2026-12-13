/**
 * Onboards a new customer company: the tenant, its system roles, its own party and its first admin (the director).
 * There is no sign-up screen yet (shortcut 68), so this is how a company gets its account.
 *
 *   npm run tenant:create -- --code cognecto --name "Cognecto" \
 *     --admin-name "Asha Verma" --admin-email asha@cognecto.in --admin-phone "98450 12345"
 *
 * The admin signs in with a one-time code sent to the phone. Set ADMIN_PASSWORD (at least 8 characters) in the
 * environment to also give them email and password sign-in; it is read from the environment, never from the command
 * line, so it stays out of shell history. Runs against the same database as the API (repo-root .env, else local).
 */
import { parseArgs } from "node:util";
import bcrypt from "bcryptjs";
import { eq } from "drizzle-orm";
import { normalizePhone } from "@pmis/shared";
import { connectDb, DATABASE_URL, isLocalDatabase } from "./client";
import * as s from "./schema";
import { newId } from "../common/tree";
import { systemRoleRows } from "../roles/access";

const USAGE = 'Usage: npm run tenant:create -- --code <code> --name "<company>" --admin-name "<name>" --admin-email <email> --admin-phone <phone>';

function input() {
  const { values } = parseArgs({
    options: {
      code: { type: "string" },
      name: { type: "string" },
      "admin-name": { type: "string" },
      "admin-email": { type: "string" },
      "admin-phone": { type: "string" },
    },
  });
  const code = values.code?.trim().toLowerCase();
  const name = values.name?.trim();
  const adminName = values["admin-name"]?.trim();
  const adminEmail = values["admin-email"]?.trim().toLowerCase();
  const rawPhone = values["admin-phone"]?.trim();
  if (!code || !name || !adminName || !adminEmail || !rawPhone) throw new Error(USAGE);
  if (!/^[a-z][a-z0-9-]{1,39}$/.test(code)) throw new Error("--code: 2 to 40 lowercase letters, digits or dashes, starting with a letter");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(adminEmail)) throw new Error(`--admin-email: "${adminEmail}" is not an email address`);
  const adminPhone = normalizePhone(rawPhone);
  if (!adminPhone) throw new Error(`--admin-phone: "${rawPhone}" is not a phone number (an Indian mobile, or +<country><number>)`);
  const password = process.env.ADMIN_PASSWORD;
  if (password !== undefined && password.length < 8) throw new Error("ADMIN_PASSWORD must have at least 8 characters");
  return { code, name, adminName, adminEmail, adminPhone, password };
}

async function main() {
  const args = input();
  const { db, pool } = await connectDb();
  try {
    const taken = await db.select({ id: s.tenants.id }).from(s.tenants).where(eq(s.tenants.code, args.code));
    if (taken.length) throw new Error(`A company with code "${args.code}" already exists`);
    const passwordHash = args.password ? await bcrypt.hash(args.password, 10) : null;

    await db.transaction(async (tx) => {
      const tenantId = newId();
      const partyId = newId();
      const identityId = newId();
      await tx.insert(s.tenants).values({ id: tenantId, code: args.code, name: args.name });
      await tx.insert(s.roles).values(systemRoleRows(tenantId));
      await tx.insert(s.parties).values({ id: partyId, tenantId, name: args.name, roles: ["own"] });
      await tx.insert(s.identities).values({
        id: identityId,
        homeTenantId: tenantId,
        email: args.adminEmail,
        phone: args.adminPhone,
        name: args.adminName,
        passwordHash,
      });
      await tx.insert(s.memberships).values({ tenantId, identityId, partyId, role: "admin" });
    });

    const where = isLocalDatabase() ? "local database" : new URL(DATABASE_URL).host;
    console.log(`Created company "${args.name}" (${args.code}) on ${where}.`);
    console.log(`Admin ${args.adminName} signs in by phone ${args.adminPhone}${passwordHash ? ` or with ${args.adminEmail} and the password` : ""}.`);
  } finally {
    await pool.end();
  }
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
