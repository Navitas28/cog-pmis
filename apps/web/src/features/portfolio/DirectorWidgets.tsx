import { Link } from "@tanstack/react-router";
import { LineChart } from "echarts/charts";
import { GridComponent, LegendComponent, MarkLineComponent, TooltipComponent } from "echarts/components";
import * as echarts from "echarts/core";
import { CanvasRenderer } from "echarts/renderers";
import ReactEChartsCore from "echarts-for-react/lib/core";
import { ChevronRight, Stamp } from "lucide-react";
import { useMemo } from "react";
import { Badge, Card, CardBody, CardHeader } from "@/components/ui";
import { useAccess } from "@/features/auth/session";
import { cn } from "@/lib/cn";
import { formatDate, formatMoneyShort } from "@/lib/format";
import { inSentence, useLabels } from "@/lib/labels";
import type { ApprovalRequestRow } from "@/lib/types";
import type { CostRisk, PortfolioHome } from "./home-types";

echarts.use([LineChart, GridComponent, LegendComponent, MarkLineComponent, TooltipComponent, CanvasRenderer]);

const FONT = "'Inter Variable', Inter, ui-sans-serif, system-ui, sans-serif";
const C = { inflowPlan: "#8f87ee", inflow: "#5b50e8", forecast: "#f0a35e", outflowPlan: "#94a3b8", outflow: "#0f766e", grid: "#eef0f4", text: "#616a7a" };

/** Short axis money: "₹1.8 Cr", "₹90 L". */
function axisMoney(v: number): string {
  if (v === 0) return "₹0";
  if (Math.abs(v) >= 1e7) return `₹${Number((v / 1e7).toFixed(2))} Cr`;
  if (Math.abs(v) >= 1e5) return `₹${Number((v / 1e5).toFixed(1))} L`;
  return `₹${Math.round(v).toLocaleString("en-IN")}`;
}
const num = (v: string | null) => (v === null ? null : Number(v));

/** Requests waiting for the caller's decision, newest first, each opening its approval. */
export function ApprovalsCard({ approvals }: { approvals: ApprovalRequestRow[] }) {
  const L = useLabels();
  const seesMoney = useAccess().sees("contract_money");
  return (
    <Card>
      <CardHeader title={`${L("approval", "many")} waiting`} subtitle={approvals.length ? `${approvals.length} waiting for your decision` : undefined} />
      <CardBody className="pt-1">
        {approvals.length === 0 ? (
          <p className="py-4 text-sm text-muted">Nothing waiting for your decision.</p>
        ) : (
          <ul className="divide-y divide-line" aria-label={`${L("approval", "many")} waiting`}>
            {approvals.map((a) => {
              const step = a.steps.find((s) => s.status === "pending");
              return (
                <li key={a.id} className="flex items-start gap-3 py-3" aria-label={a.title}>
                  <Stamp className="mt-0.5 size-4 shrink-0 text-brand-600" />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium">{a.title}</p>
                    <p className="text-[0.8125rem] text-muted">
                      {[a.projectName, seesMoney && a.amount !== null ? formatMoneyShort(a.amount) : null, `sent ${formatDate(a.submittedAt)}`, a.steps.length > 1 && step ? `step ${step.position} of ${a.steps.length}` : null]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                  </div>
                  <Link
                    to="/projects/$projectId/approvals/$requestId"
                    params={{ projectId: a.projectId, requestId: a.id }}
                    aria-label={`Review: ${a.title}`}
                    className="inline-flex h-8 shrink-0 items-center gap-1 rounded-full border border-line bg-white px-3 text-[0.8125rem] font-medium text-brand-600 hover:border-brand-200 hover:bg-brand-50"
                  >
                    Review <ChevronRight className="size-4" />
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </CardBody>
    </Card>
  );
}

/**
 * Cost incurred to date against the budget cost of the work done, per project, worst first. Over budget reads red;
 * within budget green.
 */
export function CostRiskCard({ rows }: { rows: CostRisk[] }) {
  const L = useLabels();
  const shown = rows.filter((r) => r.costOverrunPercent !== null);
  const over = shown.filter((r) => Number(r.costOverrun) > 0).length;
  return (
    <Card>
      <CardHeader title="Cost overrun risk" subtitle={`Cost to date against the budget cost of the work done${shown.length ? ` · ${over} of ${shown.length} over` : ""}`} />
      <CardBody className="pt-1">
        {shown.length === 0 ? (
          <p className="py-4 text-sm text-muted">No work done yet to set against the budget.</p>
        ) : (
          <ul className="divide-y divide-line" aria-label="Cost overrun risk">
            {shown.map((r) => {
              const overBy = Number(r.costOverrun);
              return (
                <li key={r.projectId} className="py-3" aria-label={r.projectName}>
                  <div className="flex items-center justify-between gap-3">
                    <span className="min-w-0 truncate text-sm font-medium text-ink">{r.projectName}</span>
                    <Badge tone={overBy > 0 ? "bad" : "ok"} className="shrink-0">
                      {overBy > 0 ? `${r.costOverrunPercent!.toFixed(1)}% over` : "Within budget"}
                    </Badge>
                  </div>
                  <p className="tabular mt-1 text-[0.8125rem] text-muted">
                    Cost {formatMoneyShort(r.costToDate ?? 0)} against {formatMoneyShort(r.budgetOfWorkDone ?? 0)} budget
                    {overBy > 0 && <span className="font-medium text-bad"> ({formatMoneyShort(overBy)} over)</span>}
                  </p>
                </li>
              );
            })}
          </ul>
        )}
        <p className="mt-2 text-[0.8125rem] text-muted">
          Cost is what {inSentence(L("vendor", "many"))} have invoiced plus other expenses, or what was paid where that is more, before tax.
        </p>
      </CardBody>
    </Card>
  );
}

/**
 * Portfolio cash flow vs budget (domain model 19): cumulative cash in against the baseline's planned value, and
 * cumulative cash out against its budget cost, every project added up. Outflow needs the cost tag (ADR 0019).
 */
export function PortfolioCashFlowCard({ cashFlow }: { cashFlow: NonNullable<PortfolioHome["cashFlow"]> }) {
  const L = useLabels();
  const seesCost = useAccess().sees("cost");
  const t = cashFlow.toDate;
  const option = useMemo(() => {
    const m = cashFlow.months;
    const current = m.find((x) => x.month === cashFlow.currentMonth)?.label;
    // The forecast continues the actual line from the current month on.
    const forecast = m.map((x) => (cashFlow.currentMonth !== null && x.month >= cashFlow.currentMonth ? num(x.inflowForecastCum) : null));
    return {
      animation: false,
      textStyle: { fontFamily: FONT, color: C.text, fontSize: 11 },
      grid: { left: 64, right: 20, top: 48, bottom: 32 },
      legend: { top: 0, left: 0, icon: "roundRect", itemWidth: 12, itemHeight: 12, itemGap: 16, textStyle: { color: C.text, fontSize: 12, fontFamily: FONT } },
      tooltip: {
        trigger: "axis",
        formatter: (params: { seriesName: string; value: number | null; marker: string; axisValueLabel: string }[]) => {
          const rows = params.filter((x) => x.value !== null && x.value !== undefined).map((x) => `${x.marker}${x.seriesName}<span style="float:right;margin-left:16px;font-weight:600">${formatMoneyShort(x.value!)}</span>`);
          return `<div style="min-width:220px"><b>${params[0]?.axisValueLabel ?? ""}</b><br/>${rows.join("<br/>")}</div>`;
        },
      },
      xAxis: { type: "category", data: m.map((x) => x.label), axisTick: { show: false }, axisLine: { lineStyle: { color: C.grid } }, axisLabel: { color: C.text } },
      yAxis: { type: "value", axisLabel: { color: C.text, formatter: axisMoney }, splitLine: { lineStyle: { color: C.grid } } },
      series: [
        {
          name: "Planned in",
          type: "line",
          data: m.map((x) => num(x.inflowBaselineCum)),
          symbol: "none",
          lineStyle: { color: C.inflowPlan, width: 2, type: "dashed" },
          itemStyle: { color: C.inflowPlan },
          markLine: current ? { symbol: "none", silent: true, label: { formatter: "Today", color: C.text }, lineStyle: { color: "#94a3b8", type: "dotted" }, data: [{ xAxis: current }] } : undefined,
        },
        { name: "Received", type: "line", data: m.map((x) => num(x.inflowActualCum)), symbol: "circle", symbolSize: 5, lineStyle: { color: C.inflow, width: 2.5 }, itemStyle: { color: C.inflow } },
        { name: "Forecast in", type: "line", data: forecast, symbol: "none", lineStyle: { color: C.forecast, width: 2, type: "dashed" }, itemStyle: { color: C.forecast } },
        ...(seesCost
          ? [
              { name: "Budget out", type: "line", data: m.map((x) => num(x.outflowBaselineCum)), symbol: "none", lineStyle: { color: C.outflowPlan, width: 2, type: "dashed" }, itemStyle: { color: C.outflowPlan } },
              { name: "Paid", type: "line", data: m.map((x) => num(x.outflowActualCum)), symbol: "circle", symbolSize: 5, lineStyle: { color: C.outflow, width: 2.5 }, itemStyle: { color: C.outflow } },
            ]
          : []),
      ],
    };
  }, [cashFlow, seesCost]);
  const gap = (actual: string | null, plan: string | null) => (actual === null || plan === null ? null : Number(actual) - Number(plan));
  const inGap = t ? gap(t.inflowActualCum, t.inflowBaselineCum) : null;
  const outGap = t ? gap(t.outflowActualCum, t.outflowBaselineCum) : null;
  return (
    <Card>
      <CardHeader title={`${L("cash_flow")} vs budget`} subtitle={`Every ${inSentence(L("project"))}, cumulative: cash received and paid against the ${inSentence(L("baseline"))} plan and budget`} />
      <CardBody>
        {cashFlow.months.length === 0 ? (
          <p className="py-10 text-center text-sm text-muted">{`No ${inSentence(L("baseline"))} and no recorded money movements yet.`}</p>
        ) : (
          <>
            {t && (
              <div className={cn("mb-4 grid gap-3", seesCost ? "sm:grid-cols-2" : "sm:grid-cols-1")}>
                <ToDate label="Received to date" actual={t.inflowActualCum} plan={t.inflowBaselineCum} planLabel="planned" gap={inGap} goodWhenAbove />
                {seesCost && <ToDate label="Paid to date" actual={t.outflowActualCum} plan={t.outflowBaselineCum} planLabel="budget" gap={outGap} goodWhenAbove={false} />}
              </div>
            )}
            <ReactEChartsCore echarts={echarts} option={option} style={{ height: 300 }} notMerge lazyUpdate />
          </>
        )}
      </CardBody>
    </Card>
  );
}

function ToDate({ label, actual, plan, planLabel, gap, goodWhenAbove }: { label: string; actual: string | null; plan: string | null; planLabel: string; gap: number | null; goodWhenAbove: boolean }) {
  const good = gap === null ? null : goodWhenAbove ? gap >= 0 : gap <= 0;
  return (
    <div className="rounded-xl border border-line bg-[#fafafc] px-4 py-3">
      <p className="text-[0.8125rem] text-muted">{label}</p>
      <p className="tabular mt-0.5 text-lg font-semibold text-ink">{formatMoneyShort(actual ?? 0)}</p>
      <p className="tabular text-[0.8125rem] text-muted">
        of {formatMoneyShort(plan ?? 0)} {planLabel}
        {gap !== null && <span className={cn("ml-1.5 font-medium", good ? "text-ok" : "text-bad")}>({`${gap >= 0 ? "+" : "-"}${formatMoneyShort(Math.abs(gap))}`})</span>}
      </p>
    </div>
  );
}
