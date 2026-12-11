import { useQuery } from "@tanstack/react-query";
import { getPack } from "@pmis/shared";
import { Page } from "@/components/Page";
import { SCurve } from "@/components/SCurve";
import { Badge, Card, CardBody, CardHeader, ErrorNote, PageLoading, PillAction, ProgressBar, StatTile } from "@/components/ui";
import { periodLabel } from "@/features/periods/PeriodsPage";
import { useNavigate } from "@tanstack/react-router";
import { api } from "@/lib/api";
import { formatDate, formatMoneyShort } from "@/lib/format";
import { inSentence, useLabels } from "@/lib/labels";
import type { LocationProgressResponse, PeriodList, ProgressCurve, ProjectSummary, TaskRow } from "@/lib/types";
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
      {p && (
        <div className="grid gap-6 xl:grid-cols-2">
          <ThisPeriodCard projectId={projectId} />
          <OpenActionsCard projectId={projectId} />
        </div>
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

/** Current period at a glance: target vs achieved and items behind (domain model 19, project manager home). */
function ThisPeriodCard({ projectId }: { projectId: string }) {
  const L = useLabels();
  const navigate = useNavigate();
  const list = useQuery({ queryKey: ["periods", projectId], queryFn: () => api.get<PeriodList>(`/projects/${projectId}/periods`) });
  const p = list.data?.periods[0];
  const s = p?.summary;
  const pct = s && s.targetValue > 0 ? (s.achievedValue / s.targetValue) * 100 : null;
  const ended = p?.status === "open" && list.data && p.end < list.data.today;
  return (
    <Card>
      <CardHeader
        title={p ? `${L("period")}: ${periodLabel(p)}` : L("period_review")}
        subtitle={p ? (p.status === "closed" ? "Closed and frozen" : ended ? "Ended; ready to close and review" : `Open until ${formatDate(p.end)}`) : `No ${inSentence(L("period", "many"))} yet`}
        actions={<PillAction onClick={() => navigate({ to: "/projects/$projectId/periods", params: { projectId } })}>Review</PillAction>}
      />
      <CardBody>
        {list.isLoading ? (
          <PageLoading />
        ) : !p || !s ? (
          <p className="text-sm text-muted">Open a {inSentence(L("period"))} to set {inSentence(L("target", "many"))} from the baseline plan.</p>
        ) : (
          <>
            <div className="mb-2 flex justify-between text-sm">
              <span className="font-medium">
                Achieved {formatMoneyShort(s.achievedValue)} of {formatMoneyShort(s.targetValue)} {inSentence(L("target"))}
              </span>
              <span className="tabular text-muted">{pct === null ? "-" : `${pct.toFixed(0)}%`}</span>
            </div>
            <ProgressBar value={pct ?? 0} />
            <div className="mt-4 flex flex-wrap gap-2 text-sm">
              <Badge tone={s.behind ? "warn" : "ok"}>{s.behind} behind {inSentence(L("target"))}</Badge>
              <Badge tone="neutral">Plan {formatMoneyShort(s.planValue)}</Badge>
              {ended && <Badge tone="brand">Waiting to close</Badge>}
            </div>
          </>
        )}
      </CardBody>
    </Card>
  );
}

/** Open recovery actions and other tasks on this project. */
function OpenActionsCard({ projectId }: { projectId: string }) {
  const L = useLabels();
  const tasks = useQuery({ queryKey: ["tasks", "project", projectId], queryFn: () => api.get<TaskRow[]>(`/tasks?scope=all&status=open&projectId=${projectId}`) });
  const rows = tasks.data ?? [];
  return (
    <Card>
      <CardHeader title={`Open ${inSentence(L("recovery_action", "many"))}`} subtitle={`${rows.filter((t) => t.overdue).length} overdue`} />
      <CardBody className="pt-1">
        {tasks.isLoading ? (
          <PageLoading />
        ) : rows.length === 0 ? (
          <p className="py-2 text-sm text-muted">Nothing open.</p>
        ) : (
          <ul className="divide-y divide-line">
            {rows.slice(0, 5).map((t) => (
              <li key={t.id} className="flex items-start justify-between gap-3 py-2.5">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium" title={t.title}>
                    {t.title}
                  </p>
                  <p className="text-[0.8125rem] text-muted">
                    {t.assigneeName ?? "-"} · due {formatDate(t.dueDate)}
                  </p>
                </div>
                <Badge tone={t.overdue ? "bad" : "neutral"} className="shrink-0">
                  {t.overdue ? "Overdue" : "Open"}
                </Badge>
              </li>
            ))}
          </ul>
        )}
      </CardBody>
    </Card>
  );
}
