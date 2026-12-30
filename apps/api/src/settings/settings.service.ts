import { BadRequestException, Injectable, Logger, NotFoundException } from "@nestjs/common";
import {
  applySettingsPatch,
  type CalendarDef,
  DEFAULT_SETTINGS,
  expenseCategoryLabel,
  keyFromLabel,
  otherCategoryLast,
  resolveSettings,
  sameWorkingCalendar,
  type Settings,
  settingsOverrides,
  type SettingsOverrides,
  type SettingsPatchInput,
  type SettingsUpdateInput,
} from "@pmis/shared";
import { and, eq, inArray, sql } from "drizzle-orm";
import { ZodError } from "zod";
import { AuditService } from "../common/audit.service";
import { InjectDb, type Db } from "../common/db.module";
import type { RequestContext } from "../common/request-context";
import { projects, tenants } from "../db/schema";
import { ProjectAccessService } from "../projects/project-access.service";

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/** Most working calendars a company keeps (settings `calendars`). */
const CALENDARS_MAX = 20;

/**
 * Tenant and project settings (ADR 0010): built-in defaults, tenant overrides, project overrides.
 * Every change is audited with the overrides before and after.
 * Writes lock the tenant row first, so a tenant change and a project change never pass their checks side by side.
 */
@Injectable()
export class SettingsService {
  private readonly log = new Logger(SettingsService.name);

  constructor(
    @InjectDb() private readonly db: Db,
    private readonly access: ProjectAccessService,
    private readonly audit: AuditService,
  ) {}

  /** The tenant's own overrides. */
  async tenantOverrides(tenantId: string): Promise<SettingsOverrides> {
    const t = await this.db.query.tenants.findFirst({ where: eq(tenants.id, tenantId), columns: { settings: true } });
    return t?.settings ?? {};
  }

  /** Effective settings of a project the caller already loaded. */
  async forProject(ctx: RequestContext, project: { id: string; settings: SettingsOverrides }): Promise<Settings> {
    return this.resolve(await this.tenantOverrides(ctx.tenantId), project.settings, project.id);
  }

  /**
   * Effective settings of a project that hold until `tx` ends, for a write that must agree with them (an expense's
   * category): settings writes wait for it, and it waits for one under way. Several such writes run side by side. Call
   * it before taking other locks. It makes settings writes wait, which `lockTenant` avoids for ordinary writes, so use
   * it only in short transactions.
   */
  async lockedForProject(tx: Tx, ctx: RequestContext, projectId: string): Promise<Settings> {
    // The tenant row is enough: every settings write, a project's too, locks it first (lockTenant).
    const [tenant] = await tx.select({ settings: tenants.settings }).from(tenants).where(eq(tenants.id, ctx.tenantId)).for("share");
    const [project] = await tx
      .select({ settings: projects.settings })
      .from(projects)
      .where(and(eq(projects.id, projectId), eq(projects.tenantId, ctx.tenantId)));
    if (!project) throw new NotFoundException("Project not found");
    return this.resolve(tenant?.settings ?? {}, project.settings, projectId);
  }

  /** Effective settings of many projects of the caller's tenant, by project id. */
  async forProjects(ctx: RequestContext, projectIds: string[]): Promise<Map<string, Settings>> {
    return this.ofProjects(ctx.tenantId, projectIds);
  }

  /** Effective settings of projects of a tenant, by project id, for work done outside a request (background jobs). */
  async ofProjects(tenantId: string, projectIds: string[]): Promise<Map<string, Settings>> {
    if (!projectIds.length) return new Map();
    const tenant = await this.tenantOverrides(tenantId);
    const rows = await this.db.query.projects.findMany({ where: and(eq(projects.tenantId, tenantId), inArray(projects.id, projectIds)), columns: { id: true, settings: true } });
    return new Map(rows.map((r) => [r.id, this.resolve(tenant, r.settings, r.id)]));
  }

  /** Effective settings of the tenant alone (what applies where no project is involved). */
  async ofTenant(tenantId: string): Promise<Settings> {
    return this.resolve(await this.tenantOverrides(tenantId), {});
  }

  async getTenant(ctx: RequestContext) {
    const overrides = await this.tenantOverrides(ctx.tenantId);
    return { overrides, effective: this.resolve(overrides, {}) };
  }

  /** Replaces the tenant's overrides. Every project of the tenant must still resolve to consistent settings. */
  async updateTenant(ctx: RequestContext, input: SettingsUpdateInput) {
    return this.writeTenant(ctx, () => input);
  }

  /** Sets and resets some of the tenant's overrides, keeping the others as they are now (ADR 0010). */
  async patchTenant(ctx: RequestContext, patch: SettingsPatchInput) {
    return this.writeTenant(ctx, (before) => applySettingsPatch(before, patch));
  }

  /**
   * Writes the tenant's overrides made from the stored ones, read under the tenant lock, so a patch never loses a
   * change saved since the caller loaded the screen. The result is checked whole, for every project.
   */
  private async writeTenant(ctx: RequestContext, next: (before: SettingsOverrides) => SettingsUpdateInput) {
    return this.db.transaction(async (tx) => {
      const before = await lockTenant(tx, ctx.tenantId);
      const current = this.resolve(before, {});
      const after = withReasonKeys(next(before), current);
      const effective = check(() => resolveSettings(after));
      const list = await tx.select({ id: projects.id, code: projects.code, settings: projects.settings }).from(projects).where(eq(projects.tenantId, ctx.tenantId)).orderBy(projects.code);
      const used = await usedReasons(tx, ctx.tenantId);
      for (const p of list) {
        const prefix = `Project ${p.code} overrides some of these settings: `;
        const s = check(() => resolveSettings(after, p.settings), prefix);
        keepUsedReasons(s, used.get(p.id), `Project ${p.code}`);
      }
      await tx.update(tenants).set({ settings: after }).where(eq(tenants.id, ctx.tenantId));
      await this.audit.record(ctx, { action: "update_settings", entityType: "tenant", entityId: ctx.tenantId, before, after }, tx);
      return { overrides: after, effective };
    });
  }

  async getProject(ctx: RequestContext, projectId: string) {
    const project = await this.access.get(ctx, projectId);
    const tenant = await this.tenantOverrides(ctx.tenantId);
    return { overrides: project.settings, inherited: this.resolve(tenant, {}), effective: this.resolve(tenant, project.settings, projectId) };
  }

  /** Replaces the project's overrides. A field left out follows the tenant setting. */
  async updateProject(ctx: RequestContext, projectId: string, input: SettingsUpdateInput) {
    return this.writeProject(ctx, projectId, input, () => input);
  }

  /** Sets and resets some of the project's overrides, keeping the others as they are now (ADR 0010). */
  async patchProject(ctx: RequestContext, projectId: string, patch: SettingsPatchInput) {
    return this.writeProject(ctx, projectId, patch.set, (before) => applySettingsPatch(before, patch));
  }

  /** Writes the project's overrides made from the stored ones, read under the tenant and project locks. */
  private async writeProject(ctx: RequestContext, projectId: string, changed: SettingsUpdateInput, next: (before: SettingsOverrides) => SettingsUpdateInput) {
    await this.access.get(ctx, projectId);
    // Working calendars are kept by the company; a project only picks one (ADR 0014).
    if (changed.calendars) throw new BadRequestException("Calendars are a company setting; choose one of the company calendars for the project instead");
    // Home screens are laid out once for the company (ADR 0023).
    if (changed.homeLayout) throw new BadRequestException("Home screen layouts are a company setting");
    return this.db.transaction(async (tx) => {
      const tenant = await lockTenant(tx, ctx.tenantId);
      const [row] = await tx
        .select({ settings: projects.settings })
        .from(projects)
        .where(and(eq(projects.id, projectId), eq(projects.tenantId, ctx.tenantId)))
        .for("update");
      const before = row!.settings;
      const current = this.resolve(tenant, before, projectId);
      const after = withReasonKeys(next(before), current);
      const effective = check(() => resolveSettings(tenant, after));
      const used = (await usedReasons(tx, ctx.tenantId, projectId)).get(projectId);
      if (before.expenseCategories && !after.expenseCategories) keepUsedCategoriesOnReset(current, effective, used);
      keepUsedReasons(effective, used, "This project");
      await tx.update(projects).set({ settings: after }).where(and(eq(projects.id, projectId), eq(projects.tenantId, ctx.tenantId)));
      await this.audit.record(ctx, { action: "update_settings", entityType: "project", entityId: projectId, before, after }, tx);
      return { overrides: after, inherited: resolveSettings(tenant), effective };
    });
  }

  /**
   * Makes a working calendar the project's schedule calendar (a project import's calendar from the file, ADR 0026).
   * Calendars are kept by the company (ADR 0014), so a company calendar with the same working days and holidays is
   * reused, else the calendar is added to the company's list under a free name. Not a settings screen action: the
   * caller decides who may do it (creating the project is enough; for a schedule imported into a project, editing the
   * project). Answers null, changing nothing, when the company already keeps the most calendars it may and none
   * matches. `tx` runs it inside the caller's transaction, so it is kept or undone with the caller's work.
   */
  async adoptCalendar(ctx: RequestContext, projectId: string, calendar: Omit<CalendarDef, "key">, opts: { tx?: Tx } = {}): Promise<{ key: string; name: string; added: boolean } | null> {
    const run = <T>(fn: (tx: Tx) => Promise<T>) => (opts.tx ? opts.tx.transaction(fn) : this.db.transaction(fn));
    return run(async (tx) => {
      const tenantBefore = await lockTenant(tx, ctx.tenantId);
      const [row] = await tx
        .select({ settings: projects.settings })
        .from(projects)
        .where(and(eq(projects.id, projectId), eq(projects.tenantId, ctx.tenantId)))
        .for("update");
      if (!row) return null;
      const current = this.resolve(tenantBefore, {});
      let chosen = current.calendars.find((c) => sameWorkingCalendar(c, calendar));
      let added = false;
      if (!chosen) {
        if (current.calendars.length >= CALENDARS_MAX) return null;
        const names = new Set(current.calendars.map((c) => c.name.trim().toLowerCase()));
        const keys = new Set(current.calendars.map((c) => c.key));
        const base = calendar.name.trim().slice(0, 50) || "Calendar";
        let name = base;
        for (let i = 2; names.has(name.toLowerCase()); i++) name = `${base} ${i}`;
        chosen = { ...calendar, key: keyFromLabel(name, keys), name };
        const tenantAfter: SettingsOverrides = { ...tenantBefore, calendars: [...current.calendars, chosen] };
        check(() => resolveSettings(tenantAfter));
        await tx.update(tenants).set({ settings: tenantAfter }).where(eq(tenants.id, ctx.tenantId));
        await this.audit.record(ctx, { action: "update_settings", entityType: "tenant", entityId: ctx.tenantId, before: tenantBefore, after: tenantAfter }, tx);
        added = true;
      }
      const before = row.settings;
      const after: SettingsOverrides = { ...before, scheduleCalendar: chosen.key };
      await tx.update(projects).set({ settings: after }).where(and(eq(projects.id, projectId), eq(projects.tenantId, ctx.tenantId)));
      await this.audit.record(ctx, { action: "update_settings", entityType: "project", entityId: projectId, before, after }, tx);
      return { key: chosen.key, name: chosen.name, added };
    });
  }

  /**
   * Effective settings for reading. Writes keep stored overrides consistent; should they still clash (a built-in
   * default changed under a tenant's overrides), the project override, then the tenant override, is ignored and
   * logged, so the project keeps working instead of failing every request.
   */
  private resolve(tenant: SettingsOverrides, project: SettingsOverrides, projectId?: string): Settings {
    for (const [t, p] of [
      [tenant, project],
      [tenant, {}],
      [{}, {}],
    ] as const) {
      try {
        return resolveSettings(t, p);
      } catch (e) {
        if (!(e instanceof ZodError)) throw e;
        this.log.warn(`Inconsistent settings${projectId ? ` for project ${projectId}` : ""}: ${e.issues[0]?.message}`);
      }
    }
    return DEFAULT_SETTINGS;
  }
}

/**
 * Locks the tenant row against other settings and role writes, and reads its settings. "No key update", not "update":
 * every write of the company's data holds a key share lock on the tenant row (its tenant_id reference) until it
 * commits, which an update lock would wait for, and starve behind while writes keep coming (a 10,000-row import).
 */
async function lockTenant(tx: Tx, tenantId: string): Promise<SettingsOverrides> {
  const [row] = await tx.select({ settings: tenants.settings }).from(tenants).where(eq(tenants.id, tenantId)).for("no key update");
  return row?.settings ?? {};
}

interface UsedReasons {
  /** Variance reason keys recorded on period reviews. */
  variance: Set<string>;
  /** Certification reason keys recorded on running bill lines. */
  certification: Set<string>;
  /** Category keys recorded on expenses. */
  expense: Set<string>;
}

/** Reason keys recorded on reviews and bills, per project. */
async function usedReasons(tx: Tx, tenantId: string, projectId?: string): Promise<Map<string, UsedReasons>> {
  const res = await tx.execute(sql`
    select distinct p.project_id, s.reason, 'variance' as kind from period_snapshots s join periods p on p.id = s.period_id
    where s.tenant_id = ${tenantId} and s.reason is not null ${projectId ? sql`and p.project_id = ${projectId}` : sql``}
    union
    select distinct b.project_id, l.reason, 'certification' as kind from running_bill_lines l join running_bills b on b.id = l.bill_id
    where l.tenant_id = ${tenantId} and l.reason is not null ${projectId ? sql`and b.project_id = ${projectId}` : sql``}
    union
    select distinct project_id, category as reason, 'expense' as kind from expenses
    where tenant_id = ${tenantId} ${projectId ? sql`and project_id = ${projectId}` : sql``}
  `);
  const out = new Map<string, UsedReasons>();
  for (const r of res.rows as { project_id: string; reason: string; kind: keyof UsedReasons }[]) {
    const u = out.get(r.project_id) ?? { variance: new Set<string>(), certification: new Set<string>(), expense: new Set<string>() };
    u[r.kind].add(r.reason);
    out.set(r.project_id, u);
  }
  return out;
}

/** A reason or category used on a review, bill or expense must stay in its list (retired at most), so the record keeps its label. */
function keepUsedReasons(settings: Settings, used: UsedReasons | undefined, scope: string) {
  const lists = [
    { keys: used?.variance, list: settings.varianceReasons, records: "reviews", what: "variance reason" },
    { keys: used?.certification, list: settings.certificationReasons, records: "bills", what: "certification reason" },
    { keys: used?.expense, list: settings.expenseCategories, records: "expenses", what: "expense category" },
  ];
  for (const l of lists) {
    const missing = [...(l.keys ?? [])].filter((k) => !l.list.some((r) => r.key === k));
    if (missing.length) throw new BadRequestException(`${scope} has ${l.records} with the ${l.what} ${missing.join(", ")}. Retire it instead of removing it.`);
  }
}

/**
 * A project going back to the company's expense categories: those its expenses use must be in that list. Retiring does
 * not help here, so the message says what does. Adding one to the company list does only when its name gets the same
 * key there, which it does not once the project has renamed it.
 */
function keepUsedCategoriesOnReset(current: Settings, company: Settings, used: UsedReasons | undefined) {
  const list = company.expenseCategories;
  const missing = [...(used?.expense ?? [])].filter((k) => !list.some((c) => c.key === k)).map((key) => ({ key, label: expenseCategoryLabel(current, key) }));
  if (!missing.length) return;
  const keys = list.map((c) => c.key);
  const names = new Set(list.map((c) => c.label.toLowerCase()));
  const canAdd = missing.every((m) => keyFromLabel(m.label, keys) === m.key && !names.has(m.label.toLowerCase()));
  throw new BadRequestException(
    `This project has expenses in categories that are not in the company list: ${missing.map((m) => m.label).join(", ")}. ` +
      `Keep the project's own list${canAdd ? ", or first add them to the company list under the same names" : ""}.`,
  );
}

/** Gives new reasons a key from their label that is not taken in this scope. */
function withKeys<T extends { key?: string; label: string }>(list: T[], currentKeys: string[]): (T & { key: string })[] {
  const taken = new Set(currentKeys);
  for (const r of list) if (r.key) taken.add(r.key);
  return list.map((r) => {
    if (r.key) return { ...r, key: r.key };
    const key = keyFromLabel(r.label, taken);
    taken.add(key);
    return { ...r, key };
  });
}

/** Gives new reasons and categories their keys and puts the "Other" category last, then checks the overrides. */
function withReasonKeys(input: SettingsUpdateInput, current: Settings): SettingsOverrides {
  const { varianceReasons, certificationReasons, expenseCategories, ...rest } = input;
  return check(() =>
    settingsOverrides.parse({
      ...rest,
      ...(varianceReasons ? { varianceReasons: withKeys(varianceReasons, current.varianceReasons.map((r) => r.key)) } : {}),
      ...(certificationReasons ? { certificationReasons: withKeys(certificationReasons, current.certificationReasons.map((r) => r.key)) } : {}),
      ...(expenseCategories ? { expenseCategories: otherCategoryLast(withKeys(expenseCategories, current.expenseCategories.map((r) => r.key))) } : {}),
    }),
  );
}

/** Runs a settings parse and turns validation failures into a 400 with the first message. */
function check<T>(fn: () => T, prefix = ""): T {
  try {
    return fn();
  } catch (e) {
    if (e instanceof ZodError) {
      throw new BadRequestException({ message: `${prefix}${e.issues[0]?.message ?? "Invalid settings"}`, issues: e.issues.map((i) => ({ path: i.path.join("."), message: i.message })) });
    }
    throw e;
  }
}
