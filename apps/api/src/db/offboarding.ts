/**
 * What `npm run tenant:delete` does, apart from reading the command line, asking for confirmation and printing.
 * Kept apart from the script so tests can run it on a database of their own.
 *
 * Deleting a company removes everything it owns, with no way back:
 * - every row of every table that holds its tenant id, found from the database catalogue so a table added later is
 *   covered without changing this file;
 * - its people (identities, whose home company it is) and the sign-in records of their phones and emails that no
 *   remaining person shares (otp_challenges, login_failures);
 * - its background jobs in pg-boss, waiting or done;
 * - its files in object storage, all under the `{tenantId}/` prefix (ADR 0008).
 */
import { parseArgs } from "node:util";
import { eq, sql } from "drizzle-orm";
import type { Db } from "./client";
import * as s from "./schema";

export const TENANT_DELETE_USAGE = "Usage: npm run tenant:delete -- --code <code> [--yes]";

export interface TenantDeleteInput {
  code: string;
  /** Skips the question that asks for the code to be typed again. For scripts; people answer the question. */
  yes: boolean;
}

export function tenantDeleteInput(args: string[]): TenantDeleteInput {
  const { values } = parseArgs({ args, options: { code: { type: "string" }, yes: { type: "boolean", default: false } } });
  const code = values.code?.trim().toLowerCase();
  if (!code) throw new Error(TENANT_DELETE_USAGE);
  return { code, yes: values.yes ?? false };
}

export interface TenantSummary {
  id: string;
  code: string;
  name: string;
  test: boolean;
  demo: boolean;
  projects: number;
  people: number;
  files: number;
}

/** The company with this code and how much it holds, to show before deleting. Throws when there is none. */
export async function tenantSummary(db: Db, code: string): Promise<TenantSummary> {
  const [tenant] = await db.select({ id: s.tenants.id, code: s.tenants.code, name: s.tenants.name, test: s.tenants.test, demo: s.tenants.demo }).from(s.tenants).where(eq(s.tenants.code, code));
  if (!tenant) throw new Error(`--code: there is no company with code "${code}"`);
  const count = async (table: string, column = "tenant_id") =>
    Number((await db.execute(sql`select count(*)::int as n from ${sql.identifier(table)} where ${sql.identifier(column)} = ${tenant.id}`)).rows[0]!.n);
  return { ...tenant, projects: await count("projects"), people: await count("identities", "home_tenant_id"), files: (await count("media")) + (await count("design_versions")) };
}

/** A table that holds a company's rows, and the column that names the company. */
interface TenantTable {
  table: string;
  column: string;
}

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/**
 * Every table in `public` that holds company rows: those with a `tenant_id` column, and those with any column that
 * references `tenants` (identities.home_tenant_id). Ordered so that a table comes before every table it references,
 * which lets each be emptied of the company's rows without breaking a foreign key.
 */
export async function tenantTablesInDeleteOrder(tx: Tx | Db): Promise<TenantTable[]> {
  const columns = (
    await tx.execute(sql`
      select c.relname as "table", a.attname as "column"
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
      where n.nspname = 'public' and c.relkind in ('r', 'p') and c.relname <> 'tenants' and not c.relispartition
        and (a.attname = 'tenant_id' or exists (
          select 1 from pg_constraint f
          where f.contype = 'f' and f.conrelid = c.oid and f.confrelid = 'public.tenants'::regclass and f.conkey = array[a.attnum]
        ))
      order by c.relname, a.attname`)
  ).rows as unknown as TenantTable[];
  const byTable = new Map<string, string>();
  for (const { table, column } of columns) {
    const other = byTable.get(table);
    if (other && other !== column) throw new Error(`Table ${table} names its company in two columns (${other}, ${column}); tenant:delete does not know which to use`);
    byTable.set(table, column);
  }
  const references = (
    await tx.execute(sql`
      select distinct c.relname as "from", r.relname as "to"
      from pg_constraint f
      join pg_class c on c.oid = f.conrelid
      join pg_class r on r.oid = f.confrelid
      join pg_namespace n on n.oid = c.relnamespace
      where f.contype = 'f' and n.nspname = 'public' and f.conrelid <> f.confrelid`)
  ).rows as unknown as { from: string; to: string }[];
  // A table may be emptied once no table still holding rows references it.
  const referencedBy = new Map<string, Set<string>>();
  for (const { from, to } of references) {
    if (!byTable.has(from) || !byTable.has(to)) continue;
    if (!referencedBy.has(to)) referencedBy.set(to, new Set());
    referencedBy.get(to)!.add(from);
  }
  const order: TenantTable[] = [];
  const left = new Set([...byTable.keys()].sort());
  while (left.size) {
    const next = [...left].find((t) => ![...(referencedBy.get(t) ?? [])].some((from) => left.has(from)));
    if (!next) throw new Error(`Tables ${[...left].join(", ")} reference each other in a cycle; tenant:delete cannot order them`);
    left.delete(next);
    order.push({ table: next, column: byTable.get(next)! });
  }
  return order;
}

/** What storage must do for a deletion: remove every object under a prefix and say how many there were. */
export interface TenantFiles {
  deletePrefix(prefix: string): Promise<number>;
}

export interface TenantDeletion {
  tenant: TenantSummary;
  /** Rows deleted per table, tables with none left out. */
  rows: Record<string, number>;
  jobs: number;
  files: number;
}

/**
 * Deletes the company with this code and everything it owns (see the top of this file). The database part is one
 * transaction, so it is all or nothing; the files go after it commits, so a failure there never leaves rows pointing
 * at files that are gone. A failure in storage names the prefix to clear by hand.
 */
export async function deleteTenant(db: Db, code: string, files: TenantFiles): Promise<TenantDeletion> {
  const tenant = await tenantSummary(db, code);
  const { rows, jobs } = await db.transaction(async (tx) => {
    // Locks the company row, so the app cannot add rows for it while it is deleted: every insert that references it
    // waits for this transaction, then fails because the company is gone.
    const [locked] = (await tx.execute(sql`select id from tenants where id = ${tenant.id} for update`)).rows;
    if (!locked) throw new Error(`--code: there is no company with code "${code}"`);

    // A person whose home is this company but who works in another would lose their sign-in there (ADR 0002 keeps
    // people to one company, so this only guards against data made by hand).
    const elsewhere = (
      await tx.execute(sql`
        select distinct t.code from memberships m
        join identities i on i.id = m.identity_id
        join tenants t on t.id = m.tenant_id
        where i.home_tenant_id = ${tenant.id} and m.tenant_id <> ${tenant.id}
        order by t.code`)
    ).rows as { code: string }[];
    if (elsewhere.length) {
      throw new Error(`People of "${code}" are also members of ${elsewhere.map((r) => `"${r.code}"`).join(", ")}; remove them there first`);
    }

    const contacts = (await tx.execute(sql`select phone, email from identities where home_tenant_id = ${tenant.id}`)).rows as { phone: string | null; email: string }[];
    const challenges = (await tx.execute(sql`select id from otp_challenges where phone in (select phone from identities where home_tenant_id = ${tenant.id})`)).rows as { id: string }[];

    const rows: Record<string, number> = {};
    for (const { table, column } of await tenantTablesInDeleteOrder(tx)) {
      const result = await tx.execute(sql`delete from ${sql.identifier(table)} where ${sql.identifier(column)} = ${tenant.id}`);
      if (result.rowCount) rows[table] = result.rowCount;
    }
    // Sign-in records hold a phone or an email rather than a company. Only those that no remaining person uses go.
    const phones = [...new Set(contacts.map((c) => c.phone).filter((p): p is string => p !== null))];
    const subjects = [...new Set([...phones, ...contacts.map((c) => c.email)])];
    if (phones.length) {
      const result = await tx.execute(sql`
        delete from otp_challenges where phone in ${list(phones)} and not exists (select 1 from identities i where i.phone = otp_challenges.phone)`);
      if (result.rowCount) rows.otp_challenges = result.rowCount;
    }
    if (subjects.length) {
      const result = await tx.execute(sql`
        delete from login_failures where subject in ${list(subjects)}
          and not exists (select 1 from identities i where i.phone = login_failures.subject or i.email = login_failures.subject)`);
      if (result.rowCount) rows.login_failures = result.rowCount;
    }
    const result = await tx.execute(sql`delete from tenants where id = ${tenant.id}`);
    rows.tenants = result.rowCount ?? 0;

    // Background jobs of the company, waiting or done (their payloads carry its id), and those that send sign-in codes
    // to its people. Handlers of jobs that were waiting would find nothing left to work on.
    let jobs = 0;
    const [boss] = (await tx.execute(sql`select to_regclass('pgboss.job') is not null as present`)).rows as { present: boolean }[];
    if (boss?.present) {
      const ids = challenges.map((c) => c.id);
      const removed = await tx.execute(sql`
        delete from pgboss.job where data->>'tenantId' = ${tenant.id}::text ${ids.length ? sql`or data->>'challengeId' in ${list(ids)}` : sql``}`);
      jobs = removed.rowCount ?? 0;
    }
    return { rows, jobs };
  });

  const prefix = `${tenant.id}/`;
  let removed: number;
  try {
    removed = await files.deletePrefix(prefix);
  } catch (e) {
    throw new Error(`Deleted company "${code}" from the database, but not its files: ${(e as Error).message}. Delete the objects under "${prefix}" in the bucket by hand.`, { cause: e });
  }
  return { tenant, rows, jobs, files: removed };
}

/** `(a, b, c)` with each value bound as a parameter. */
const list = (values: string[]) => sql`(${sql.join(values.map((v) => sql`${v}`), sql`, `)})`;
