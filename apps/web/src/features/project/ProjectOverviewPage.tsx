import { useQuery } from "@tanstack/react-query";
import { Fragment, lazy, type ReactNode, Suspense, useMemo, useState } from "react";
import { getPack, widgetDef, type WidgetKey } from "@pmis/shared";
import { Page } from "@/components/Page";
import { SCurve } from "@/components/SCurve";
import { Badge, Button, Card, CardBody, CardHeader, EmptyState, ErrorNote, PageLoading, PillAction, ProgressBar, StatTile } from "@/components/ui";
import { useAccess } from "@/features/auth/session";
import { MyTasksCard } from "@/features/home/MyTasksCard";
import { periodLabel } from "@/features/periods/PeriodsPage";
import { OpenIn3dLink } from "@/features/space/ui/OpenIn3dLink";
import { useNavigate } from "@tanstack/react-router";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { formatDate, formatMoneyShort } from "@/lib/format";
import { inSentence, useLabels } from "@/lib/labels";
import type { ContractValues, LocationProgressResponse, PeriodList, ProgressCurve, ProjectSummary, ScheduleForecast, VariationSummaryRow } from "@/lib/types";
import { CashFlowCard } from "./CashFlowCard";
import type { ProjectHome } from "./home-types";
import { HindrancesCard, MilestonesCard, ProjectSetupCard } from "./ManagerWidgets";
import { PROJECT_SETUP_ID, setupBadge, setupView } from "./project-setup";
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
  // Widgets in the company's layout order, with what only the home endpoint serves (ADR 0023).
  const home = useQuery({ queryKey: ["project-home", projectId], queryFn: () => api.get<ProjectHome>(`/projects/${projectId}/home`) });
  // Each widget reads only what the role may view (ADR 0019): without it the widget or its figure is left out.
  const seesProgress = useAccess().can("progress", "view");
  const curve = useQuery({ queryKey: ["curve", projectId], queryFn: () => api.get<ProgressCurve>(`/projects/${projectId}/progress/curve`), enabled: seesProgress });

  return (
    <Page title={p?.name ?? L("project")} titleAside={<SetupIncompletePill badge={home.data ? setupBadge(home.data.setup, L) : null} />} subtitle={p ? `${p.code} · ${L(p.vertical)} · ${L("customer")}: ${p.customerName ?? "-"}` : undefined}>
      {projects.isLoading || home.isLoading ? (
        <PageLoading />
      ) : !p ? (
        <ErrorNote error={projects.error ?? new Error("Project not found")} />
      ) : home.error ? (
        <ErrorNote error={home.error} />
      ) : (
        <OverviewWidgets project={p} home={home.data!} curve={curve.data} />
      )}
    </Page>
  );
}

/**
 * The red "Setup incomplete" pill beside the project name while blocking data gaps the role can see are open (the same
 * rule and tooltip as the portfolio badge, ADR 0026). Clicking it scrolls to the Project setup widget.
 */
function SetupIncompletePill({ badge }: { badge: { title: string } | null }) {
  if (!badge) return null;
  return (
    <button
      type="button"
      title={badge.title}
      className="block rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-300"
      onClick={() => document.getElementById(PROJECT_SETUP_ID)?.scrollIntoView({ behavior: "smooth", block: "start" })}
    >
      <Badge tone="bad" className="transition-colors hover:bg-red-100">
        Setup incomplete
      </Badge>
    </button>
  );
}

/**
 * The project manager's widgets in layout order. Consecutive half-width widgets share a row two by two; an odd one
 * out takes the full width, so no row is left half empty.
 */
function OverviewWidgets({ project: p, home, curve }: { project: ProjectSummary; home: ProjectHome; curve: ProgressCurve | undefined }) {
  const L = useLabels();
  const projectId = p.id;
  const { can, sees } = useAccess();
  const seesMoney = sees("contract_money");
  const targets = useMemo(() => (home.targets ?? []).flatMap((t) => (t.targetPercent === null ? [] : [{ end: t.end, percent: t.targetPercent }])), [home.targets]);
  const node = (key: WidgetKey<"project">): ReactNode => {
    switch (key) {
      case "setup":
        return setupView(home.setup, L) ? <ProjectSetupCard projectId={projectId} setup={home.setup} /> : null;
      case "status":
        return <StatusCard project={p} curve={curve} />;
      case "period":
        return can("periods", "view") ? <ThisPeriodCard projectId={projectId} /> : null;
      case "my_tasks":
        return <MyTasksCard projectId={projectId} />;
      case "milestones":
        return home.milestones ? <MilestonesCard projectId={projectId} milestones={home.milestones} /> : null;
      case "hindrances":
        return home.hindrances ? <HindrancesCard projectId={projectId} hindrances={home.hindrances} /> : null;
      case "spatial":
        return can("progress", "view") && can("locations", "view") ? <SpatialCard projectId={projectId} vertical={p.vertical} /> : null;
      case "s_curve":
        return curve && curve.months.length > 0 ? (
          <Card>
            <CardHeader
              title="Physical S-curve"
              subtitle={curve.baseline ? `Plan: ${curve.baseline.name}. ${targets.length ? `${L("target")}: each ${inSentence(L("period"))}'s ${inSentence(L("target", "many"))} on top of what was achieved before it. ` : ""}Weighted by value.` : "No baseline yet: achieved only"}
            />
            <CardBody>
              <SCurve curve={curve} target={{ name: L("target"), points: targets }} />
            </CardBody>
          </Card>
        ) : null;
      case "cash_flow":
        return seesMoney ? <CashFlowCard projectId={projectId} /> : null;
    }
  };
  const shown = home.widgets.flatMap((key) => {
    const n = node(key);
    return n === null ? [] : [{ key, half: widgetDef("project", key)?.area === "half", n }];
  });
  // Runs of half-width widgets, two to a row.
  const rows: (typeof shown)[] = [];
  for (const w of shown) {
    const last = rows.at(-1);
    if (w.half && last?.[0]?.half) last.push(w);
    else rows.push([w]);
  }
  return (
    <>
      {rows.map((row) =>
        row[0]!.half ? (
          <div key={row[0]!.key} className="grid grid-cols-1 gap-6 xl:grid-cols-2">
            {row.map((w, i) => (
              <div key={w.key} className={cn("min-w-0 [&>*]:h-full", row.length % 2 === 1 && i === row.length - 1 && "xl:col-span-2")}>
                {w.n}
              </div>
            ))}
          </div>
        ) : (
          <Fragment key={row[0]!.key}>{row[0]!.n}</Fragment>
        ),
      )}
    </>
  );
}

/** Value, progress and projected finish, from the same records as the variations and schedule screens. */
function StatusCard({ project: p, curve }: { project: ProjectSummary; curve: ProgressCurve | undefined }) {
  const L = useLabels();
  const projectId = p.id;
  const planned = curve?.plannedPercentToDate ?? null;
  // The same figures the variations and schedule screens show, so the overview never disagrees with them.
  const { can, sees } = useAccess();
  const variations = useQuery({ queryKey: ["variations", projectId], queryFn: () => api.get<{ summary: ContractValues; variations: VariationSummaryRow[] }>(`/projects/${projectId}/variations`), enabled: can("variations", "view") });
  const forecast = useQuery({ queryKey: ["forecast", projectId], queryFn: () => api.get<ScheduleForecast>(`/projects/${projectId}/schedule/forecast`), enabled: can("schedule", "view") });
  const contract = variations.data?.summary ?? null;
  const seesMoney = sees("contract_money");
  const projectedFinish = forecast.data?.projectedFinish ?? null;
  return (
    <Card>
      <CardHeader title={`${L("project")} status`} />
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
              <StatTile tone="blue" label="Planned by today" value={planned === null ? "-" : `${planned.toFixed(1)}%`} sub={curve && !curve.baseline ? "No baseline yet" : "From the active baseline"} />
            </>
          )}
          <StatTile tone="mint" label={L("progress")} value={`${p.progressPercent.toFixed(1)}%`} sub={planned !== null ? `Planned ${planned.toFixed(1)}% by today` : "Weighted by value"} />
          {/* The projected finish first, as on the schedule and cash forecast screens; the planned finish under it. */}
          {forecast.isLoading || projectedFinish ? (
            <StatTile
              tone="peach"
              label="Projected finish"
              value={forecast.isLoading ? "-" : formatDate(projectedFinish)}
              // Without a planned finish: the planned start, or that work has not started (never "Started -").
              sub={p.endDate ? `Planned finish ${formatDate(p.endDate)}` : p.startDate ? `Planned start ${formatDate(p.startDate)}` : p.progressPercent > 0 ? "No planned dates" : "Not started"}
            />
          ) : (
            <StatTile tone="peach" label="Planned finish" value={formatDate(p.endDate)} sub={`No ${inSentence(L("schedule"))} to project from yet`} />
          )}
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
          subtitle={hasLine ? `${L("progress")} along the ${inSentence(L("alignment"))} by ${inSentence(L("layer"))}. Click a ${inSentence(L("stretch"))} or photo for detail; hover the road for the ${inSentence(L("chainage"))}.` : undefined}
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
    <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
      <Card>
        <CardHeader
          title={`${L(overview.level, "many")} by ${inSentence(L(overview.column))}`}
          // Narrower than the card, so the 3D link keeps its place at the right of the title.
          subtitle={<span className="block max-w-[24rem]">{`Coloured by progress, weighted by value. Hover for planned and AI figures; click a ${inSentence(L(overview.column))} to see it in 3D.`}</span>}
          actions={<OpenIn3dLink projectId={projectId} />}
        />
        <CardBody className="overflow-x-auto">
          {locations.isLoading || project.isLoading ? (
            <PageLoading />
          ) : locations.error || project.error ? (
            <ErrorNote error={locations.error ?? project.error} />
          ) : (
            <StackView projectId={projectId} locations={locations.data!.locations} column={overview.column} level={overview.level} settings={project.data!.settings} />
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
