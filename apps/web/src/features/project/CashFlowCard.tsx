import { useQuery } from "@tanstack/react-query";
import { BarChart, LineChart } from "echarts/charts";
import { GridComponent, LegendComponent, MarkLineComponent, TooltipComponent } from "echarts/components";
import * as echarts from "echarts/core";
import { CanvasRenderer } from "echarts/renderers";
import ReactEChartsCore from "echarts-for-react/lib/core";
import { useMemo, useState } from "react";
import { Card, CardBody, CardHeader, ErrorNote, PageLoading, Segmented, Select } from "@/components/ui";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { formatMoneyShort } from "@/lib/format";
import { inSentence, useLabels } from "@/lib/labels";
import type { CashFlow, CashFlowPeriod, CashFlowValues } from "@/lib/types";

echarts.use([BarChart, LineChart, GridComponent, LegendComponent, MarkLineComponent, TooltipComponent, CanvasRenderer]);

const C = { baseline: "#b9b3f6", baselineLine: "#8f87ee", actual: "#5b50e8", forecast: "#f0a35e", net: "#15803d", grid: "#eef0f4", text: "#616a7a" };
const FONT = "Inter, ui-sans-serif, system-ui, sans-serif";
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
 */
export function CashFlowCard({ projectId }: { projectId: string }) {
  const L = useLabels();
  const [granularity, setGranularity] = useState<CashFlow["granularity"]>("month");
  const [inflowBasis, setInflowBasis] = useState<CashFlow["inflowBasis"]>("billed");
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
        subtitle={cf.data ? (cf.data.baseline ? `${L("baseline")}: ${cf.data.baseline.name}, cost-loaded. Forecast: ${cf.data.forecastBasis}` : `No ${inSentence(L("baseline"))} yet: actuals only`) : undefined}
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
          <label className="w-44">
            <span className="mb-1 block text-[0.8125rem] text-muted">Inflow actual</span>
            <Select aria-label="Inflow actual basis" value={inflowBasis} onChange={(e) => setInflowBasis(e.target.value as CashFlow["inflowBasis"])}>
              {INFLOW.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </Select>
          </label>
          <label className="w-44">
            <span className="mb-1 block text-[0.8125rem] text-muted">Outflow actual</span>
            <Select aria-label="Outflow actual basis" value={outflowBasis} onChange={(e) => setOutflowBasis(e.target.value as CashFlow["outflowBasis"])}>
              {OUTFLOW.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </Select>
          </label>
          <span className="pb-2.5 text-[0.8125rem] text-muted">{granularity === "month" ? "Calendar months" : "Financial year April to March"}</span>
        </div>
        {cf.isLoading ? (
          <PageLoading />
        ) : cf.error ? (
          <ErrorNote error={cf.error} />
        ) : cf.data!.periods.length === 0 ? (
          <p className="py-10 text-center text-sm text-muted">{`No ${inSentence(L("baseline"))} and no recorded money movements yet.`}</p>
        ) : (
          <>
            <CashFlowChart data={cf.data!} baselineLabel={L("baseline")} />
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
            <CashFlowTable data={cf.data!} cumulative={cumulative === "cumulative"} />
          </>
        )}
      </CardBody>
    </Card>
  );
}

function CashFlowChart({ data, baselineLabel }: { data: CashFlow; baselineLabel: string }) {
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
        { name: `${baselineLabel} inflow`, type: "bar", data: p.map((x) => x.inflow.baseline), itemStyle: { color: C.baseline, borderRadius: [3, 3, 0, 0] }, barGap: "10%", barMaxWidth: 16 },
        { name: "Actual inflow", type: "bar", data: p.map((x) => x.inflow.actual), itemStyle: { color: C.actual, borderRadius: [3, 3, 0, 0] }, barMaxWidth: 16 },
        {
          name: `${baselineLabel} cumulative`,
          type: "line",
          yAxisIndex: 1,
          data: p.map((x) => x.inflow.baselineCum),
          symbol: "none",
          lineStyle: { color: C.baselineLine, width: 2.5, type: "dashed" },
          itemStyle: { color: C.baselineLine },
          markLine: current
            ? { symbol: "none", silent: true, label: { formatter: "Today", color: C.text }, lineStyle: { color: "#94a3b8", type: "dotted" }, data: [{ xAxis: current }] }
            : undefined,
        },
        { name: "Actual cumulative", type: "line", yAxisIndex: 1, data: p.map((x) => x.inflow.actualCum), symbol: "circle", symbolSize: 5, lineStyle: { color: C.actual, width: 2.5 }, itemStyle: { color: C.actual } },
        { name: "Forecast cumulative", type: "line", yAxisIndex: 1, data: p.map((x) => x.inflow.forecastCum), symbol: "none", lineStyle: { color: C.forecast, width: 2, type: "dashed" }, itemStyle: { color: C.forecast } },
        { name: "Net cash cumulative", type: "line", yAxisIndex: 1, data: p.map((x) => x.net.actualCum), symbol: "none", lineStyle: { color: C.net, width: 2 }, itemStyle: { color: C.net } },
      ],
    };
  }, [data, baselineLabel]);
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

function cell(p: CashFlowPeriod, flow: "inflow" | "outflow" | "net", key: "baseline" | "actual" | "forecast", cumulative: boolean): number | null {
  const v: CashFlowValues = p[flow];
  return cumulative ? (key === "baseline" ? v.baselineCum : key === "actual" ? v.actualCum : v.forecastCum) : v[key];
}

function CashFlowTable({ data, cumulative }: { data: CashFlow; cumulative: boolean }) {
  const L = useLabels();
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
          {TABLE_ROWS.map((r, i) => (
            <tr key={`${r.flow}-${r.key}`} className={cn(r.key === "forecast" && i < TABLE_ROWS.length - 1 && "border-b-2 border-line", r.flow === "net" && "font-medium")}>
              <th scope="row" className="sticky left-0 z-[1] whitespace-nowrap border-b border-line bg-white px-4 py-2 text-left font-normal">
                {r.key === "baseline" ? <span className="font-semibold">{r.group}</span> : <span className="pl-3 text-muted" />} <span className={r.key === "baseline" ? "text-muted" : ""}>{r.key === "baseline" ? L("baseline") : r.label}</span>
              </th>
              {data.periods.map((p) => {
                const v = cell(p, r.flow, r.key, cumulative);
                return (
                  <td key={p.key} className={cn("tabular whitespace-nowrap border-b border-line px-3 py-2 text-right", isCurrent(p) && "bg-brand-50/50", v !== null && v < 0 && "text-bad")}>
                    {v === null ? "" : formatMoneyShort(v)}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
