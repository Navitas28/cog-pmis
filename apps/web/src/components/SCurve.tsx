import { BarChart, LineChart } from "echarts/charts";
import { GridComponent, LegendComponent, MarkLineComponent, TooltipComponent } from "echarts/components";
import * as echarts from "echarts/core";
import { CanvasRenderer } from "echarts/renderers";
import ReactEChartsCore from "echarts-for-react/lib/core";
import { useMemo } from "react";
import { formatMoneyShort } from "@/lib/format";
import type { ProgressCurve } from "@/lib/types";

echarts.use([BarChart, LineChart, GridComponent, LegendComponent, MarkLineComponent, TooltipComponent, CanvasRenderer]);

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** Short axis money: "₹1.8 Cr", "₹90 L". */
function axisMoney(v: number): string {
  if (v === 0) return "₹0";
  if (Math.abs(v) >= 1e7) return `₹${Number((v / 1e7).toFixed(2))} Cr`;
  if (Math.abs(v) >= 1e5) return `₹${Number((v / 1e5).toFixed(1))} L`;
  return `₹${Math.round(v).toLocaleString("en-IN")}`;
}
const monthLabel = (m: string) => `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(2, 4)}`;

const C = { planned: "#b9b3f6", plannedLine: "#8f87ee", achieved: "#5b50e8", target: "#f0a35e", grid: "#eef0f4", text: "#616a7a" };

/** A point of the target line: cumulative percent the period's target aims for by its end (domain model 19). */
export interface CurveTarget {
  /** The period's last day, "YYYY-MM-DD". */
  end: string;
  percent: number;
}

/**
 * Physical S-curve: monthly planned and achieved value as bars, cumulative percent as lines (domain model 13.1 chart style).
 * Planned comes from the cost-loaded active baseline; achieved from progress entries.
 * For a role that does not see contract money the API leaves the values out (ADR 0019), and the chart shows the
 * cumulative percent lines only. With `target`, a target line joins each period's cumulative target at the month its
 * period ends (the last period ending in a month wins), so plan, target and achieved read side by side.
 */
export function SCurve({ curve, height = 340, target }: { curve: ProgressCurve; height?: number; target?: { name: string; points: CurveTarget[] } }) {
  const option = useMemo(() => {
    const targetByMonth = new Map<string, number>();
    for (const t of [...(target?.points ?? [])].sort((a, b) => a.end.localeCompare(b.end))) targetByMonth.set(t.end.slice(0, 7), t.percent);
    const labels = curve.months.map((m) => monthLabel(m.month));
    const current = curve.currentMonth ? monthLabel(curve.currentMonth) : null;
    const showValue = curve.totalAllocated !== null;
    const percentAxis = showValue ? 1 : 0;
    const bars = [
      { name: "Planned (month)", type: "bar", data: curve.months.map((m) => Number(m.planned)), itemStyle: { color: C.planned, borderRadius: [3, 3, 0, 0] }, barGap: "10%", barMaxWidth: 18 },
      {
        name: "Achieved (month)",
        type: "bar",
        data: curve.months.map((m) => (m.achieved === null ? null : Number(m.achieved))),
        itemStyle: { color: C.achieved, borderRadius: [3, 3, 0, 0] },
        barMaxWidth: 18,
      },
    ];
    const percentY = { type: "value", min: 0, max: 100, axisLabel: { color: C.text, formatter: "{value}%" }, splitLine: { show: !showValue, lineStyle: { color: C.grid } } };
    return {
      animation: false,
      textStyle: { fontFamily: "'Inter Variable', Inter, ui-sans-serif, system-ui, sans-serif", color: C.text, fontSize: 11 },
      grid: { left: showValue ? 64 : 48, right: showValue ? 52 : 24, top: 48, bottom: 36 },
      legend: { top: 0, left: 0, icon: "roundRect", itemWidth: 12, itemHeight: 12, itemGap: 18, textStyle: { color: C.text, fontSize: 12, fontFamily: "'Inter Variable', Inter, ui-sans-serif, system-ui, sans-serif" } },
      tooltip: {
        trigger: "axis",
        valueFormatter: (v: number | null) => (v === null || v === undefined ? "-" : String(v)),
        formatter: (params: { seriesName: string; value: number | null; marker: string; axisValueLabel: string }[]) => {
          const rows = params.map((p) => {
            const isPct = p.seriesName.includes("%");
            const v = p.value === null || p.value === undefined ? "-" : isPct ? `${p.value.toFixed(1)}%` : formatMoneyShort(p.value);
            return `${p.marker}${p.seriesName}<span style="float:right;margin-left:16px;font-weight:600">${v}</span>`;
          });
          return `<div style="min-width:200px"><b>${params[0]?.axisValueLabel ?? ""}</b><br/>${rows.join("<br/>")}</div>`;
        },
      },
      xAxis: { type: "category", data: labels, axisTick: { show: false }, axisLine: { lineStyle: { color: C.grid } }, axisLabel: { color: C.text } },
      yAxis: showValue ? [{ type: "value", axisLabel: { color: C.text, formatter: axisMoney }, splitLine: { lineStyle: { color: C.grid } } }, percentY] : [percentY],
      series: [
        ...(showValue ? bars : []),
        {
          name: "Planned cumulative %",
          type: "line",
          yAxisIndex: percentAxis,
          data: curve.months.map((m) => m.plannedPercent),
          symbol: "none",
          lineStyle: { color: C.plannedLine, width: 2.5, type: "dashed" },
          itemStyle: { color: C.plannedLine },
          markLine: current
            ? { symbol: "none", silent: true, label: { formatter: "Today", color: C.text }, lineStyle: { color: "#94a3b8", type: "dotted" }, data: [{ xAxis: current }] }
            : undefined,
        },
        {
          name: "Achieved cumulative %",
          type: "line",
          yAxisIndex: percentAxis,
          data: curve.months.map((m) => m.achievedPercent),
          symbol: "circle",
          symbolSize: 5,
          lineStyle: { color: C.achieved, width: 2.5 },
          itemStyle: { color: C.achieved },
        },
        ...(targetByMonth.size
          ? [
              {
                name: `${target!.name} cumulative %`,
                type: "line",
                yAxisIndex: percentAxis,
                data: curve.months.map((m) => targetByMonth.get(m.month) ?? null),
                connectNulls: true,
                symbol: "diamond",
                symbolSize: 9,
                lineStyle: { color: C.target, width: 2 },
                itemStyle: { color: C.target },
              },
            ]
          : []),
      ],
    };
  }, [curve, target]);
  return <ReactEChartsCore echarts={echarts} option={option} style={{ height }} notMerge lazyUpdate />;
}
