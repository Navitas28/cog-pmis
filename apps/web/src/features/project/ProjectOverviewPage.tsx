import { useQuery } from "@tanstack/react-query";
import { lazy, Suspense, useState } from "react";
import { APPROVAL_TASK_ENTITY, getPack } from "@pmis/shared";
import { Page } from "@/components/Page";
import { SCurve } from "@/components/SCurve";
import { Badge, Button, Card, CardBody, CardHeader, EmptyState, ErrorNote, PageLoading, PillAction, ProgressBar, StatTile } from "@/components/ui";
import { useAccess } from "@/features/auth/session";
import { periodLabel } from "@/features/periods/PeriodsPage";
import { useNavigate } from "@tanstack/react-router";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { formatDate, formatMoneyShort } from "@/lib/format";
import { inSentence, useLabels } from "@/lib/labels";
import type { ContractValues, LocationProgressResponse, PeriodList, ProgressCurve, ProjectSummary, ScheduleForecast, TaskRow, VariationSummaryRow } from "@/lib/types";
import { CashFlowCard } from "./CashFlowCard";
import { StackView } from "./StackView";
import type { SpatialInfo } from "./SiteMap";
import { useProject, useProjectId } from "./useProject";

// Maps load on demand, so MapLibre stays out of the main bundle.
const RoadMap = lazy(() => import("./RoadMap"));
const SiteMap = lazy(() => import("./SiteMap"));
const AlignmentImportDialog = lazy(() => import("./AlignmentImportDialog"));
const MapLoading = ({ h }: { h: string }) => <div className={`${h} w-full animate-pulse rounded-xl border border-line bg-slate-100`} aria-label="Loading map" />;

export function ProjectOverviewPage() {
  const projectId = useProjectId();
  const L = useLabels();
  const projects = useQuery({ queryKey: ["projects"], queryFn: () => api.get<ProjectSummary[]>("/projects") });
  const p = projects.data?.find((x) => x.id === projectId);
  const curve = useQuery({ queryKey: ["curve", projectId], queryFn: () => api.get<ProgressCurve>(`/projects/${projectId}/progress/curve`) });
  const planned = curve.data?.plannedPercentToDate ?? null;
  // The same figures the variations and schedule screens show, so the overview never disagrees with them.
  const variations = useQuery({ queryKey: ["variations", projectId], queryFn: () => api.get<{ summary: ContractValues; variations: VariationSummaryRow[] }>(`/projects/${projectId}/variations`) });
  const forecast = useQuery({ queryKey: ["forecast", projectId], queryFn: () => api.get<ScheduleForecast>(`/projects/${projectId}/schedule/forecast`) });
  const contract = variations.data?.summary ?? null;
  const { sees } = useAccess();
  const seesMoney = sees("contract_money");
  const projectedFinish = forecast.data?.projectedFinish ?? null;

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
              {seesMoney ? (
                <>
                  <StatTile
                    tone="lavender"
                    label="Contract value"
                    value={formatMoneyShort(contract?.revised ?? p.boqValue)}
                    sub={contract && Number(contract.revised) !== Number(p.boqValue) ? `${L("boq")} ${formatMoneyShort(p.boqValue)} with items not confirmed` : "Original plus approved variations"}
                  />
                  <StatTile tone="blue" label="Work done (value)" value={formatMoneyShort(p.achievedValue)} />
                </>
              ) : (
                <>
                  <StatTile
                    tone="lavender"
                    label="Delay"
                    value={forecast.data?.delayDays == null ? "-" : forecast.data.delayDays > 0 ? `${forecast.data.delayDays} days` : "On time"}
                    valueTone={forecast.data?.delayDays ? (forecast.data.delayDays > 0 ? "warn" : "ok") : undefined}
                    sub="Projected finish against the baseline"
                  />
                  <StatTile tone="blue" label="Planned by today" value={planned === null ? "-" : `${planned.toFixed(1)}%`} sub={curve.data && !curve.data.baseline ? "No baseline yet" : "From the active baseline"} />
                </>
              )}
              <StatTile tone="mint" label="Progress" value={`${p.progressPercent.toFixed(1)}%`} sub={planned !== null ? `Planned ${planned.toFixed(1)}% by today` : "Weighted by value"} />
              <StatTile
                tone="peach"
                label={projectedFinish ? "Projected finish" : "Finish"}
                value={formatDate(projectedFinish ?? p.endDate)}
                sub={projectedFinish && p.endDate ? `Contract finish ${formatDate(p.endDate)}` : `Started ${formatDate(p.startDate)}`}
              />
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
      {p && seesMoney && <CashFlowCard projectId={projectId} />}
    </Page>
  );
}

/**
 * The vertical pack decides the spatial overview: a map along the alignment (roads), or a stack of levels plus the
 * site on a map (buildings).
 */
function SpatialCard({ projectId, vertical }: { projectId: string; vertical: string }) {
  const L = useLabels();
  const canEdit = useAccess().can("locations", "edit");
  const overview = getPack(vertical).overview;
  const [importing, setImporting] = useState(false);
  const project = useProject();
  const locations = useQuery({
    queryKey: ["progress-locations", projectId],
    queryFn: () => api.get<LocationProgressResponse>(`/projects/${projectId}/progress/locations`),
    enabled: overview.kind === "stack",
  });
  const spatial = useQuery({ queryKey: ["spatial", projectId], queryFn: () => api.get<SpatialInfo>(`/projects/${projectId}/spatial`), enabled: overview.kind === "map" });
  if (overview.kind === "map") {
    const a = spatial.data?.alignment;
    const hasLine = Boolean(a?.geometry);
    return (
      <Card>
        <CardHeader
          title="Map"
          subtitle={hasLine ? `Progress along the alignment by ${inSentence(L("layer"))}. Click a stretch or photo for detail; hover the road for the ${inSentence(L("chainage"))}.` : undefined}
          actions={canEdit && a && hasLine ? <PillAction onClick={() => setImporting(true)}>Replace alignment</PillAction> : undefined}
        />
        <CardBody>
          {spatial.isLoading ? (
            <PageLoading />
          ) : spatial.error ? (
            <ErrorNote error={spatial.error} />
          ) : hasLine ? (
            <Suspense fallback={<MapLoading h="h-[32rem]" />}>
              <RoadMap projectId={projectId} />
            </Suspense>
          ) : (
            <EmptyState
              title="No alignment yet"
              body={`Import the road centreline as KML, KMZ, GPX or GeoJSON to see work along it on the map.${canEdit ? "" : " Ask someone whose role edits locations to import it."}`}
              action={
                canEdit && a ? (
                  <Button variant="primary" onClick={() => setImporting(true)}>
                    Import alignment
                  </Button>
                ) : undefined
              }
            />
          )}
        </CardBody>
        {importing && a && (
          <Suspense fallback={null}>
            <AlignmentImportDialog projectId={projectId} startChainage={a.startChainage} endChainage={a.endChainage} onClose={() => setImporting(false)} />
          </Suspense>
        )}
      </Card>
    );
  }
  return (
    <div className="grid gap-6 xl:grid-cols-2">
      <Card>
        <CardHeader title={`${L(overview.level, "many")} by ${inSentence(L(overview.column))}`} subtitle="Coloured by progress, weighted by value. Hover for planned and AI figures." />
        <CardBody className="overflow-x-auto">
          {locations.isLoading || project.isLoading ? (
            <PageLoading />
          ) : locations.error || project.error ? (
            <ErrorNote error={locations.error ?? project.error} />
          ) : (
            <StackView locations={locations.data!.locations} column={overview.column} level={overview.level} settings={project.data!.settings} />
          )}
        </CardBody>
      </Card>
      <Card>
        <CardHeader title="Site" subtitle="The site boundary and geotagged photos. Click a photo to open it." />
        <CardBody>
          <Suspense fallback={<MapLoading h="h-[26rem]" />}>
            <SiteMap projectId={projectId} canEdit={canEdit} />
          </Suspense>
        </CardBody>
      </Card>
    </div>
  );
}

/** Current period at a glance: target vs achieved and items behind (domain model 19, project manager home). */
function ThisPeriodCard({ projectId }: { projectId: string }) {
  const L = useLabels();
  const navigate = useNavigate();
  const seesMoney = useAccess().sees("contract_money");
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
            {seesMoney && (
              <>
                <div className="mb-2 flex justify-between text-sm">
                  <span className="font-medium">
                    Achieved {formatMoneyShort(s.achievedValue)} of {formatMoneyShort(s.targetValue)} {inSentence(L("target"))}
                  </span>
                  <span className="tabular text-muted">{pct === null ? "-" : `${pct.toFixed(0)}%`}</span>
                </div>
                <ProgressBar value={pct ?? 0} />
              </>
            )}
            <div className={cn("flex flex-wrap gap-2 text-sm", seesMoney && "mt-4")}>
              <Badge tone={s.behind ? "warn" : "ok"}>{s.behind} behind {inSentence(L("target"))}</Badge>
              {seesMoney && <Badge tone="neutral">Plan {formatMoneyShort(s.planValue)}</Badge>}
              {ended && <Badge tone="brand">Waiting to close</Badge>}
            </div>
          </>
        )}
      </CardBody>
    </Card>
  );
}

/**
 * Open recovery actions on this project. Approval tasks are left out: each approver gets one, so they would repeat
 * here, and they already show in "My tasks" and on the record waiting for approval.
 */
function OpenActionsCard({ projectId }: { projectId: string }) {
  const L = useLabels();
  const tasks = useQuery({ queryKey: ["tasks", "project", projectId], queryFn: () => api.get<TaskRow[]>(`/tasks?scope=all&status=open&projectId=${projectId}`) });
  const rows = (tasks.data ?? []).filter((t) => t.entityType !== APPROVAL_TASK_ENTITY);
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
