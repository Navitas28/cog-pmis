import { useQuery } from "@tanstack/react-query";
import { Page } from "@/components/Page";
import { Card, CardBody, CardHeader, ErrorNote, PageLoading, ProgressBar, StatTile } from "@/components/ui";
import { api } from "@/lib/api";
import { formatDate, formatMoneyShort } from "@/lib/format";
import { useLabels } from "@/lib/labels";
import type { ProjectSummary } from "@/lib/types";
import { useProjectId } from "./useProject";

export function ProjectOverviewPage() {
  const projectId = useProjectId();
  const L = useLabels();
  const projects = useQuery({ queryKey: ["projects"], queryFn: () => api.get<ProjectSummary[]>("/projects") });
  const p = projects.data?.find((x) => x.id === projectId);

  return (
    <Page title={p?.name ?? "Project"} subtitle={p ? `${p.code} · ${L(p.vertical)} · ${L("customer")}: ${p.customerName ?? "-"}` : undefined}>
      {projects.isLoading ? (
        <PageLoading />
      ) : !p ? (
        <ErrorNote error={projects.error ?? new Error("Project not found")} />
      ) : (
        <Card>
          <CardHeader title="Project status" />
          <CardBody>
            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-4">
              <StatTile tone="lavender" label="Contract value" value={formatMoneyShort(p.boqValue)} />
              <StatTile tone="blue" label="Work done (value)" value={formatMoneyShort(p.achievedValue)} />
              <StatTile tone="mint" label="Progress" value={`${p.progressPercent.toFixed(1)}%`} sub="Weighted by value" />
              <StatTile tone="peach" label="Finish" value={formatDate(p.endDate)} sub={`Started ${formatDate(p.startDate)}`} />
            </div>
            <div className="mt-7">
              <div className="mb-2 flex justify-between text-sm">
                <span className="font-medium">Work done</span>
                <span className="tabular text-muted">{p.progressPercent.toFixed(1)}%</span>
              </div>
              <ProgressBar value={p.progressPercent} />
            </div>
          </CardBody>
        </Card>
      )}
    </Page>
  );
}
