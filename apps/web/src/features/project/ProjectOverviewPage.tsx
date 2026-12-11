import { useQuery } from "@tanstack/react-query";
import { Card, ErrorNote, PageHeader, PageLoading, ProgressBar, Stat } from "@/components/ui";
import { api } from "@/lib/api";
import { formatDate, formatMoneyShort } from "@/lib/format";
import { useLabels } from "@/lib/labels";
import type { ProjectSummary } from "@/lib/types";
import { useProjectId } from "./useProject";

export function ProjectOverviewPage() {
  const projectId = useProjectId();
  const L = useLabels();
  const projects = useQuery({ queryKey: ["projects"], queryFn: () => api.get<ProjectSummary[]>("/projects") });
  if (projects.isLoading) return <PageLoading />;
  if (projects.error) return <ErrorNote error={projects.error} />;
  const p = projects.data?.find((x) => x.id === projectId);
  if (!p) return <ErrorNote error={new Error("Project not found")} />;

  return (
    <div className="mx-auto max-w-6xl px-8 py-7">
      <PageHeader title={p.name} subtitle={`${p.code} · ${L(p.vertical)} · ${L("customer")}: ${p.customerName ?? "-"}`} />
      <Card className="grid grid-cols-2 gap-6 px-6 py-5 md:grid-cols-4">
        <Stat label="Contract value" value={formatMoneyShort(p.boqValue)} />
        <Stat label="Work done (value)" value={formatMoneyShort(p.achievedValue)} />
        <Stat label="Progress" value={`${p.progressPercent.toFixed(1)}%`} sub="Weighted by value" />
        <Stat label="Finish" value={formatDate(p.endDate)} sub={`Started ${formatDate(p.startDate)}`} />
        <div className="col-span-2 md:col-span-4">
          <ProgressBar value={p.progressPercent} />
        </div>
      </Card>
    </div>
  );
}
