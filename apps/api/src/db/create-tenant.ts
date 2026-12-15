/**
 * Onboards a new customer company: the tenant, its system roles, its own party and its first admin (the director).
 * There is no sign-up screen yet (shortcut 68), so this is how a company gets its account.
 *
 *   npm run tenant:create -- --code cognecto --name "Cognecto" \
 *     --admin-name "Asha Verma" --admin-email asha@cognecto.in --admin-phone "98450 12345"
 *
 * --test marks a test company, for testers rather than customers: every user in it sees the Help module (ADR 0028).
 * This is the only way to set the mark; the API never does.
 *
 * The admin signs in with a one-time code sent to the phone. Set ADMIN_PASSWORD (at least 8 characters) in the
 * environment to also give them email and password sign-in; it is read from the environment, never from the command
 * line, so it stays out of shell history. Runs against the same database as the API (repo-root .env, else local).
 */
import { connectDb, DATABASE_URL, isLocalDatabase } from "./client";
import { createTenant, tenantInput } from "./onboarding";

async function main() {
  const args = tenantInput(process.argv.slice(2));
  const { db, pool } = await connectDb();
  try {
    const { withPassword } = await createTenant(db, args);
    const where = isLocalDatabase() ? "local database" : new URL(DATABASE_URL).host;
    console.log(`Created ${args.test ? "test company" : "company"} "${args.name}" (${args.code}) on ${where}.`);
    if (args.test) console.log("It is a test company: every user in it sees the Help module.");
    console.log(`Admin ${args.adminName} signs in by phone ${args.adminPhone}${withPassword ? ` or with ${args.adminEmail} and the password` : ""}.`);
  } finally {
    await pool.end();
  }
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
