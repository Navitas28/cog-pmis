/**
 * Adds a person to an existing company, as an admin does under Company settings, Users, with the same rules.
 *
 *   npm run user:create -- --company cognecto --role project_manager --name "Priya Menon" \
 *     --email priya@cognecto.in --phone "98111 00002" --project TOWER-A --project TOWER-B
 *
 * --role is a role key of the company (admin, project_manager, site_engineer or one the company made). --project takes
 * a project code and may repeat; a role that sees every project needs none. The person signs in with a one-time code
 * sent to the phone. For --role admin, ADMIN_PASSWORD (at least 8 characters) in the environment also gives email and
 * password sign-in; it is never read from the command line. Runs against the same database as the API (repo-root
 * .env, else local).
 */
import { connectDb, DATABASE_URL, isLocalDatabase } from "./client";
import { createUser, userInput } from "./onboarding";

async function main() {
  const args = userInput(process.argv.slice(2));
  const { db, pool } = await connectDb();
  try {
    const user = await createUser(db, args);
    const where = isLocalDatabase() ? "local database" : new URL(DATABASE_URL).host;
    console.log(`Added ${args.name} as ${args.role} to ${user.test ? "test company" : "company"} "${user.tenantName}" (${args.company}) on ${where}.`);
    console.log(`Signs in by phone ${args.phone}${user.withPassword ? ` or with ${args.email} and the password` : ""}.`);
    if (user.allProjects) console.log("Sees every project of the company.");
    else console.log(args.projects.length ? `Member of ${args.projects.join(", ")}.` : "Member of no project yet: an admin adds them to projects under Company settings, Users.");
  } finally {
    await pool.end();
  }
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
