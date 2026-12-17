import type { DailyProgressSeries } from "@pmis/shared";
import { useQuery } from "@tanstack/react-query";
import { BarChart, LineChart } from "echarts/charts";
import { GridComponent, LegendComponent, TooltipComponent } from "echarts/components";
import * as echarts from "echarts/core";
import { CanvasRenderer } from "echarts/renderers";
import ReactEChartsCore from "echarts-for-react/lib/core";
import { useMemo } from "react";
import { Card, CardBody, CardHeader, PageLoading } from "@/components/ui";
import { api } from "@/lib/api";

echarts.use([BarChart, LineChart, GridComponent, LegendComponent, TooltipComponent, CanvasRenderer]);
const C = { bar: "#5b50e8", barDown: "#e5484d", line: "#8f87ee", grid: "#eef0f4", text: "#616a7a" };
const label = (d: string) => `${Number(d.slice(8, 10))} ${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][Number(d.slice(5, 7)) - 1]}`;

/** Points of the project done each day, by value, with the running total: the daily progress chart (ADR 0033). */
export function DailyProgressChart({ projectId, days = 30, onPick }: { projectId: string; days?: number; onPick?: (date: string) => void }) {
  const series = useQuery({ queryKey: ["daily-series", projectId, days], queryFn: () => api.get<DailyProgressSeries>(`/projects/${projectId}/daily-report/series?days=${days}`) });
  const option = useMemo(() => {
    const d = series.data?.days ?? [];
    return {
      animation: false,
      textStyle: { fontFamily: "Inter, ui-sans-serif, system-ui, sans-serif", color: C.text, fontSize: 11 },
      grid: { left: 44, right: 48, top: 36, bottom: 30 },
      tooltip: { trigger: "axis", valueFormatter: (v: number) => `${v.toFixed(2)} pts` },
      legend: { top: 0, right: 0, textStyle: { color: C.text }, data: ["Done that day", "Total to date"] },
      xAxis: { type: "category", data: d.map((x) => label(x.date)), axisLabel: { color: C.text, interval: Math.max(0, Math.ceil(d.length / 10) - 1) }, axisLine: { lineStyle: { color: C.grid } } },
      yAxis: [
        { type: "value", axisLabel: { color: C.text, formatter: "{value}" }, splitLine: { lineStyle: { color: C.grid } }, name: "pts / day", nameTextStyle: { color: C.text } },
        { type: "value", axisLabel: { color: C.text, formatter: "{value}%" }, splitLine: { show: false } },
      ],
      series: [
        { name: "Done that day", type: "bar", barMaxWidth: 14, data: d.map((x) => ({ value: x.points, itemStyle: { color: x.points < 0 ? C.barDown : C.bar, borderRadius: [3, 3, 0, 0] } })) },
        { name: "Total to date", type: "line", yAxisIndex: 1, smooth: true, showSymbol: false, data: d.map((x) => x.cumulative), lineStyle: { color: C.line, width: 2 }, itemStyle: { color: C.line } },
      ],
    };
  }, [series.data]);
  return (
    <Card>
      <CardHeader title="Daily progress" subtitle={`Points of the project done each day over the last ${days} days, weighted by value. Click a day to open its report.`} />
      <CardBody>
        {series.isLoading ? (
          <PageLoading />
        ) : (
          <ReactEChartsCore
            echarts={echarts}
            option={option}
            style={{ height: 240 }}
            notMerge
            onEvents={onPick ? { click: (p: { dataIndex?: number }) => p.dataIndex !== undefined && series.data && onPick(series.data.days[p.dataIndex]!.date) } : undefined}
          />
        )}
      </CardBody>
    </Card>
  );
}
