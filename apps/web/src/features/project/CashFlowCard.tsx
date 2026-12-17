import { decimal, FORECAST_BASES, FORECAST_BASIS_LABELS, type ForecastBasis } from "@pmis/shared";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";
import { BarChart, LineChart } from "echarts/charts";
import { GridComponent, LegendComponent, MarkLineComponent, TooltipComponent } from "echarts/components";
import * as echarts from "echarts/core";
import { CanvasRenderer } from "echarts/renderers";
import ReactEChartsCore from "echarts-for-react/lib/core";
import { Fragment, useMemo, useState } from "react";
import { Dropdown } from "@/components/dropdown";
import { Card, CardBody, CardHeader, ErrorNote, PageLoading, Segmented } from "@/components/ui";
import { useAccess } from "@/features/auth/session";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { formatDate, formatMoneyShort } from "@/lib/format";
import { inSentence, useLabels } from "@/lib/labels";
import { BASIS_COLOR } from "@/features/cashflow/basis";
import type { CashFlow, CashFlowPeriod, CashFlowValues } from "@/lib/types";

echarts.use([BarChart, LineChart, GridComponent, LegendComponent, MarkLineComponent, TooltipComponent, CanvasRenderer]);

const C = { baseline: "#b9b3f6", baselineLine: "#8f87ee", actual: "#5b50e8", forecast: "#f0a35e", net: "#15803d", grid: "#eef0f4", text: "#616a7a" };

const FONT = "'Inter Variable', Inter, ui-sans-serif, system-ui, sans-serif";
const INFLOW = [
  { value: "billed", label: "Billed" },
  { value: "certified", label: "Certified" },
  { value: "received", label: "Received" },
] as const;
const OUTFLOW = [
  { value: "paid", label: "Paid" },
  { value: "invoiced", label: "Invoiced" },
  { value: "committed", label: "Committed" },
] as const;

/** Short axis money: "₹1.8 Cr", "₹90 L". */
function axisMoney(v: number): string {
  if (v === 0) return "₹0";
  if (Math.abs(v) >= 1e7) return `₹${Number((v / 1e7).toFixed(2))} Cr`;
  if (Math.abs(v) >= 1e5) return `₹${Number((v / 1e5).toFixed(1))} L`;
  return `₹${Math.round(v).toLocaleString("en-IN")}`;
}

/**
 * Cash flow vs baseline (domain model 13.1): monthly, quarterly or yearly (April to March), with a chart
 * (period bars, cumulative lines) and a table of baseline, actual and forecast for inflow, outflow and net cash.
 * Shown to roles that see contract money; outflow needs the cost tag and net cash the margin tag (ADR 0019).
 */
export function CashFlowCard({ projectId }: { projectId: string }) {
  const L = useLabels();
  const { sees } = useAccess();
  const flows = { outflow: sees("cost"), net: sees("margin") };
  const [granularity, setGranularity] = useState<CashFlow["granularity"]>("month");
  const [inflowBasis, setInflowBasis] = useState<CashFlow["inflowBasis"]>("received");
  const [outflowBasis, setOutflowBasis] = useState<CashFlow["outflowBasis"]>("paid");
  const [cumulative, setCumulative] = useState<"period" | "cumulative">("period");
  const cf = useQuery({
    queryKey: ["cash-flow", projectId, granularity, inflowBasis, outflowBasis],
    queryFn: () => api.get<CashFlow>(`/projects/${projectId}/cash-flow?granularity=${granularity}&inflowBasis=${inflowBasis}&outflowBasis=${outflowBasis}`),
    placeholderData: (prev) => prev,
  });

  return (
    <Card>
      <CardHeader
        title={L("cash_flow")}
        subtitle={
          cf.data
            ? `${cf.data.baseline ? `${L("baseline")}: ${cf.data.baseline.name}, cost-loaded.` : `No ${inSentence(L("baseline"))} yet.`} Forecast: received to date, then each bill on its ${inSentence(L("payment_terms"))} and the work left on its projected dates.`
            : undefined
        }
        actions={
          <Segmented
            value={granularity}
            onChange={setGranularity}
            options={[
              { value: "month", label: "Monthly" },
              { value: "quarter", label: "Quarterly" },
              { value: "year", label: "Yearly" },
            ]}
          />
        }
      />
      <CardBody>
        <div className="mb-4 flex flex-wrap items-end gap-4">
          <div className="w-44">
            <span className="mb-1 block text-[0.8125rem] text-muted">Inflow actual</span>
            <Dropdown ariaLabel="Inflow actual basis" value={inflowBasis} onChange={setInflowBasis} options={INFLOW} />
          </div>
          {flows.outflow && (
            <div className="w-44">
              <span className="mb-1 block text-[0.8125rem] text-muted">Outflow actual</span>
              <Dropdown ariaLabel="Outflow actual basis" value={outflowBasis} onChange={setOutflowBasis} options={OUTFLOW} />
            </div>
          )}
          <span className="pb-2.5 text-[0.8125rem] text-muted">{granularity === "month" ? "Calendar months" : "Financial year April to March"}</span>
        </div>
        {cf.data && <ForecastStrip data={cf.data} projectId={projectId} />}
        {cf.isLoading ? (
          <PageLoading />
        ) : cf.error ? (
          <ErrorNote error={cf.error} />
        ) : cf.data!.periods.length === 0 ? (
          <p className="py-10 text-center text-sm text-muted">
            {cf.data!.baseline
              ? `${cf.data!.baseline.name} plans dates only, with no value of linked work, and no money movements are recorded yet. The ${inSentence(L("cash_flow"))} appears once a ${inSentence(L("baseline"))} is frozen with linked work that has quantities and rates, or money is recorded.`
              : `No ${inSentence(L("baseline"))} and no recorded money movements yet.`}
          </p>
        ) : (
          <>
            <CashFlowChart data={cf.data!} baselineLabel={L("baseline")} showNet={flows.net} />
            <div className="mb-3 mt-6 flex items-center justify-between gap-4">
              <h3 className="text-[0.9375rem] font-semibold">Table</h3>
              <Segmented
                value={cumulative}
                onChange={setCumulative}
                options={[
                  { value: "period", label: "Per period" },
                  { value: "cumulative", label: "Cumulative" },
                ]}
              />
            </div>
            <CashFlowTable data={cf.data!} cumulative={cumulative === "cumulative"} flows={flows} />
          </>
        )}
      </CardBody>
    </Card>
  );
}

/** Chart values are numbers; amounts arrive as exact decimal strings. */
const num = (v: string | null) => (v === null ? null : Number(v));

/** What the forecast still expects, by what it rests on, with a link to every line. */
function ForecastStrip({ data, projectId }: { data: CashFlow; projectId: string }) {
  const L = useLabels();
  const t = data.forecast.totals.inflow;
  return (
    <div className="mb-5 flex flex-wrap items-center gap-x-6 gap-y-2 rounded-xl border border-line bg-[#fafafc] px-4 py-3 text-[0.8125rem]" aria-label="Forecast by basis">
      <span className="font-semibold text-ink">Still expected from {formatDate(data.forecast.dataDate)}</span>
      {FORECAST_BASES.map((b) => (
        <span key={b} className="inline-flex items-center gap-2 text-muted">
          <span className="size-2.5 rounded-full" style={{ background: BASIS_COLOR[b] }} />
          {FORECAST_BASIS_LABELS[b]}
          <span className="tabular font-semibold text-ink">{formatMoneyShort(t[b])}</span>
        </span>
      ))}
      <Link to="/projects/$projectId/cash-forecast" params={{ projectId }} className="ml-auto inline-flex items-center gap-1 font-medium text-brand-700 hover:underline">
        {L("cash_forecast")} lines <ArrowRight className="size-3.5" />
      </Link>
    </div>
  );
}

function CashFlowChart({ data, baselineLabel, showNet }: { data: CashFlow; baselineLabel: string; showNet: boolean }) {
  const option = useMemo(() => {
    const p = data.periods;
    const current = p.find((x) => x.firstMonth <= data.currentMonth && data.currentMonth <= x.lastMonth)?.label;
    return {
      animation: false,
      textStyle: { fontFamily: FONT, color: C.text, fontSize: 11 },
      grid: { left: 72, right: 72, top: 72, bottom: 36 },
      legend: { top: 0, left: 0, icon: "roundRect", itemWidth: 12, itemHeight: 12, itemGap: 18, textStyle: { color: C.text, fontSize: 12, fontFamily: FONT } },
      tooltip: {
        trigger: "axis",
        formatter: (params: { seriesName: string; value: number | null; marker: string; axisValueLabel: string }[]) => {
          const rows = params.map((x) => `${x.marker}${x.seriesName}<span style="float:right;margin-left:16px;font-weight:600">${x.value === null || x.value === undefined ? "-" : formatMoneyShort(x.value)}</span>`);
          return `<div style="min-width:240px"><b>${params[0]?.axisValueLabel ?? ""}</b><br/>${rows.join("<br/>")}</div>`;
        },
      },
      xAxis: { type: "category", data: p.map((x) => x.label), axisTick: { show: false }, axisLine: { lineStyle: { color: C.grid } }, axisLabel: { color: C.text } },
      // Period amounts on the left, cumulative amounts on the right, so monthly bars stay readable.
      yAxis: [
        { type: "value", name: "Per period", nameTextStyle: { color: C.text, align: "left" }, axisLabel: { color: C.text, formatter: axisMoney }, splitLine: { lineStyle: { color: C.grid } } },
        { type: "value", name: "Cumulative", nameTextStyle: { color: C.text, align: "right" }, axisLabel: { color: C.text, formatter: axisMoney }, splitLine: { show: false } },
      ],
      series: [
        { name: `${baselineLabel} inflow`, type: "bar", data: p.map((x) => num(x.inflow.baseline)), itemStyle: { color: C.baseline, borderRadius: [3, 3, 0, 0] }, barGap: "10%", barMaxWidth: 16 },
        { name: "Actual inflow", type: "bar", data: p.map((x) => num(x.inflow.actual)), itemStyle: { color: C.actual, borderRadius: [3, 3, 0, 0] }, barMaxWidth: 16 },
        {
          name: `${baselineLabel} cumulative`,
          type: "line",
          yAxisIndex: 1,
          data: p.map((x) => num(x.inflow.baselineCum)),
          symbol: "none",
          lineStyle: { color: C.baselineLine, width: 2.5, type: "dashed" },
          itemStyle: { color: C.baselineLine },
          markLine: current
            ? { symbol: "none", silent: true, label: { formatter: "Today", color: C.text }, lineStyle: { color: "#94a3b8", type: "dotted" }, data: [{ xAxis: current }] }
            : undefined,
        },
        { name: "Actual cumulative", type: "line", yAxisIndex: 1, data: p.map((x) => num(x.inflow.actualCum)), symbol: "circle", symbolSize: 5, lineStyle: { color: C.actual, width: 2.5 }, itemStyle: { color: C.actual } },
        { name: "Forecast cumulative", type: "line", yAxisIndex: 1, data: p.map((x) => num(x.inflow.forecastCum)), symbol: "none", lineStyle: { color: C.forecast, width: 2, type: "dashed" }, itemStyle: { color: C.forecast } },
        ...(showNet
          ? [{ name: "Net cash cumulative", type: "line", yAxisIndex: 1, data: p.map((x) => num(x.net.actualCum)), symbol: "none", lineStyle: { color: C.net, width: 2 }, itemStyle: { color: C.net } }]
          : []),
      ],
    };
  }, [data, baselineLabel, showNet]);
  return <ReactEChartsCore echarts={echarts} option={option} style={{ height: 340 }} notMerge lazyUpdate />;
}

const TABLE_ROWS: { group: string; flow: "inflow" | "outflow" | "net"; key: "baseline" | "actual" | "forecast"; label: string }[] = [
  { group: "Inflow", flow: "inflow", key: "baseline", label: "baseline" },
  { group: "Inflow", flow: "inflow", key: "actual", label: "Actual" },
  { group: "Inflow", flow: "inflow", key: "forecast", label: "Forecast" },
  { group: "Outflow", flow: "outflow", key: "baseline", label: "baseline" },
  { group: "Outflow", flow: "outflow", key: "actual", label: "Actual" },
  { group: "Outflow", flow: "outflow", key: "forecast", label: "Forecast" },
  { group: "Net cash", flow: "net", key: "baseline", label: "baseline" },
  { group: "Net cash", flow: "net", key: "actual", label: "Actual" },
  { group: "Net cash", flow: "net", key: "forecast", label: "Forecast" },
];

function cell(p: CashFlowPeriod, flow: "inflow" | "outflow" | "net", key: "baseline" | "actual" | "forecast", cumulative: boolean): string | null {
  const v: CashFlowValues = p[flow];
  return cumulative ? (key === "baseline" ? v.baselineCum : key === "actual" ? v.actualCum : v.forecastCum) : v[key];
}

/** Under the inflow forecast, per period: what was received and what each basis adds. */
const BASIS_ROWS: { key: "actual" | ForecastBasis; label: string }[] = [{ key: "actual", label: "Received" }, ...FORECAST_BASES.map((b) => ({ key: b, label: FORECAST_BASIS_LABELS[b] }))];

function CashFlowTable({ data, cumulative, flows }: { data: CashFlow; cumulative: boolean; flows: { outflow: boolean; net: boolean } }) {
  const L = useLabels();
  const rows = TABLE_ROWS.filter((r) => r.flow === "inflow" || flows[r.flow]);
  const isCurrent = (p: CashFlowPeriod) => p.firstMonth <= data.currentMonth && data.currentMonth <= p.lastMonth;
  return (
    <div className="overflow-x-auto rounded-xl border border-line">
      <table className="w-full border-collapse text-[0.8125rem]" aria-label="Cash flow table">
        <thead>
          <tr className="bg-[#fafafc] text-muted">
            <th className="sticky left-0 z-[1] min-w-[10.625rem] border-b border-line bg-[#fafafc] px-4 py-2.5 text-left font-semibold">Amounts in ₹</th>
            {data.periods.map((p) => (
              <th key={p.key} className={cn("whitespace-nowrap border-b border-line px-3 py-2.5 text-right font-semibold", isCurrent(p) && "bg-brand-50 text-brand-700")}>
                {p.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <Fragment key={`${r.flow}-${r.key}`}>
              <tr className={cn(r.key === "forecast" && i < rows.length - 1 && !(r.flow === "inflow" && !cumulative) && "border-b-2 border-line", r.flow === "net" && "font-medium")}>
                <th scope="row" className="sticky left-0 z-[1] whitespace-nowrap border-b border-line bg-white px-4 py-2 text-left font-normal">
                  {r.key === "baseline" ? <span className="font-semibold">{r.group}</span> : <span className="pl-3 text-muted" />} <span className={r.key === "baseline" ? "text-muted" : ""}>{r.key === "baseline" ? L("baseline") : r.label}</span>
                </th>
                {data.periods.map((p) => {
                  const v = cell(p, r.flow, r.key, cumulative);
                  return (
                    <td key={p.key} className={cn("tabular whitespace-nowrap border-b border-line px-3 py-2 text-right", isCurrent(p) && "bg-brand-50/50", v !== null && decimal.cmp(v, "0") < 0 && "text-bad")}>
                      {v === null ? "" : formatMoneyShort(v)}
                    </td>
                  );
                })}
              </tr>
              {r.flow === "inflow" &&
                r.key === "forecast" &&
                !cumulative &&
                BASIS_ROWS.map((b, j) => (
                  <tr key={b.key} className={cn("text-muted", j === BASIS_ROWS.length - 1 && "border-b-2 border-line")} aria-label={`Inflow forecast ${b.label}`}>
                    <th scope="row" className="sticky left-0 z-[1] whitespace-nowrap border-b border-line bg-white py-1.5 pl-10 pr-4 text-left text-[0.75rem] font-normal">
                      <span className="mr-2 inline-block size-2 rounded-full align-middle" style={{ background: b.key === "actual" ? C.actual : BASIS_COLOR[b.key] }} />
                      {b.label}
                    </th>
                    {data.periods.map((p) => {
                      const v = p.inflowForecastByBasis[b.key];
                      return (
                        <td key={p.key} className={cn("tabular whitespace-nowrap border-b border-line px-3 py-1.5 text-right text-[0.75rem]", isCurrent(p) && "bg-brand-50/50")}>
                          {decimal.cmp(v, "0") === 0 ? "" : formatMoneyShort(v)}
                        </td>
                      );
                    })}
                  </tr>
                ))}
            </Fragment>
          ))}
        </tbody>
      </table>
    </div>
  );
}
