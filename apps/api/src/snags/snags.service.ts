import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import {
  can,
  type MediaEntityType,
  type MediaSummary,
  type MediaVariant,
  SNAG_CHECK_DAYS,
  snagCode,
  type SnagEventKind,
  type SnagFilter,
  type SnagInput,
  type SnagPhotoStage,
  type SnagPhotoUploadInput,
  type SnagReportFormat,
  type SnagResolution,
  type SnagResolveInput,
  type SnagStatus,
  type SnagUpdateInput,
} from "@pmis/shared";
import { and, eq, sql } from "drizzle-orm";
import { AuditService } from "../common/audit.service";
import { InjectDb, type Db } from "../common/db.module";
import { todayIn } from "../common/dates";
import { EntityRefs, memberName } from "../common/entity-refs";
import { isUuid } from "../common/ids";
import { projectLabels } from "../common/labels";
import type { RequestContext } from "../common/request-context";
import { boqItems, locationNodes, parties, snagEvents, snags, tenants } from "../db/schema";
import { MediaService, type MediaOwner } from "../media/media.service";
import { addDays } from "../periods/period-math";
import { nextNumber } from "../procurement/common";
import { ProjectAccessService } from "../projects/project-access.service";
import { StorageService } from "../storage/storage.service";
import { TasksService } from "../tasks/tasks.service";
import { renderSnagReport, renderSnagWorkbook } from "./snag-report";

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type Row = typeof snags.$inferSelect;

interface Named {
  id: string;
  name: string;
}

export interface SnagRow {
  id: string;
  number: number;
  code: string;
  title: string;
  description: string | null;
  status: SnagStatus;
  resolution: SnagResolution | null;
  resolutionRemarks: string | null;
  raisedFor: "own" | "customer";
  locationNodeId: string;
  /** The location with its parents, below the project's root: "Tower 1 > Floor 3". */
  locationName: string;
  spot: string | null;
  party: Named | null;
  assignee: Named | null;
  dueDate: string | null;
  /** Still open and past the expected date of closure, in the project's timezone. */
  overdue: boolean;
  createdBy: Named | null;
  createdAt: string;
  resolvedBy: Named | null;
  resolvedAt: string | null;
  /** Who has the task to check the fix, while the snag is marked fixed. */
  checker: Named | null;
  closedBy: Named | null;
  closedAt: string | null;
  /** The first photo of the defect, for lists. */
  photoId: string | null;
  photoCount: number;
}

export interface SnagSummary {
  total: number;
  open: number;
  resolved: number;
  closed: number;
  overdue: number;
}

/** What the caller may do with one snag now, so screens offer only that. */
export interface SnagRights {
  edit: boolean;
  resolve: boolean;
  close: boolean;
  sendBack: boolean;
  delete: boolean;
  /** Give the check of a fix to someone else. */
  changeChecker: boolean;
}

export interface SnagDetail extends SnagRow {
  boqItem: { id: string; code: string; name: string } | null;
  photos: Record<SnagPhotoStage, MediaSummary[]>;
  events: { id: string; kind: SnagEventKind; note: string | null; actorName: string | null; createdAt: string }[];
  rights: SnagRights;
}

const STAGE_TYPE: Record<SnagPhotoStage, MediaEntityType> = { before: "snag", after: "snag_fix" };
const owner = (snagId: string): MediaOwner => ({ types: ["snag", "snag_fix"], id: snagId });

const iso = (v: unknown) => (v === null || v === undefined ? null : new Date(v as string).toISOString());
const named = (id: unknown, name: unknown): Named | null => (id ? { id: String(id), name: String(name) } : null);

/**
 * Snags (domain model 15.1, ADR 0033). open -> resolved (with proof) -> closed by someone else, or back to open.
 * The assignee gets a task to fix it and a checker a task to check it; both follow the snag.
 */
@Injectable()
export class SnagsService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly access: ProjectAccessService,
    private readonly audit: AuditService,
    private readonly refs: EntityRefs,
    private readonly media: MediaService,
    private readonly tasks: TasksService,
    private readonly storage: StorageService,
  ) {}

  // ---------- Reading ----------

  async list(ctx: RequestContext, projectId: string, filter: SnagFilter): Promise<{ summary: SnagSummary; snags: SnagRow[] }> {
    const project = await this.access.get(ctx, projectId);
    const all = await this.rows(ctx, projectId, project.timezone);
    return {
      summary: summarize(all),
      snags: all.filter((s) => (!filter.status || s.status === filter.status) && (!filter.partyId || s.party?.id === filter.partyId)),
    };
  }

  async get(ctx: RequestContext, projectId: string, id: string): Promise<SnagDetail> {
    const project = await this.access.get(ctx, projectId);
    const snag = await this.find(ctx, projectId, id);
    const [row] = await this.rows(ctx, projectId, project.timezone, snag.id);
    const [before, after, events, item] = await Promise.all([
      this.media.forEntities(ctx, "snag", [snag.id]),
      this.media.forEntities(ctx, "snag_fix", [snag.id]),
      this.db.execute(sql`
        select e.id, e.kind, e.note, e.created_at, i.name as actor_name
        from snag_events e left join identities i on i.id = e.actor_id
        where e.tenant_id = ${ctx.tenantId} and e.snag_id = ${snag.id}
        order by e.created_at, e.id
      `),
      snag.boqItemId && can(ctx.access, "boq", "view")
        ? this.db.query.boqItems.findFirst({ where: and(eq(boqItems.id, snag.boqItemId), eq(boqItems.tenantId, ctx.tenantId)), columns: { id: true, code: true, name: true } })
        : null,
    ]);
    return {
      ...row!,
      boqItem: item ?? null,
      photos: { before: before.get(snag.id) ?? [], after: after.get(snag.id) ?? [] },
      events: (events.rows as Record<string, unknown>[]).map((e) => ({
        id: String(e.id),
        kind: e.kind as SnagEventKind,
        note: (e.note as string) ?? null,
        actorName: (e.actor_name as string) ?? null,
        createdAt: iso(e.created_at)!,
      })),
      rights: this.rights(ctx, snag),
    };
  }

  async options(ctx: RequestContext, projectId: string) {
    await this.access.get(ctx, projectId);
    const [people, checkers, companies, locations, items] = await Promise.all([
      this.refs.people(ctx.tenantId, projectId, "snags"),
      this.refs.people(ctx.tenantId, projectId, "snags", "approve"),
      this.db.select({ id: parties.id, name: parties.name, roles: parties.roles }).from(parties).where(eq(parties.tenantId, ctx.tenantId)).orderBy(parties.name),
      this.db.execute(sql`
        select n.id, n.name, nlevel(n.path) - 1 as depth from location_nodes n
        where n.tenant_id = ${ctx.tenantId} and n.project_id = ${projectId}
        -- In the order of the location tree, as the Locations page lists it, not the order of the ids in the path.
        order by (select array_agg(lpad(p.sort::text, 10, '0') || p.code || p.id::text order by nlevel(p.path)) from location_nodes p
          where p.tenant_id = n.tenant_id and p.project_id = n.project_id and p.path @> n.path)
      `),
      can(ctx.access, "boq", "view")
        ? this.db
            .select({ id: boqItems.id, code: boqItems.code, name: boqItems.name })
            .from(boqItems)
            .where(and(eq(boqItems.tenantId, ctx.tenantId), eq(boqItems.projectId, projectId), eq(boqItems.isLeaf, true)))
            .orderBy(boqItems.path)
        : [],
    ]);
    return {
      people: people.map((p) => ({ id: p.id, name: p.name })),
      // Who may be given the check of a fix: the people who may close snags.
      checkers: checkers.map((p) => ({ id: p.id, name: p.name })),
      // Whoever can be asked to fix something; the customer is who we hand over to.
      parties: companies.filter((c) => c.roles.some((r) => r !== "customer")).map((c) => ({ id: c.id, name: c.name })),
      locations: (locations.rows as { id: string; name: string; depth: number }[]).map((l) => ({ id: l.id, name: l.name, depth: Number(l.depth) })),
      boqItems: items,
    };
  }

  private async rows(ctx: RequestContext, projectId: string, timezone: string, id?: string): Promise<SnagRow[]> {
    const res = await this.db.execute(sql`
      select s.id, s.number, s.title, s.description, s.status, s.resolution, s.resolution_remarks, s.raised_for, s.location_node_id, s.spot,
             s.party_id, p.name as party_name, s.assignee_id, a.name as assignee_name, s.due_date::text as due_date,
             s.created_by, c.name as created_by_name, s.created_at, s.resolved_by, r.name as resolved_by_name, s.resolved_at,
             s.closed_by, x.name as closed_by_name, s.closed_at, ck.assignee_id as checker_id, ci.name as checker_name,
             (select string_agg(up.name, ' > ' order by nlevel(up.path)) from location_nodes up
               where up.tenant_id = s.tenant_id and up.project_id = s.project_id and up.path @> n.path) as location_name,
             ph.first_id as photo_id, coalesce(ph.n, 0) as photo_count
      from snags s
      join location_nodes n on n.id = s.location_node_id and n.tenant_id = s.tenant_id
      left join parties p on p.id = s.party_id and p.tenant_id = s.tenant_id
      left join identities a on a.id = s.assignee_id
      left join identities c on c.id = s.created_by
      left join identities r on r.id = s.resolved_by
      left join identities x on x.id = s.closed_by
      left join tasks ck on ck.id = s.check_task_id and ck.tenant_id = s.tenant_id and ck.status = 'open'
      left join identities ci on ci.id = ck.assignee_id
      left join lateral (
        select (array_agg(m.id order by m.created_at, m.id))[1] as first_id, count(*)::int as n
        from media_links l join media m on m.id = l.media_id and m.tenant_id = l.tenant_id
        where l.tenant_id = s.tenant_id and l.entity_type = 'snag' and l.entity_id = s.id and m.status = 'ready'
      ) ph on true
      where s.tenant_id = ${ctx.tenantId} and s.project_id = ${projectId} ${id ? sql`and s.id = ${id}` : sql``}
      order by s.number desc
    `);
    const today = todayIn(timezone);
    return (res.rows as Record<string, unknown>[]).map((r) => ({
      id: String(r.id),
      number: Number(r.number),
      code: snagCode(Number(r.number)),
      title: String(r.title),
      description: (r.description as string) ?? null,
      status: r.status as SnagStatus,
      resolution: (r.resolution as SnagResolution) ?? null,
      resolutionRemarks: (r.resolution_remarks as string) ?? null,
      raisedFor: r.raised_for as "own" | "customer",
      locationNodeId: String(r.location_node_id),
      locationName: String(r.location_name),
      spot: (r.spot as string) ?? null,
      party: named(r.party_id, r.party_name),
      assignee: named(r.assignee_id, r.assignee_name),
      dueDate: (r.due_date as string) ?? null,
      overdue: r.status === "open" && !!r.due_date && String(r.due_date) < today,
      createdBy: named(r.created_by, r.created_by_name),
      createdAt: iso(r.created_at)!,
      resolvedBy: named(r.resolved_by, r.resolved_by_name),
      resolvedAt: iso(r.resolved_at),
      checker: named(r.checker_id, r.checker_name),
      closedBy: named(r.closed_by, r.closed_by_name),
      closedAt: iso(r.closed_at),
      photoId: (r.photo_id as string) ?? null,
      photoCount: Number(r.photo_count),
    }));
  }

  // ---------- Rights ----------

  /** The raiser manages their own open snag with create; edit covers other people's. */
  private mayEdit(ctx: RequestContext, s: Row) {
    return can(ctx.access, "snags", "edit") || (s.createdBy === ctx.identityId && can(ctx.access, "snags", "create"));
  }

  private mayResolve(ctx: RequestContext, s: Row) {
    return s.assigneeId === ctx.identityId || can(ctx.access, "snags", "edit");
  }

  private rights(ctx: RequestContext, s: Row): SnagRights {
    return {
      edit: s.status !== "closed" && this.mayEdit(ctx, s),
      resolve: s.status === "open" && this.mayResolve(ctx, s),
      // Maker-checker: never the person who recorded the fix.
      close: s.status === "resolved" && s.resolvedBy !== ctx.identityId && can(ctx.access, "snags", "approve"),
      sendBack: s.status !== "open" && can(ctx.access, "snags", "reject"),
      delete: s.status !== "closed" && can(ctx.access, "snags", "delete"),
      changeChecker: s.status === "resolved" && this.mayEdit(ctx, s),
    };
  }

  // ---------- Changing ----------

  async create(ctx: RequestContext, projectId: string, input: SnagInput): Promise<SnagDetail> {
    await this.access.get(ctx, projectId);
    await this.checkRefs(ctx, projectId, input);
    const id = await this.db.transaction(async (tx) => {
      // One raiser at a time per project, so numbers run without gaps or repeats.
      const number = await nextNumber(tx, "snags", ctx.tenantId, projectId);
      const [snag] = await tx
        .insert(snags)
        .values({
          tenantId: ctx.tenantId,
          projectId,
          number,
          title: input.title,
          description: input.description || null,
          locationNodeId: input.locationNodeId,
          spot: input.spot || null,
          raisedFor: input.raisedFor,
          boqItemId: input.boqItemId ?? null,
          partyId: input.partyId ?? null,
          assigneeId: input.assigneeId ?? null,
          dueDate: input.dueDate ?? null,
          createdBy: ctx.identityId,
        })
        .returning();
      await this.event(tx, ctx, snag!.id, "raised", null);
      await this.syncFixTask(tx, ctx, snag!);
      await this.audit.record(ctx, { action: "create_snag", entityType: "snag", entityId: snag!.id, after: input }, tx);
      return snag!.id;
    });
    return this.get(ctx, projectId, id);
  }

  async update(ctx: RequestContext, projectId: string, id: string, input: SnagUpdateInput): Promise<SnagDetail> {
    await this.access.get(ctx, projectId);
    await this.checkRefs(ctx, projectId, input);
    // An emptied text field is no value.
    const changes = Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined).map(([k, v]) => [k, v === "" ? null : v])) as SnagUpdateInput;
    await this.locked(ctx, projectId, id, async (tx, before) => {
      if (before.status === "closed") throw new ConflictException(`${snagCode(before.number)} is closed. Send it back to change it.`);
      if (!this.mayEdit(ctx, before)) throw new ForbiddenException("Only the person who raised it, or someone whose role edits these, can change it");
      const [after] = await tx.update(snags).set(changes).where(and(eq(snags.id, before.id), eq(snags.tenantId, ctx.tenantId))).returning();
      const reassigned = after!.assigneeId !== before.assigneeId;
      const who = after!.assigneeId ? await memberName(tx, ctx.tenantId, after!.assigneeId) : null;
      await this.event(tx, ctx, before.id, reassigned ? "assigned" : "edited", reassigned ? (who ?? "No one") : null);
      if (after!.status === "open") await this.syncFixTask(tx, ctx, after!);
      if (after!.status === "resolved" && after!.checkTaskId) await this.tasks.change(tx, ctx.tenantId, after!.checkTaskId, { title: checkTitle(after!) }, ctx.identityId);
      await this.audit.record(ctx, { action: "update_snag", entityType: "snag", entityId: before.id, before, after: changes }, tx);
    });
    return this.get(ctx, projectId, id);
  }

  async resolve(ctx: RequestContext, projectId: string, id: string, input: SnagResolveInput): Promise<SnagDetail> {
    const project = await this.access.get(ctx, projectId);
    await this.locked(ctx, projectId, id, async (tx, s) => {
      if (s.status !== "open") throw new ConflictException(`${snagCode(s.number)} is not open`);
      if (!this.mayResolve(ctx, s)) throw new ForbiddenException("Only the assignee, or someone whose role edits these, can mark it fixed");
      if (input.resolution === "fixed") {
        // Proof of this attempt: a photo from before the last send back does not count again.
        const proof = await tx.execute(sql`
          select 1 from media_links l join media m on m.id = l.media_id and m.tenant_id = l.tenant_id
          join snags sn on sn.id = l.entity_id and sn.tenant_id = l.tenant_id
          where l.tenant_id = ${ctx.tenantId} and l.entity_type = 'snag_fix' and l.entity_id = ${s.id} and m.status = 'ready'
            and (sn.reopened_at is null or m.created_at > sn.reopened_at)
          limit 1
        `);
        if (!proof.rows.length) throw new BadRequestException("Add a photo of the fix first");
      }
      await tx
        .update(snags)
        .set({ status: "resolved", resolution: input.resolution, resolutionRemarks: input.remarks, resolvedBy: ctx.identityId, resolvedAt: sql`now()` })
        .where(and(eq(snags.id, s.id), eq(snags.tenantId, ctx.tenantId)));
      await this.event(tx, ctx, s.id, "resolved", input.remarks);
      await this.tasks.finish(tx, ctx, [s.fixTaskId]);
      await this.giveCheckTask(tx, ctx, s, input.remarks, addDays(todayIn(project.timezone), SNAG_CHECK_DAYS));
      await this.audit.record(ctx, { action: "resolve_snag", entityType: "snag", entityId: s.id, after: input }, tx);
    });
    return this.get(ctx, projectId, id);
  }

  async close(ctx: RequestContext, projectId: string, id: string, note: string | undefined): Promise<SnagDetail> {
    await this.access.get(ctx, projectId);
    await this.locked(ctx, projectId, id, async (tx, s) => {
      if (s.status !== "resolved") throw new ConflictException(`${snagCode(s.number)} has not been marked fixed`);
      if (s.resolvedBy === ctx.identityId) throw new ForbiddenException("Someone else has to check a fix you recorded");
      await tx.update(snags).set({ status: "closed", closedBy: ctx.identityId, closedAt: sql`now()` }).where(and(eq(snags.id, s.id), eq(snags.tenantId, ctx.tenantId)));
      await this.event(tx, ctx, s.id, "closed", note || null);
      await this.tasks.finish(tx, ctx, [s.checkTaskId]);
      await this.audit.record(ctx, { action: "close_snag", entityType: "snag", entityId: s.id, after: { note } }, tx);
    });
    return this.get(ctx, projectId, id);
  }

  async sendBack(ctx: RequestContext, projectId: string, id: string, note: string): Promise<SnagDetail> {
    await this.access.get(ctx, projectId);
    await this.locked(ctx, projectId, id, async (tx, s) => {
      if (s.status === "open") throw new ConflictException(`${snagCode(s.number)} is already open`);
      // The check was not passed: its task is cancelled, not done. The fix task was done when the fix was marked and
      // stays as it is; a new one follows, so the assignee is told again.
      await this.tasks.cancel(tx, ctx, [s.checkTaskId, s.fixTaskId]);
      const [after] = await tx
        .update(snags)
        .set({ status: "open", resolution: null, resolutionRemarks: null, resolvedBy: null, resolvedAt: null, closedBy: null, closedAt: null, reopenedAt: sql`now()`, fixTaskId: null, checkTaskId: null })
        .where(and(eq(snags.id, s.id), eq(snags.tenantId, ctx.tenantId)))
        .returning();
      await this.event(tx, ctx, s.id, s.status === "closed" ? "reopened" : "sent_back", note);
      await this.syncFixTask(tx, ctx, after!);
      await this.audit.record(ctx, { action: "send_back_snag", entityType: "snag", entityId: s.id, before: s, after: { note } }, tx);
    });
    return this.get(ctx, projectId, id);
  }

  async remove(ctx: RequestContext, projectId: string, id: string) {
    await this.access.get(ctx, projectId);
    await this.locked(ctx, projectId, id, async (tx, s) => {
      if (s.status === "closed") throw new ConflictException(`${snagCode(s.number)} is closed and stays on record`);
      // Its photos go first, while the snag still says who they belong to; comments and history follow. Its open tasks,
      // its own and any made by hand on it, are cancelled and stay on record with their notifications.
      await this.media.deleteOwned(ctx, owner(s.id));
      await tx.execute(sql`delete from comments where tenant_id = ${ctx.tenantId} and entity_type = 'snag' and entity_id = ${s.id}`);
      const open = await tx.execute(sql`select id from tasks where tenant_id = ${ctx.tenantId} and entity_type = 'snag' and entity_id = ${s.id} and status = 'open'`);
      await this.tasks.cancel(
        tx,
        ctx,
        (open.rows as { id: string }[]).map((t) => t.id),
      );
      await tx.delete(snags).where(and(eq(snags.id, s.id), eq(snags.tenantId, ctx.tenantId)));
      await this.audit.record(ctx, { action: "delete_snag", entityType: "snag", entityId: s.id, before: s }, tx);
    });
  }

  /** Gives the check of a fix to someone else who may close snags; the new checker is told through the task. */
  async changeChecker(ctx: RequestContext, projectId: string, id: string, checkerId: string): Promise<SnagDetail> {
    await this.access.get(ctx, projectId);
    await this.locked(ctx, projectId, id, async (tx, s) => {
      if (s.status !== "resolved") throw new ConflictException(`${snagCode(s.number)} is not waiting to be checked`);
      if (!this.mayEdit(ctx, s)) throw new ForbiddenException("Only the person who raised it, or someone whose role edits these, can change who checks it");
      if (checkerId === s.resolvedBy) throw new BadRequestException("Someone else has to check a fix: not the person who recorded it");
      const may = await this.refs.people(ctx.tenantId, projectId, "snags", "approve");
      if (!may.some((p) => p.id === checkerId)) throw new BadRequestException("The checker must be a member of this project whose role closes these");
      const who = await memberName(tx, ctx.tenantId, checkerId);
      if (s.checkTaskId) {
        await this.tasks.change(tx, ctx.tenantId, s.checkTaskId, { assigneeId: checkerId }, ctx.identityId);
      } else {
        // Marked fixed before check tasks were given out, or its task was lost: give one now.
        const project = await this.access.get(ctx, projectId);
        const [taskId] = await this.tasks.create(tx, ctx.tenantId, [
          {
            projectId,
            title: checkTitle(s),
            description: s.resolutionRemarks,
            assigneeId: checkerId,
            dueDate: addDays(todayIn(project.timezone), SNAG_CHECK_DAYS),
            entityType: "snag",
            entityId: s.id,
            createdBy: ctx.identityId,
            managedBy: "snag",
          },
        ]);
        await tx.update(snags).set({ checkTaskId: taskId }).where(and(eq(snags.id, s.id), eq(snags.tenantId, ctx.tenantId)));
      }
      await this.event(tx, ctx, s.id, "checker_changed", who ?? null);
      await this.audit.record(ctx, { action: "change_snag_checker", entityType: "snag", entityId: s.id, after: { checkerId } }, tx);
    });
    return this.get(ctx, projectId, id);
  }

  // ---------- Photos ----------

  async uploadPhotos(ctx: RequestContext, projectId: string, id: string, input: SnagPhotoUploadInput) {
    await this.access.get(ctx, projectId);
    const s = await this.find(ctx, projectId, id);
    if (s.status !== "open") throw new ConflictException(`Photos are added while ${snagCode(s.number)} is open`);
    const allowed = input.stage === "before" ? this.mayEdit(ctx, s) : this.mayResolve(ctx, s);
    if (!allowed) throw new ForbiddenException("Your role does not allow adding these photos");
    return this.media.createUploads(ctx, projectId, { entityType: STAGE_TYPE[input.stage], entityIds: [s.id], files: input.files });
  }

  async completePhotos(ctx: RequestContext, projectId: string, id: string, mediaIds: string[]) {
    await this.access.get(ctx, projectId);
    const s = await this.find(ctx, projectId, id);
    if (!this.mayEdit(ctx, s) && !this.mayResolve(ctx, s)) throw new ForbiddenException("Your role does not allow adding these photos");
    return this.media.complete(ctx, projectId, mediaIds, owner(s.id));
  }

  async photoUrl(ctx: RequestContext, projectId: string, id: string, mediaId: string, variant: MediaVariant) {
    await this.access.get(ctx, projectId);
    const s = await this.find(ctx, projectId, id);
    return this.media.url(ctx, projectId, mediaId, variant, owner(s.id));
  }

  // ---------- Report ----------

  async report(ctx: RequestContext, projectId: string, filter: SnagFilter, format: SnagReportFormat) {
    const project = await this.access.get(ctx, projectId);
    const { snags: rows } = await this.list(ctx, projectId, filter);
    const inOrder = [...rows].sort((a, b) => a.number - b.number);
    const { label } = await projectLabels(this.db, ctx.tenantId, projectId);
    const [tenant] = await this.db.select({ name: tenants.name }).from(tenants).where(eq(tenants.id, ctx.tenantId));
    const model = {
      company: tenant!.name,
      projectName: project.name,
      projectCode: project.code,
      date: todayIn(project.timezone),
      timezone: project.timezone,
      summary: summarize(inOrder),
      snags: inOrder,
      label,
      visible: ctx.access.fields,
    };
    const stem = `${label("snag", "many")}-${project.code}-${model.date}`.replace(/[^A-Za-z0-9._-]+/g, "-");
    await this.audit.record(ctx, { action: "export_snags", entityType: "project", entityId: projectId, after: { format, count: inOrder.length, ...filter } });
    if (format === "xlsx") {
      return { bytes: await renderSnagWorkbook(model), fileName: `${stem}.xlsx`, type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" };
    }
    const photos = await this.reportPhotos(ctx, inOrder.map((s) => s.id));
    return { bytes: await renderSnagReport(model, photos), fileName: `${stem}.pdf`, type: "application/pdf" };
  }

  /**
   * The first photos of each side of each snag, as stored thumbnail keys turned into JPEG data URLs (a PDF cannot hold
   * WebP). A photo that cannot be read is left out rather than failing the report.
   */
  private async reportPhotos(ctx: RequestContext, snagIds: string[]) {
    const out = new Map<string, Record<SnagPhotoStage, string[]>>(snagIds.map((id) => [id, { before: [], after: [] }]));
    if (!snagIds.length) return out;
    const res = await this.db.execute(sql`
      select entity_id, entity_type, thumb_key from (
        select l.entity_id, l.entity_type, m.thumb_key,
               row_number() over (partition by l.entity_id, l.entity_type order by m.created_at, m.id) as n,
               count(*) over (partition by l.entity_id, l.entity_type) as total
        from media_links l join media m on m.id = l.media_id and m.tenant_id = l.tenant_id
        where l.tenant_id = ${ctx.tenantId} and l.entity_type in ('snag', 'snag_fix') and m.status = 'ready' and m.thumb_key is not null
          and l.entity_id in (${sql.join(
            snagIds.map((id) => sql`${id}::uuid`),
            sql`, `,
          )})
      ) x
      -- The first of the defect, and the latest of the fix.
      where (entity_type = 'snag' and n <= ${REPORT_PHOTOS}) or (entity_type = 'snag_fix' and n > total - ${REPORT_PHOTOS})
      order by entity_id, entity_type, n
    `);
    const { default: sharp } = await import("sharp");
    const list = res.rows as { entity_id: string; entity_type: string; thumb_key: string }[];
    for (let i = 0; i < list.length; i += 8) {
      const batch = await Promise.all(
        list.slice(i, i + 8).map(async (r) => {
          try {
            const jpeg = await sharp(await this.storage.get(r.thumb_key)).jpeg({ quality: 78 }).toBuffer();
            return { ...r, url: `data:image/jpeg;base64,${jpeg.toString("base64")}` };
          } catch {
            return null;
          }
        }),
      );
      for (const p of batch) if (p) out.get(p.entity_id)![p.entity_type === "snag" ? "before" : "after"].push(p.url);
    }
    return out;
  }

  // ---------- Inside ----------

  private async find(ctx: RequestContext, projectId: string, id: string, db: Db | Tx = this.db): Promise<Row> {
    const [s] = isUuid(id) ? await db.select().from(snags).where(and(eq(snags.id, id), eq(snags.projectId, projectId), eq(snags.tenantId, ctx.tenantId))) : [];
    if (!s) throw new NotFoundException("Not found");
    return s;
  }

  /** Runs a change with the snag's row locked, so two people cannot move it at once. */
  private locked(ctx: RequestContext, projectId: string, id: string, run: (tx: Tx, s: Row) => Promise<void>) {
    return this.db.transaction(async (tx) => {
      await this.find(ctx, projectId, id, tx);
      await tx.execute(sql`select 1 from snags where id = ${id} and tenant_id = ${ctx.tenantId} for update`);
      await run(tx, await this.find(ctx, projectId, id, tx));
    });
  }

  private async checkRefs(ctx: RequestContext, projectId: string, input: SnagUpdateInput) {
    if (input.locationNodeId) {
      const [n] = await this.db
        .select({ id: locationNodes.id })
        .from(locationNodes)
        .where(and(eq(locationNodes.id, input.locationNodeId), eq(locationNodes.projectId, projectId), eq(locationNodes.tenantId, ctx.tenantId)));
      if (!n) throw new BadRequestException("This location is not on the project");
    }
    if (input.boqItemId) {
      const [b] = await this.db
        .select({ id: boqItems.id })
        .from(boqItems)
        .where(and(eq(boqItems.id, input.boqItemId), eq(boqItems.projectId, projectId), eq(boqItems.tenantId, ctx.tenantId)));
      if (!b) throw new BadRequestException("This item is not on the project");
    }
    if (input.partyId) {
      const [p] = await this.db.select({ id: parties.id }).from(parties).where(and(eq(parties.id, input.partyId), eq(parties.tenantId, ctx.tenantId)));
      if (!p) throw new BadRequestException("This company is not in your records");
    }
    if (input.assigneeId) {
      const ok = await this.refs.viewers(ctx.tenantId, projectId, "snags", [input.assigneeId]);
      if (!ok.has(input.assigneeId)) throw new BadRequestException("The assignee must be a member of this project whose role opens these");
    }
  }

  private async event(tx: Tx, ctx: RequestContext, snagId: string, kind: SnagEventKind, note: string | null) {
    await tx.insert(snagEvents).values({ tenantId: ctx.tenantId, snagId, kind, note, actorId: ctx.identityId });
  }

  /**
   * Keeps the assignee's task to fix an open snag in step with it: made, changed, or cancelled when no one is assigned.
   * Its description is the snag's, after what still needs doing when it was sent back.
   */
  private async syncFixTask(tx: Tx, ctx: RequestContext, s: Row) {
    if (!s.assigneeId) {
      await this.tasks.cancel(tx, ctx, [s.fixTaskId]);
      if (s.fixTaskId) await tx.update(snags).set({ fixTaskId: null }).where(and(eq(snags.id, s.id), eq(snags.tenantId, ctx.tenantId)));
      return;
    }
    const title = `Fix ${snagCode(s.number)}: ${s.title}`;
    const description = await this.fixDescription(tx, ctx, s);
    if (s.fixTaskId) {
      await this.tasks.change(tx, ctx.tenantId, s.fixTaskId, { title, description, assigneeId: s.assigneeId, dueDate: s.dueDate }, ctx.identityId);
      return;
    }
    const [taskId] = await this.tasks.create(tx, ctx.tenantId, [
      { projectId: s.projectId, title, description, assigneeId: s.assigneeId, dueDate: s.dueDate, entityType: "snag", entityId: s.id, createdBy: ctx.identityId, managedBy: "snag" },
    ]);
    await tx.update(snags).set({ fixTaskId: taskId }).where(and(eq(snags.id, s.id), eq(snags.tenantId, ctx.tenantId)));
  }

  /** The snag's description, after the note of the last send back when it was sent back. */
  private async fixDescription(tx: Tx, ctx: RequestContext, s: Row) {
    let redo: string | null = null;
    if (s.reopenedAt) {
      const res = await tx.execute(sql`
        select note from snag_events where tenant_id = ${ctx.tenantId} and snag_id = ${s.id} and kind in ('sent_back', 'reopened')
        order by created_at desc, id desc limit 1
      `);
      redo = ((res.rows[0] as { note: string | null } | undefined)?.note ?? null) || null;
    }
    return [redo ? `Still to do: ${redo}` : null, s.description].filter(Boolean).join("\n\n") || null;
  }

  /**
   * A task to check the fix, due a few days on, for one person who may close it: the raiser if they can, else a project
   * manager. Refused when no one but the person who marked it fixed may close it, so a fix never waits unseen.
   */
  private async giveCheckTask(tx: Tx, ctx: RequestContext, s: Row, remarks: string, dueDate: string) {
    const checkers = (await this.refs.people(ctx.tenantId, s.projectId, "snags", "approve")).filter((p) => p.id !== ctx.identityId);
    const checker = checkers.find((p) => p.id === s.createdBy) ?? checkers.find((p) => p.role === "project_manager") ?? checkers[0];
    if (!checker) {
      const { label } = await projectLabels(tx, ctx.tenantId, s.projectId);
      throw new ConflictException(`No one else on this project may close ${label("snag", "many").toLowerCase()}, so no one could check this fix. Ask an admin to give someone that right first.`);
    }
    const [taskId] = await this.tasks.create(tx, ctx.tenantId, [
      { projectId: s.projectId, title: checkTitle(s), description: remarks, assigneeId: checker.id, dueDate, entityType: "snag", entityId: s.id, createdBy: ctx.identityId, managedBy: "snag" },
    ]);
    await tx.update(snags).set({ checkTaskId: taskId }).where(and(eq(snags.id, s.id), eq(snags.tenantId, ctx.tenantId)));
  }
}

const checkTitle = (s: Row) => `Check the fix of ${snagCode(s.number)}: ${s.title}`;

/** Photos of each side of a snag the PDF report shows. */
const REPORT_PHOTOS = 4;

function summarize(rows: SnagRow[]): SnagSummary {
  const count = (status: SnagStatus) => rows.filter((s) => s.status === status).length;
  return { total: rows.length, open: count("open"), resolved: count("resolved"), closed: count("closed"), overdue: rows.filter((s) => s.overdue).length };
}
