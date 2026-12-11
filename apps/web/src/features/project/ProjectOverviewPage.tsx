import { useQuery } from "@tanstack/react-query";
import { getPack } from "@pmis/shared";
import { Page } from "@/components/Page";
import { SCurve } from "@/components/SCurve";
import { Card, CardBody, CardHeader, ErrorNote, PageLoading, ProgressBar, StatTile } from "@/components/ui";
import { api } from "@/lib/api";
import { formatDate, formatMoneyShort } from "@/lib/format";
import { inSentence, useLabels } from "@/lib/labels";
import type { LocationProgressResponse, ProgressCurve, ProjectSummary } from "@/lib/types";
import { CashFlowCard } from "./CashFlowCard";
import { RoadMap } from "./RoadMap";
import { StackView } from "./StackView";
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
      {p && <SpatialCard projectId={projectId} vertical={p.vertical} />}
      {p && curve.data && curve.data.months.length > 0 && (
        <Card>
          <CardHeader title="Physical S-curve" subtitle={curve.data.baseline ? `Plan: ${curve.data.baseline.name}. Weighted by value.` : "No baseline yet: achieved only"} />
          <CardBody>
            <SCurve curve={curve.data} />
          </CardBody>
        </Card>
      )}
      {p && <CashFlowCard projectId={projectId} />}
    </Page>
  );
}

/** The vertical pack decides the spatial overview: a stack of levels (buildings) or a map along the alignment (roads). */
function SpatialCard({ projectId, vertical }: { projectId: string; vertical: string }) {
  const L = useLabels();
  const overview = getPack(vertical).overview;
  const locations = useQuery({
    queryKey: ["progress-locations", projectId],
    queryFn: () => api.get<LocationProgressResponse>(`/projects/${projectId}/progress/locations`),
    enabled: overview.kind === "stack",
  });
  if (overview.kind === "map") {
    return (
      <Card>
        <CardHeader title="Map" subtitle={`Progress along the alignment by ${inSentence(L("layer"))}. Click a stretch for detail.`} />
        <CardBody>
          <RoadMap projectId={projectId} />
        </CardBody>
      </Card>
    );
  }
  return (
    <Card>
      <CardHeader title={`${L(overview.level, "many")} by ${inSentence(L(overview.column))}`} subtitle="Coloured by progress, weighted by value. Hover for planned and AI figures." />
      <CardBody>
        {locations.isLoading ? <PageLoading /> : locations.error ? <ErrorNote error={locations.error} /> : <StackView locations={locations.data!.locations} column={overview.column} level={overview.level} />}
      </CardBody>
    </Card>
  );
}
