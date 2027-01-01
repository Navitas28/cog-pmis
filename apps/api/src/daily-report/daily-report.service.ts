import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { can, type CostCurve, type DailyNote, type DailyNoteInput, type DailyProgressSeries, type DailyReport, type DailyReportActivity, type DailyReportLocation, type DailyReportPhoto } from "@pmis/shared";
import { and, eq, sql } from "drizzle-orm";
import { AuditService } from "../common/audit.service";
import { todayIn } from "../common/dates";
import { InjectDb, type Db } from "../common/db.module";
import { isUuid } from "../common/ids";
import type { RequestContext } from "../common/request-context";
import { dailyNotes } from "../db/schema";
import { MediaService, type MediaOwner } from "../media/media.service";
import { openHindrances } from "../periods/hindrances";
import { ProgressService } from "../progress/progress.service";
import { ProjectAccessService } from "../projects/project-access.service";
import { plannedFractionAt } from "../schedule/cost-loading";
import { StorageService } from "../storage/storage.service";
import { projectLabels } from "../common/labels";
import { renderDailyReport, type ReportImages, type ReportVersion } from "./daily-report-pdf";

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const DAY = 86_400_000;
export const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const round = (n: number, places: number) => Math.round(n * 10 ** places) / 10 ** places;
const clean = (v: string | null | undefined) => (v && v.trim() ? v.trim() : null);

const ownerOf = (id: string): MediaOwner => ({ types: ["daily_note"], id });

/**
 * The daily report (domain model 12.5, ADR 0041): derived on every read from the progress entries of the day, the
 * schedule links and the active baseline, with the site team's optional notes next to it. No progress figure is stored.
 */
@Injectable()
export class DailyReportService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly access: ProjectAccessService,
    private readonly audit: AuditService,
    private readonly progress: ProgressService,
    private readonly media: MediaService,
    private readonly storage: StorageService,
  ) {}

  /** The day asked for, today at the site when none is given; never a day that has not started. */
  private dayOf(date: string | undefined, timezone: string): string {
    const today = todayIn(timezone);
    if (date === undefined) return today;
    if (!ISO.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`))) throw new BadRequestException("Use a date as YYYY-MM-DD");
    if (date > today) throw new BadRequestException("A report is for a day that has started");
    return date;
  }

  // ---------- The report ----------

  async report(ctx: RequestContext, projectId: string, date?: string): Promise<DailyReport> {
    const project = await this.access.get(ctx, projectId);
    const day = this.dayOf(date, project.timezone);
    const isToday = day === todayIn(project.timezone);
    const t = ctx.tenantId;

    const [now, before, entryRes, notes] = await Promise.all([this.progress.locations(ctx, projectId, day), this.progress.locations(ctx, projectId, addDays(day, -1)), this.entriesOf(t, projectId, day), this.notes(ctx, projectId, day)]);
    const total = (r: Awaited<ReturnType<ProgressService["locations"]>>) => {
      const roots = r.locations.filter((l) => !l.parentId);
      const value = roots.reduce((s, l) => s + Number(l.value), 0);
      return { value, achieved: roots.reduce((s, l) => s + Number(l.achievedValue), 0), planned: roots.reduce((s, l) => s + Number(l.plannedValue), 0) };
    };
    const a = total(now);
    const b = total(before);
    const achievedPercent = a.value > 0 ? round((a.achieved / a.value) * 100, 1) : null;
    const plannedPercent = now.hasPlan && a.value > 0 ? round((a.planned / a.value) * 100, 1) : null;

    const [activities, unlinked, observations, hindrances, progressPhotos] = await Promise.all([
      this.activitiesOf(t, projectId, day),
      this.unlinkedShare(t, projectId),
      can(ctx.access, "observations", "view") ? this.observationsOf(t, projectId, day, project.timezone) : Promise.resolve([]),
      isToday ? openHindrances(this.db, t, projectId, day) : Promise.resolve([]),
      this.media.forEntities(ctx, "progress_entry", entryRes.entryIds),
    ]);

    const photos: DailyReportPhoto[] = [];
    for (const [entryId, list] of progressPhotos) for (const p of list) photos.push({ id: p.id, source: "progress", caption: entryRes.captionOf.get(entryId) ?? null });
    const seen = new Set<string>();
    const unique = photos.filter((p) => (seen.has(p.id) ? false : (seen.add(p.id), true)));

    return {
      date: day,
      project: { code: project.code, name: project.name },
      isToday,
      hasPlan: now.hasPlan,
      achievedPercent,
      plannedPercent,
      gapPoints: achievedPercent !== null && plannedPercent !== null ? round(achievedPercent - plannedPercent, 1) : null,
      todayPoints: a.value > 0 ? round((a.achieved / a.value - b.achieved / (b.value || a.value)) * 100, 2) : null,
      entryCount: entryRes.entryIds.length,
      locations: entryRes.locations,
      activities,
      unlinkedPercent: unlinked,
      photos: unique,
      notes,
      observations,
      hindrances: hindrances.map((h) => ({ title: h.task.title, itemCode: h.itemCode, locationName: h.locationName, dueDate: h.task.dueDate, overdue: h.task.overdue })),
    };
  }

  /** The day's progress entries grouped by location, with each allocation's cumulative figure as of that day. */
  private async entriesOf(tenantId: string, projectId: string, day: string) {
    const res = await this.db.execute(sql`
      select pe.id as entry_id, pe.quantity, a.id as allocation_id, a.quantity as allocated, a.layer, b.code, b.name, b.unit,
             n.id as location_id, n.name as location_name, n.path::text as path, pn.name as parent_name,
             coalesce((select sum(x.quantity) from progress_entries x where x.allocation_id = a.id and x.tenant_id = a.tenant_id and x.work_date <= ${day}), 0) as done
      from progress_entries pe
      join allocations a on a.id = pe.allocation_id and a.tenant_id = pe.tenant_id
      join boq_items b on b.id = a.boq_item_id and b.tenant_id = a.tenant_id
      join location_nodes n on n.id = a.location_node_id and n.tenant_id = a.tenant_id
      left join location_nodes pn on pn.id = n.parent_id and pn.tenant_id = n.tenant_id
      where pe.project_id = ${projectId} and pe.tenant_id = ${tenantId} and pe.work_date = ${day}
      order by n.path, b.code, pe.created_at
    `);
    const rows = res.rows as Record<string, unknown>[];
    const byLocation = new Map<string, DailyReportLocation & { path: string; byAllocation: Map<string, DailyReportLocation["items"][number]> }>();
    const captionOf = new Map<string, string>();
    for (const r of rows) {
      const lid = String(r.location_id);
      const loc = byLocation.get(lid) ?? { locationId: lid, name: String(r.location_name), parent: (r.parent_name as string) ?? null, items: [] as DailyReportLocation["items"], path: String(r.path), byAllocation: new Map() };
      byLocation.set(lid, loc);
      const aid = String(r.allocation_id);
      const allocated = Number(r.allocated);
      const done = Math.min(Number(r.done), allocated);
      let item = loc.byAllocation.get(aid);
      if (!item) {
        item = { itemCode: String(r.code), itemName: String(r.name), unit: (r.unit as string) ?? null, layer: (r.layer as string) ?? null, today: 0, done: round(Number(r.done), 4), allocated, percent: allocated > 0 ? round((done / allocated) * 100, 1) : null };
        loc.byAllocation.set(aid, item);
        loc.items.push(item);
      }
      item.today = round(item.today + Number(r.quantity), 4);
      captionOf.set(String(r.entry_id), `${r.code} ${r.name}, ${r.location_name}`);
    }
    const locations = [...byLocation.values()].sort((x, y) => x.path.localeCompare(y.path)).map(({ locationId, name, parent, items }) => ({ locationId, name, parent, items }));
    return { locations, entryIds: rows.map((r) => String(r.entry_id)), captionOf };
  }

  /** Activities whose linked work moved that day, with their done and planned percent as of the day. */
  private async activitiesOf(tenantId: string, projectId: string, day: string): Promise<DailyReportActivity[]> {
    const res = await this.db.execute(sql`
      with links as (
        select aa.activity_id, aa.allocation_id, aa.weight / sum(aa.weight) over (partition by aa.allocation_id) as share
        from activity_allocations aa join activities act on act.id = aa.activity_id and act.tenant_id = aa.tenant_id
        where act.project_id = ${projectId} and act.tenant_id = ${tenantId} and not act.is_summary
      ), moved as (
        select distinct l.activity_id from links l join progress_entries pe on pe.allocation_id = l.allocation_id and pe.tenant_id = ${tenantId} where pe.work_date = ${day}
      )
      select l.activity_id, act.name, coalesce(nullif(act.source_fields->>'wbsCode', ''), act.wbs) as code,
             sum(a.quantity * coalesce(b.rate, 0) * l.share) as value,
             sum(least(coalesce(d.done, 0), a.quantity) * coalesce(b.rate, 0) * l.share) as achieved,
             sum(least(coalesce(d.before, 0), a.quantity) * coalesce(b.rate, 0) * l.share) as achieved_before
      from links l
      join moved m on m.activity_id = l.activity_id
      join activities act on act.id = l.activity_id and act.tenant_id = ${tenantId}
      join allocations a on a.id = l.allocation_id and a.tenant_id = ${tenantId}
      join boq_items b on b.id = a.boq_item_id and b.tenant_id = a.tenant_id
      left join (
        select allocation_id, sum(quantity) filter (where work_date <= ${day}) as done, sum(quantity) filter (where work_date < ${day}) as before
        from progress_entries where project_id = ${projectId} and tenant_id = ${tenantId} group by allocation_id
      ) d on d.allocation_id = a.id
      group by l.activity_id, act.name, act.source_fields, act.wbs
    `);
    const rows = res.rows as Record<string, unknown>[];
    if (!rows.length) return [];
    const ids = rows.map((r) => String(r.activity_id));
    const plan = await this.db.execute(sql`
      select bal.activity_id, bal.planned_value, bal.cost_curve, ba.planned_start::text as planned_start, ba.planned_finish::text as planned_finish
      from baseline_allocations bal
      join baselines bs on bs.id = bal.baseline_id and bs.tenant_id = bal.tenant_id and bs.active
      join baseline_activities ba on ba.baseline_id = bal.baseline_id and ba.activity_id = bal.activity_id and ba.tenant_id = bal.tenant_id
      where bs.project_id = ${projectId} and bs.tenant_id = ${tenantId} and ba.planned_start is not null and ba.planned_finish is not null
        and bal.activity_id in (${sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)})
    `);
    const planned = new Map<string, { value: number; done: number }>();
    for (const p of plan.rows as Record<string, unknown>[]) {
      const k = String(p.activity_id);
      const v = Number(p.planned_value);
      const cur = planned.get(k) ?? { value: 0, done: 0 };
      cur.value += v;
      cur.done += v * plannedFractionAt(String(p.planned_start), String(p.planned_finish), day, p.cost_curve as CostCurve);
      planned.set(k, cur);
    }
    return rows
      .map((r) => {
        const value = Number(r.value);
        const pl = planned.get(String(r.activity_id));
        return {
          id: String(r.activity_id),
          code: String(r.code),
          name: String(r.name),
          todayPoints: value > 0 ? round(((Number(r.achieved) - Number(r.achieved_before)) / value) * 100, 2) : null,
          donePercent: value > 0 ? round((Number(r.achieved) / value) * 100, 1) : null,
          plannedPercent: pl && pl.value > 0 ? round((pl.done / pl.value) * 100, 1) : null,
        };
      })
      .sort((x, y) => x.code.localeCompare(y.code, undefined, { numeric: true }));
  }

  /** Allocated value no schedule activity is linked to, in percent of the allocated value. */
  private async unlinkedShare(tenantId: string, projectId: string): Promise<number | null> {
    const res = await this.db.execute(sql`
      select coalesce(sum(a.quantity * coalesce(b.rate, 0)), 0) as total,
             coalesce(sum(a.quantity * coalesce(b.rate, 0)) filter (where not exists (select 1 from activity_allocations aa where aa.allocation_id = a.id and aa.tenant_id = a.tenant_id)), 0) as unlinked
      from allocations a join boq_items b on b.id = a.boq_item_id and b.tenant_id = a.tenant_id
      where a.project_id = ${projectId} and a.tenant_id = ${tenantId}
    `);
    const r = res.rows[0] as { total: string; unlinked: string };
    return Number(r.total) > 0 ? round((Number(r.unlinked) / Number(r.total)) * 100, 1) : null;
  }

  private async observationsOf(tenantId: string, projectId: string, day: string, timezone: string) {
    const res = await this.db.execute(sql`
      select o.id, o.estimated_percent, o.confidence, o.status, b.code, concat_ws(' · ', (select pn.name from location_nodes pn where pn.id = n.parent_id and pn.tenant_id = n.tenant_id), n.name) as location_name
      from observations o
      left join allocations a on a.id = o.allocation_id and a.tenant_id = o.tenant_id
      left join boq_items b on b.id = a.boq_item_id and b.tenant_id = o.tenant_id
      join location_nodes n on n.id = o.location_node_id and n.tenant_id = o.tenant_id
      where o.project_id = ${projectId} and o.tenant_id = ${tenantId} and (o.captured_at at time zone ${timezone})::date = ${day}::date
      order by o.captured_at limit 50
    `);
    return (res.rows as Record<string, unknown>[]).map((r) => ({ id: String(r.id), locationName: String(r.location_name), itemCode: (r.code as string) ?? null, estimatedPercent: Number(r.estimated_percent), confidence: Number(r.confidence), status: String(r.status) }));
  }

  /** Points of the project done per day, by value, with the running total: the daily progress chart. */
  async series(ctx: RequestContext, projectId: string, date?: string, days = 30): Promise<DailyProgressSeries> {
    const project = await this.access.get(ctx, projectId);
    const to = this.dayOf(date, project.timezone);
    const n = Math.min(Math.max(Math.trunc(days) || 30, 1), 366);
    const from = addDays(to, -(n - 1));
    const [per, total] = await Promise.all([
      this.db.execute(sql`
        select pe.work_date::text as d, sum(pe.quantity * coalesce(b.rate, 0)) as v
        from progress_entries pe join allocations a on a.id = pe.allocation_id and a.tenant_id = pe.tenant_id join boq_items b on b.id = a.boq_item_id and b.tenant_id = a.tenant_id
        where pe.project_id = ${projectId} and pe.tenant_id = ${ctx.tenantId} and pe.work_date <= ${to}
        group by 1
      `),
      this.db.execute(sql`
        select coalesce(sum(a.quantity * coalesce(b.rate, 0)), 0) as total from allocations a join boq_items b on b.id = a.boq_item_id and b.tenant_id = a.tenant_id
        where a.project_id = ${projectId} and a.tenant_id = ${ctx.tenantId}
      `),
    ]);
    const value = Number((total.rows[0] as { total: string }).total);
    const byDay = new Map((per.rows as { d: string; v: string }[]).map((r) => [r.d, Number(r.v)]));
    let cumulative = 0;
    for (const [d, v] of byDay) if (d < from) cumulative += v;
    const out: DailyProgressSeries["days"] = [];
    for (let d = from; d <= to; d = addDays(d, 1)) {
      const v = byDay.get(d) ?? 0;
      cumulative += v;
      out.push({ date: d, points: value > 0 ? round((v / value) * 100, 2) : 0, cumulative: value > 0 ? round((cumulative / value) * 100, 2) : 0 });
    }
    return { from, to, days: out };
  }

  /** The report as a PDF, with up to 12 photos (notes first) turned into JPEG. A photo that cannot be read is left out. */
  async pdf(ctx: RequestContext, projectId: string, date: string | undefined, version: ReportVersion) {
    const report = await this.report(ctx, projectId, date);
    const ids = [...new Set([...report.notes.flatMap((n) => n.photos.map((p) => p.id)), ...report.photos.map((p) => p.id)])].slice(0, 12);
    const images: ReportImages = new Map();
    if (ids.length) {
      const res = await this.db.execute(sql`select id, thumb_key from media where tenant_id = ${ctx.tenantId} and status = 'ready' and thumb_key is not null and id in (${sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)})`);
      const { default: sharp } = await import("sharp");
      for (const r of res.rows as { id: string; thumb_key: string }[]) {
        try {
          const jpeg = await sharp(await this.storage.get(r.thumb_key)).jpeg({ quality: 78 }).toBuffer();
          images.set(String(r.id), `data:image/jpeg;base64,${jpeg.toString("base64")}`);
        } catch {
          // Left out of the PDF rather than failing the report.
        }
      }
    }
    const { label } = await projectLabels(this.db, ctx.tenantId, projectId);
    const pdf = await renderDailyReport(report, version, images, label);
    await this.audit.record(ctx, { action: "export_daily_report", entityType: "project", entityId: projectId, after: { date: report.date, version } });
    return { pdf, fileName: `daily-report-${report.project.code}-${report.date}${version === "customer" ? "-customer" : ""}.pdf`.replace(/[^\w.-]+/g, "-") };
  }

  // ---------- Notes ----------

  /** Everyone's notes of a day, oldest first, with their photos. */
  async notes(ctx: RequestContext, projectId: string, day: string): Promise<DailyNote[]> {
    const res = await this.db.execute(sql`
      select n.id, n.note_date::text as note_date, n.today_work, n.blockers, n.tomorrow_plan, n.created_by, n.updated_at, i.name as author
      from daily_notes n left join identities i on i.id = n.created_by
      where n.project_id = ${projectId} and n.tenant_id = ${ctx.tenantId} and n.note_date = ${day} order by n.created_at, n.id
    `);
    const rows = res.rows as Record<string, unknown>[];
    const photos = await this.media.forEntities(ctx, "daily_note", rows.map((r) => String(r.id)));
    const manages = !!ctx.access.permissions.projects?.includes("edit");
    return rows.map((r) => ({
      id: String(r.id),
      date: String(r.note_date),
      author: r.created_by ? { id: String(r.created_by), name: String(r.author) } : null,
      todayWork: (r.today_work as string) ?? null,
      blockers: (r.blockers as string) ?? null,
      tomorrowPlan: (r.tomorrow_plan as string) ?? null,
      photos: (photos.get(String(r.id)) ?? []).map((p) => ({ id: p.id, fileName: p.fileName, takenAt: p.takenAt })),
      canEdit: manages || (r.created_by !== null && String(r.created_by) === ctx.identityId),
      updatedAt: new Date(r.updated_at as string).toISOString(),
    }));
  }

  async listNotes(ctx: RequestContext, projectId: string, date?: string): Promise<DailyNote[]> {
    const project = await this.access.get(ctx, projectId);
    return this.notes(ctx, projectId, this.dayOf(date, project.timezone));
  }

  /** Saves the caller's own note for a day: one per person per day, every text optional. Clearing a note keeps its photos. */
  async saveNote(ctx: RequestContext, projectId: string, input: DailyNoteInput): Promise<DailyNote> {
    const project = await this.access.get(ctx, projectId);
    const day = this.dayOf(input.date, project.timezone);
    if (!ctx.identityId) throw new ForbiddenException("Notes are written by people, not by integrations");
    const values = { todayWork: clean(input.todayWork), blockers: clean(input.blockers), tomorrowPlan: clean(input.tomorrowPlan) };
    const id = await this.db.transaction(async (tx) => {
      const [row] = await tx
        .insert(dailyNotes)
        .values({ tenantId: ctx.tenantId, projectId, noteDate: day, createdBy: ctx.identityId, ...values })
        .onConflictDoUpdate({ target: [dailyNotes.projectId, dailyNotes.noteDate, dailyNotes.createdBy], set: { ...values, updatedAt: new Date() } })
        .returning({ id: dailyNotes.id });
      await this.audit.record(ctx, { action: "save", entityType: "daily_note", entityId: row!.id, after: { date: day, ...values } }, tx);
      return row!.id;
    });
    return (await this.notes(ctx, projectId, day)).find((n) => n.id === id)!;
  }

  /** A note the caller wrote, or any note for someone who manages the project. */
  private async editable(ctx: RequestContext, projectId: string, id: string) {
    await this.access.get(ctx, projectId);
    if (!isUuid(id)) throw new NotFoundException("Daily note not found");
    const [row] = await this.db.select().from(dailyNotes).where(and(eq(dailyNotes.id, id), eq(dailyNotes.projectId, projectId), eq(dailyNotes.tenantId, ctx.tenantId)));
    if (!row) throw new NotFoundException("Daily note not found");
    const manages = !!ctx.access.permissions.projects?.includes("edit");
    if (!manages && (row.createdBy === null || row.createdBy !== ctx.identityId)) throw new ForbiddenException("Only the author or a project manager can change this note");
    return row;
  }

  async removeNote(ctx: RequestContext, projectId: string, id: string) {
    const row = await this.editable(ctx, projectId, id);
    await this.media.deleteOwned(ctx, ownerOf(row.id));
    await this.db.transaction(async (tx) => {
      await tx.delete(dailyNotes).where(and(eq(dailyNotes.id, row.id), eq(dailyNotes.tenantId, ctx.tenantId)));
      await this.audit.record(ctx, { action: "delete", entityType: "daily_note", entityId: row.id, before: row }, tx);
    });
  }

  async startPhotos(ctx: RequestContext, projectId: string, id: string, files: { fileName: string; size: number; contentType: "image/jpeg" | "image/png" | "image/webp" }[]) {
    const row = await this.editable(ctx, projectId, id);
    return this.media.createUploads(ctx, projectId, { entityType: "daily_note", entityIds: [row.id], files });
  }

  async completePhotos(ctx: RequestContext, projectId: string, id: string, mediaIds: string[]) {
    const row = await this.editable(ctx, projectId, id);
    const done = await this.media.complete(ctx, projectId, mediaIds, ownerOf(row.id));
    await this.db.update(dailyNotes).set({ updatedAt: new Date() }).where(and(eq(dailyNotes.id, row.id), eq(dailyNotes.tenantId, ctx.tenantId)));
    return done;
  }

  /** Removes one photo from a note the caller may change. */
  async removePhoto(ctx: RequestContext, projectId: string, id: string, mediaId: string) {
    const row = await this.editable(ctx, projectId, id);
    if (!isUuid(mediaId)) throw new NotFoundException("Photo not found");
    const linked = await this.db.execute(sql`select 1 from media_links where media_id = ${mediaId} and entity_type = 'daily_note' and entity_id = ${row.id} and tenant_id = ${ctx.tenantId}`);
    if (!linked.rows.length) throw new ConflictException("This photo is not on this note");
    await this.media.deleteOne(ctx, mediaId);
  }
}
