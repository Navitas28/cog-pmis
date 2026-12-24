/**
 * Adds the demo design folders and files to a database that was seeded before they existed, without touching anything
 * else: `npm run db:seed:design`. A project that already has design folders is left as it is.
 */
import { eq } from "drizzle-orm";
import { connectDb } from "../client";
import * as s from "../schema";
import { seedDesign } from "./design";

async function main() {
  const { db, pool } = await connectDb();
  await db.transaction(async (tx) => {
    const [tenant] = await tx.select({ id: s.tenants.id }).from(s.tenants).where(eq(s.tenants.code, "navkar"));
    if (!tenant) throw new Error("There is no demo company (navkar). Run `npm run db:seed` first.");
    const who = async (email: string) => {
      const [i] = await tx.select({ id: s.identities.id }).from(s.identities).where(eq(s.identities.email, email));
      if (!i) throw new Error(`No demo user ${email}`);
      return i.id;
    };
    await seedDesign(tx, { tenantId: tenant.id, createdBy: await who("pm@navkar.demo"), qs: await who("qs@navkar.demo") });
  });
  await pool.end();
  console.log("Design folders and sample files added to Whitefield Residences (and folders to SH-17 Widening).");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
