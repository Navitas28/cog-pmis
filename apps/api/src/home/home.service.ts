import { Injectable } from "@nestjs/common";
import { aiVarianceLevel, type AttentionKind, type CostCurve, type Settings } from "@pmis/shared";
import { sql } from "drizzle-orm";
import { InjectDb, type Db } from "../common/db.module";
import { todayIn } from "../common/dates";
import type { RequestContext } from "../common/request-context";
import { latestAiEstimates, outdatedByNewer, outdatedByProgress } from "../observations/ai-estimate";
import { liveFigures, periodTotals, snapshotFigures } from "../periods/periods";
import { ProjectsService } from "../projects/projects.service";
import { SettingsService } from "../settings/settings.service";
import { plannedFractionAt } from "../schedule/cost-loading";
import { projectHealth } from "./health";

const r1 = (n: number) => Math.round(n * 10) / 10;
const r2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Portfolio home (domain model 19): every visible project with its status, the money position and what needs
 * attention. Figures come from the same records as the project screens, so numbers match.
 */
@Injectable()
export class HomeService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly projects: ProjectsService,
    private readonly settings: SettingsService,
  ) {}

  async portfolio(ctx: RequestContext) {
    const list = await this.projects.list(ctx);
    const ids = list.map((p) => p.id);
    const idSql = ids.length ? sql.join(ids.map((i) => sql`${i}`), sql`, `) : sql`null`;
    const [settingsBy, plan, cash, pending, overdue, tz, periodRows] = await Promise.all([
      this.settings.forProjects(ctx, ids),
      this.db.execute(sql`
        select b.project_id, bal.planned_value, bal.cost_curve, ba.planned_start, ba.planned_finish
        from baseline_allocations bal
        join baselines b on b.id = bal.baseline_id and b.active
        join baseline_activities ba on ba.baseline_id = bal.baseline_id and ba.activity_id = bal.activity_id
        where b.tenant_id = ${ctx.tenantId} and b.project_id in (${idSql})
          and ba.planned_start is not null and ba.planned_finish is not null
      `),
      this.db.execute(sql`
        select basis, coalesce(sum(amount), 0) as v from cash_transactions
        where tenant_id = ${ctx.tenantId} and project_id in (${idSql}) group by basis
      `),
      this.db.execute(sql`
        select o.project_id, count(*)::int as n from observations o
        where o.tenant_id = ${ctx.tenantId} and o.project_id in (${idSql}) and o.status in ('pending_review', 'shown')
          and not ${outdatedByProgress} and not ${outdatedByNewer}
        group by o.project_id
      `),
      this.db.execute(sql`
        select t.project_id, t.due_date::text as due, p.timezone from tasks t join projects p on p.id = t.project_id
        where t.tenant_id = ${ctx.tenantId} and t.project_id in (${idSql}) and t.status = 'open' and t.due_date is not null and t.period_id is not null
      `),
      this.db.execute(sql`select id, timezone from projects where tenant_id = ${ctx.tenantId} and id in (${idSql})`),
      this.db.execute(sql`
        select distinct on (project_id) id, project_id, kind, start_date::text as start, end_date::text as "end", status, behind_threshold_pct
        from periods where tenant_id = ${ctx.tenantId} and project_id in (${idSql})
        order by project_id, start_date desc
      `),
    ]);

    const timezone = new Map((tz.rows as Record<string, unknown>[]).map((r) => [String(r.id), String(r.timezone)]));
    // Headline date: the first project's site day. Each project's own checks use its own timezone.
    const today = todayIn([...timezone.values()][0] ?? "UTC");
    const plannedValue = new Map<string, number>();
    for (const r of plan.rows as Record<string, unknown>[]) {
      const k = String(r.project_id);
      const on = todayIn(timezone.get(k) ?? "UTC");
      plannedValue.set(k, (plannedValue.get(k) ?? 0) + Number(r.planned_value) * plannedFractionAt(String(r.planned_start), String(r.planned_finish), on, r.cost_curve as CostCurve));
    }
    const pendingBy = new Map((pending.rows as Record<string, unknown>[]).map((r) => [String(r.project_id), Number(r.n)]));
    const overdueBy = new Map<string, number>();
    for (const r of overdue.rows as Record<string, unknown>[]) {
      if (String(r.due) < todayIn(String(r.timezone))) overdueBy.set(String(r.project_id), (overdueBy.get(String(r.project_id)) ?? 0) + 1);
    }
    const latestPeriod = new Map((periodRows.rows as Record<string, unknown>[]).map((r) => [String(r.project_id), { id: String(r.id), kind: String(r.kind), start: String(r.start), end: String(r.end), status: String(r.status), behindThresholdPct: r.behind_threshold_pct === null ? null : Number(r.behind_threshold_pct) }]));

    const projects = await Promise.all(
      list.map(async (p) => {
        const allocated = Number(p.allocatedValue);
        const plannedPercent = plannedValue.has(p.id) && allocated > 0 ? r1((plannedValue.get(p.id)! / allocated) * 100) : null;
        const settings = settingsBy.get(p.id)!;
        const [aiFlags, period] = await Promise.all([this.aiFlags(ctx, p.id, settings), this.periodSummary(ctx, p.id, latestPeriod.get(p.id), settings)]);
        return {
          ...p,
          plannedPercent,
          health: projectHealth({ plannedPercent, achievedPercent: p.progressPercent }, settings),
          aiFlags,
          pendingReview: pendingBy.get(p.id) ?? 0,
          overdueActions: overdueBy.get(p.id) ?? 0,
          period,
        };
      }),
    );

    const basis = new Map((cash.rows as Record<string, unknown>[]).map((r) => [String(r.basis), Number(r.v)]));
    const v = (k: string) => basis.get(k) ?? 0;
    const money = {
      contractValue: r2(list.reduce((s, p) => s + Number(p.boqValue), 0)),
      workDone: r2(list.reduce((s, p) => s + Number(p.achievedValue), 0)),
      billed: r2(v("billed")),
      certified: r2(v("certified")),
      received: r2(v("received")),
      paid: r2(v("paid")),
      receivable: r2(v("certified") - v("received")),
      netCash: r2(v("received") - v("paid")),
    };

    const attention: { kind: AttentionKind; projectId: string; projectName: string; count: number; periodId?: string }[] = [];
    for (const p of projects) {
      const base = { projectId: p.id, projectName: p.name };
      if (p.health === "critical" || p.health === "delayed") attention.push({ kind: p.health, ...base, count: 1 });
      if (p.overdueActions) attention.push({ kind: "overdue_action", ...base, count: p.overdueActions });
      if (p.period?.status === "open" && p.period.end < todayIn(timezone.get(p.id) ?? "UTC")) attention.push({ kind: "period_to_close", ...base, count: 1, periodId: p.period.id });
      if (p.aiFlags) attention.push({ kind: "ai_variance", ...base, count: p.aiFlags });
      if (p.pendingReview) attention.push({ kind: "pending_review", ...base, count: p.pendingReview });
    }
    return { today, projects, money, attention };
  }

  /** Allocations where reported and AI estimate differ by the project's variance threshold or more, either way (the same rule as the screens). */
  private async aiFlags(ctx: RequestContext, projectId: string, settings: Settings) {
    const [ai, allocs] = await Promise.all([
      latestAiEstimates(this.db, ctx.tenantId, projectId),
      this.db.execute(sql`
        select a.id, a.quantity, coalesce((select sum(pe.quantity) from progress_entries pe where pe.allocation_id = a.id and pe.tenant_id = a.tenant_id), 0) as done
        from allocations a where a.project_id = ${projectId} and a.tenant_id = ${ctx.tenantId}
      `),
    ]);
    let n = 0;
    for (const a of allocs.rows as Record<string, unknown>[]) {
      const est = ai.get(String(a.id));
      const qty = Number(a.quantity);
      if (!est || !(qty > 0)) continue;
      const reported = (Math.min(Number(a.done), qty) / qty) * 100;
      if (aiVarianceLevel(reported - est.percent, settings) === "flag") n++;
    }
    return n;
  }

  /** The latest period's target and achieved value, frozen if closed. */
  private async periodSummary(
    ctx: RequestContext,
    projectId: string,
    period: { id: string; kind: string; start: string; end: string; status: string; behindThresholdPct: number | null } | undefined,
    settings: Settings,
  ) {
    if (!period) return null;
    const { behindThresholdPct, ...p } = period;
    const figures = p.status === "closed" ? await snapshotFigures(this.db, ctx.tenantId, p.id) : await liveFigures(this.db, ctx.tenantId, projectId, p.id, p);
    const { targetValue, achievedValue, behind } = periodTotals(figures, behindThresholdPct ?? settings.periodBehindThresholdPct);
    return { ...p, targetValue, achievedValue, behind };
  }
}
