import { useQuery } from "@tanstack/react-query";
import { Page } from "@/components/Page";
import { SCurve } from "@/components/SCurve";
import { Card, CardBody, CardHeader, ErrorNote, PageLoading, ProgressBar, StatTile } from "@/components/ui";
import { api } from "@/lib/api";
import { formatDate, formatMoneyShort } from "@/lib/format";
import { useLabels } from "@/lib/labels";
import type { ProgressCurve, ProjectSummary } from "@/lib/types";
import { useProjectId } from "./useProject";

export function ProjectOverviewPage() {
  const projectId = useProjectId();
  const L = useLabels();
  const projects = useQuery({ queryKey: ["projects"], queryFn: () => api.get<ProjectSummary[]>("/projects") });
  const p = projects.data?.find((x) => x.id === projectId);
  const curve = useQuery({ queryKey: ["curve", projectId], queryFn: () => api.get<ProgressCurve>(`/projects/${projectId}/progress/curve`) });
  const planned = curve.data?.plannedPercentToDate ?? null;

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
              <StatTile tone="mint" label="Progress" value={`${p.progressPercent.toFixed(1)}%`} sub={planned !== null ? `Planned ${planned.toFixed(1)}% by today` : "Weighted by value"} />
              <StatTile tone="peach" label="Finish" value={formatDate(p.endDate)} sub={`Started ${formatDate(p.startDate)}`} />
            </div>
            <div className="mt-7">
              <div className="mb-2 flex justify-between text-sm">
                <span className="font-medium">Work done</span>
                <span className="tabular text-muted">{p.progressPercent.toFixed(1)}%</span>
              </div>
              <ProgressBar value={p.progressPercent} planned={planned ?? undefined} />
            </div>
          </CardBody>
        </Card>
      )}
      {p && curve.data && curve.data.months.length > 0 && (
        <Card>
          <CardHeader title="Physical S-curve" subtitle={curve.data.baseline ? `Plan: ${curve.data.baseline.name}. Weighted by value.` : "No baseline yet: achieved only"} />
          <CardBody>
            <SCurve curve={curve.data} />
          </CardBody>
        </Card>
      )}
    </Page>
  );
}
