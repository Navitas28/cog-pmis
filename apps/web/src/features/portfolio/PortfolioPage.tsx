import { useQuery } from "@tanstack/react-query";
import { ATTENTION_KINDS, type ProjectHealth, type WidgetArea, widgetDef, type WidgetKey, withLabels } from "@pmis/shared";
import { Link, useNavigate } from "@tanstack/react-router";
import { AlertTriangle, ChevronRight, FolderKanban, Lock, MapPin, OctagonAlert, Plus, ScanEye, TrendingDown } from "lucide-react";
import { Fragment, lazy, type ReactNode, Suspense } from "react";
import { VerticalIcon } from "@/components/AppShell";
import { Page } from "@/components/Page";
import { Badge, Button, Card, CardBody, CardHeader, EmptyState, ErrorNote, PageLoading, ProgressBar, StatTile } from "@/components/ui";
import { useAccess } from "@/features/auth/session";
import { MyTasksCard } from "@/features/home/MyTasksCard";
import { periodLabel } from "@/features/periods/PeriodsPage";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { formatDate, formatMoneyShort } from "@/lib/format";
import { LabelScope, inSentence, useLabels } from "@/lib/labels";
import type { Home, HomeProject } from "@/lib/types";
import { ApprovalsCard, CostRiskCard, PortfolioCashFlowCard } from "./DirectorWidgets";
import type { PortfolioHome } from "./home-types";
import { cardDates, healthCounts, healthNote } from "./project-health";

const PortfolioMap = lazy(() => import("./PortfolioMap"));

const healthTone: Record<ProjectHealth, "ok" | "warn" | "bad" | "neutral"> = { on_track: "ok", delayed: "warn", critical: "bad", no_value: "neutral", no_plan: "neutral" };

/**
 * Home screen (domain model 19). Directors (admins) see the whole portfolio; project managers and site engineers
 * their projects. The widgets and their order come from the company's home layout (ADR 0023).
 */
export function PortfolioPage() {
  const home = useQuery({ queryKey: ["portfolio"], queryFn: () => api.get<PortfolioHome>("/portfolio") });
  const navigate = useNavigate();
  const { can, allProjects } = useAccess();

  return (
    <Page
      title="Portfolio"
      subtitle={allProjects ? "Every project in the company" : "Your projects"}
      actions={
        can("projects", "create") && (
          <Button variant="primary" onClick={() => navigate({ to: "/projects/new" })}>
            <Plus className="size-4" /> New project
          </Button>
        )
      }
    >
      {home.isLoading ? <PageLoading /> : home.error ? <ErrorNote error={home.error} /> : <HomeBody home={home.data!} director={allProjects} />}
    </Page>
  );
}

/**
 * The home body: widgets in the order of the company's home layout (ADR 0023), as the API lists them for this role
 * (money widgets only with their tag). Full-width widgets go across the top, then the main and side columns.
 */
function HomeBody({ home, director }: { home: PortfolioHome; director: boolean }) {
  const L = useLabels();
  const list = home.projects;
  const area = (a: WidgetArea) => home.widgets.filter((k) => widgetDef("portfolio", k)?.area === a);
  const widget = (key: WidgetKey<"portfolio">): ReactNode => {
    switch (key) {
      case "summary":
        return <Summary key={key} home={home} director={director} />;
      case "map":
        return list.length > 0 ? (
          <Card key={key}>
            <CardHeader title="Map" subtitle={`Every ${inSentence(L("project"))} by status. Click a pin for progress.`} />
            <CardBody>
              <Suspense fallback={<div className="h-[24rem] w-full animate-pulse rounded-xl border border-line bg-slate-100" aria-label="Loading map" />}>
                <PortfolioMap projects={list} />
              </Suspense>
            </CardBody>
          </Card>
        ) : null;
      case "projects":
        return (
          <Card key={key}>
            <CardHeader title={L("project", "many")} subtitle="Progress weighted by value. The marker shows where the baseline plans to be today." />
            <CardBody>
              {list.length === 0 ? (
                <EmptyState icon={FolderKanban} title={`No ${inSentence(L("project", "many"))} yet`} body="Projects you are added to appear here." />
              ) : (
                // Two cards a row only when each card has room for its figures (a container query, not the screen width).
                <div className="@container">
                  <div className="grid gap-5 @[66rem]:grid-cols-2">
                    {list.map((p) => (
                      <LabelScope key={p.id} vertical={p.vertical}>
                        <ProjectCard p={p} blockingGaps={home.attention.find((a) => a.projectId === p.id && a.kind === "blocking_gaps")?.count ?? 0} />
                      </LabelScope>
                    ))}
                  </div>
                </div>
              )}
            </CardBody>
          </Card>
        );
      case "cash_flow":
        return home.cashFlow ? <PortfolioCashFlowCard key={key} cashFlow={home.cashFlow} /> : null;
      case "attention":
        return <Attention key={key} home={home} />;
      case "approvals":
        return home.approvals ? <ApprovalsCard key={key} approvals={home.approvals} /> : null;
      case "cost_risk":
        return home.costRisk ? <CostRiskCard key={key} rows={home.costRisk} /> : null;
      case "money":
        return <MoneyPosition key={key} money={home.money} />;
      case "my_tasks":
        return <MyTasksCard key={key} withoutApprovals={home.widgets.includes("approvals")} />;
    }
  };
  const main = area("main");
  const side = area("side");
  return (
    <>
      {area("full").map(widget)}
      {(main.length > 0 || side.length > 0) && (
        <div className={cn("grid gap-6", main.length && side.length && "xl:grid-cols-[minmax(0,1fr)_26rem]")}>
          {main.length > 0 && <div className="min-w-0 space-y-6">{main.map(widget)}</div>}
          {side.length > 0 && <div className="min-w-0 space-y-6">{side.map(widget)}</div>}
        </div>
      )}
    </>
  );
}

/** Headline tiles: projects by status, contract value and work done (or status counts without money), net cash. */
function Summary({ home, director }: { home: PortfolioHome; director: boolean }) {
  const L = useLabels();
  const { sees } = useAccess();
  const seesMoney = sees("contract_money");
  const list = home.projects;
  const achieved = list.reduce((a, p) => a + Number(p.achievedValue), 0);
  const allocated = list.reduce((a, p) => a + Number(p.allocatedValue), 0);
  const count = (h: ProjectHealth) => list.filter((p) => p.health === h).length;
  const m = home.money;
  return (
    <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-4">
      <StatTile
        tone="lavender"
        label={L("project", "many")}
        value={list.length}
        sub={healthCounts(
          list.map((p) => p.health),
          L,
        ).map((c, i) => (
          // Each count stays on one line; the list wraps between them.
          <Fragment key={c}>
            {i > 0 && " · "}
            <span className="whitespace-nowrap">{c}</span>
          </Fragment>
        ))}
      />
      {seesMoney ? (
        <>
          <StatTile tone="blue" label="Contract value" value={formatMoneyShort(m.contractValue)} />
          <StatTile tone="mint" label="Work done (value)" value={formatMoneyShort(m.workDone)} sub={`${allocated > 0 ? ((achieved / allocated) * 100).toFixed(1) : "0.0"}% overall, weighted by value`} />
        </>
      ) : (
        <>
          <StatTile tone="blue" label={L("on_track")} value={count("on_track")} sub={`of ${list.length} ${inSentence(L("project", list.length === 1 ? "one" : "many"))}`} valueTone={count("on_track") === list.length ? "ok" : undefined} />
          <StatTile tone="mint" label="Behind plan" value={count("delayed") + count("critical")} sub={`${count("critical")} ${inSentence(L("critical"))}`} valueTone={count("critical") ? "bad" : count("delayed") ? "warn" : "ok"} />
        </>
      )}
      {director && sees("margin") ? (
        <StatTile tone="peach" label="Net cash" value={formatMoneyShort(m.netCash)} valueTone={m.netCash < 0 ? "bad" : undefined} sub={`Received minus paid to ${inSentence(L("vendor", "many"))}`} />
      ) : (
        <StatTile tone="peach" label="Needs attention" value={home.attention.length} valueTone={home.attention.length ? "warn" : "ok"} sub={home.attention.length === 1 ? "item listed below" : "items listed below"} />
      )}
    </div>
  );
}

/** A project's card. blockingGaps: open blocking data gaps the caller can see, from the needs attention list (ADR 0026). */
function ProjectCard({ p, blockingGaps }: { p: HomeProject; blockingGaps: number }) {
  const L = useLabels();
  const seesMoney = useAccess().sees("contract_money");
  const gap = p.plannedPercent === null ? null : p.progressPercent - p.plannedPercent;
  const note = healthNote(p, L);
  const dates = cardDates(p);
  const fromSchedule = withLabels("From the {schedule}: no date is set on the {project}", (k, f) => L(k, f));
  return (
    <Link to="/projects/$projectId" params={{ projectId: p.id }} className="group block rounded-xl border border-line bg-white p-6 transition-shadow hover:shadow-md" aria-label={p.name}>
      <div className="flex items-start gap-4">
        <div className="grid size-12 shrink-0 place-items-center rounded-full bg-brand-100 text-brand-600">
          <VerticalIcon vertical={p.vertical} className="size-6" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h3 className="truncate text-[1.0625rem] font-semibold text-ink">{p.name}</h3>
            <Badge tone="brand" className="shrink-0">
              {L(p.vertical)}
            </Badge>
          </div>
          <p className="mt-1 flex items-center gap-1 truncate text-sm text-muted">
            <MapPin className="size-3.5 shrink-0" />
            <span className="truncate">
              {[[...new Set([p.groupName, p.city].filter(Boolean))].join(", "), p.code].filter(Boolean).join(" · ")}
            </span>
          </p>
          {p.customerName && (
            <p className="mt-0.5 truncate text-sm text-muted">
              {L("customer")}: {p.customerName}
            </p>
          )}
        </div>
        {blockingGaps > 0 && (
          <Badge tone="bad" className="shrink-0">
            <span title={`${blockingGaps} to fix: see ${inSentence(L("project"))} setup`}>Setup incomplete</span>
          </Badge>
        )}
        <Badge tone={healthTone[p.health]} className="shrink-0">
          <span title={note ?? undefined}>{L(p.health)}</span>
        </Badge>
        <ChevronRight className="size-5 shrink-0 text-slate-400 transition-colors group-hover:text-brand-600" />
      </div>
      <div className="mt-6 flex items-end justify-between">
        <div>
          <p className="text-sm text-muted">{L("progress")}</p>
          <p className="tabular text-[1.625rem] font-semibold leading-tight">{p.progressPercent.toFixed(1)}%</p>
        </div>
        <div className="text-center">
          <p className="text-sm text-muted">Planned today</p>
          <p className="tabular text-[1.0625rem] font-semibold">
            {p.plannedPercent === null ? <span title={note ?? undefined}>-</span> : `${p.plannedPercent.toFixed(1)}%`}
            {gap !== null && <span className={cn("ml-1.5 text-sm font-medium", gap < 0 ? "text-bad" : "text-ok")}>({`${gap >= 0 ? "+" : ""}${gap.toFixed(1)} pts`})</span>}
          </p>
        </div>
        {seesMoney ? (
          <div className="text-right">
            <p className="text-sm text-muted">Contract value</p>
            <p className="tabular text-[1.0625rem] font-semibold">{formatMoneyShort(p.boqValue)}</p>
          </div>
        ) : (
          <div className="text-right">
            <p className="text-sm text-muted">{L("period")}</p>
            <p className="text-[1.0625rem] font-semibold">{p.period ? periodLabel(p.period) : "-"}</p>
          </div>
        )}
      </div>
      <ProgressBar value={p.progressPercent} planned={p.plannedPercent ?? undefined} className="mt-3" />
      <div className="mt-3 flex justify-between text-[0.8125rem] text-muted">
        <span title={dates.start.fromSchedule ? fromSchedule : undefined}>Start {formatDate(dates.start.date)}</span>
        {p.period && seesMoney && (
          <span>
            {periodLabel(p.period)}: achieved {formatMoneyShort(p.period.achievedValue)} of {formatMoneyShort(p.period.targetValue)} {inSentence(L("target"))}
          </span>
        )}
        <span title={dates.finish.fromSchedule ? fromSchedule : undefined}>Finish {formatDate(dates.finish.date)}</span>
      </div>
    </Link>
  );
}

/** What needs a decision or a follow-up, grouped by project, worst first. */
function Attention({ home }: { home: Home }) {
  const order: readonly string[] = ATTENTION_KINDS;
  const byProject = home.projects
    .map((p) => ({ p, items: home.attention.filter((a) => a.projectId === p.id).sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind)) }))
    .filter((g) => g.items.length > 0)
    .sort((a, b) => order.indexOf(a.items[0]!.kind) - order.indexOf(b.items[0]!.kind));
  return (
    <Card>
      <CardHeader title="Needs attention" />
      <CardBody className="space-y-5 pt-1">
        {byProject.length === 0 ? (
          <p className="py-4 text-sm text-muted">Nothing needs attention right now.</p>
        ) : (
          byProject.map(({ p, items }) => (
            <LabelScope key={p.id} vertical={p.vertical}>
              <section aria-label={`Needs attention: ${p.name}`}>
                <h3 className="text-[0.8125rem] font-semibold uppercase tracking-wide text-muted">{p.name}</h3>
                <ul className="mt-1 divide-y divide-line">
                  {items.map((a) => (
                    <AttentionItem key={a.kind} a={a} />
                  ))}
                </ul>
              </section>
            </LabelScope>
          ))
        )}
      </CardBody>
    </Card>
  );
}

function AttentionItem({ a }: { a: Home["attention"][number] }) {
  const L = useLabels();
  const n = a.count;
  const spec: Record<Home["attention"][number]["kind"], { icon: ReactNode; text: string; to: string; tone: string }> = {
    critical: { icon: <TrendingDown className="size-4" />, text: `${L("critical")}: well behind the baseline plan`, to: "/projects/$projectId", tone: "bg-red-50 text-red-700" },
    delayed: { icon: <TrendingDown className="size-4" />, text: `${L("delayed")}: behind the baseline plan`, to: "/projects/$projectId", tone: "bg-amber-50 text-amber-700" },
    // The project overview's setup widget lists the gaps with a link to fix each, and counts the blocking ones "N to fix".
    blocking_gaps: {
      icon: <OctagonAlert className="size-4" />,
      text: `Setup incomplete: ${n} to fix`,
      to: "/projects/$projectId",
      tone: "bg-red-50 text-red-700",
    },
    overdue_action: {
      icon: <AlertTriangle className="size-4" />,
      text: `${n} ${inSentence(L("recovery_action", n === 1 ? "one" : "many"))} overdue`,
      to: "/projects/$projectId/periods",
      tone: "bg-red-50 text-red-700",
    },
    period_to_close: { icon: <Lock className="size-4" />, text: `${L("period")} ended: close and review it`, to: "/projects/$projectId/periods", tone: "bg-brand-50 text-brand-700" },
    ai_variance: {
      icon: <ScanEye className="size-4" />,
      text: `${n} ${inSentence(L("allocation", n === 1 ? "one" : "many"))}: ${inSentence(L("site_team", "short"))} and AI differ`,
      to: "/projects/$projectId/observations",
      tone: "bg-ai-soft text-ai",
    },
    pending_review: {
      icon: <ScanEye className="size-4" />,
      text: `${n} ${inSentence(L("observation", n === 1 ? "one" : "many"))} to review`,
      to: "/projects/$projectId/observations",
      tone: "bg-ai-soft text-ai",
    },
  };
  const s = spec[a.kind];
  return (
    <li>
      <Link to={s.to} params={{ projectId: a.projectId }} className="group flex items-center gap-3 py-2.5">
        <span className={cn("grid size-8 shrink-0 place-items-center rounded-full", s.tone)}>{s.icon}</span>
        <span className="min-w-0 flex-1 text-sm font-medium text-ink">{s.text}</span>
        <ChevronRight className="size-4 shrink-0 text-slate-400 group-hover:text-brand-600" />
      </Link>
    </li>
  );
}

function MoneyPosition({ money }: { money: Home["money"] }) {
  const L = useLabels();
  const { sees } = useAccess();
  const cost = sees("cost");
  const margin = sees("margin");
  const row = (label: string, value: number, note?: string, tone?: string) => (
    <div className="flex items-baseline justify-between py-2.5">
      <span className="text-sm">
        {label}
        {note && <span className="ml-1.5 text-[0.8125rem] text-muted">{note}</span>}
      </span>
      <span className={cn("tabular font-semibold", tone)}>{formatMoneyShort(value)}</span>
    </div>
  );
  return (
    <Card>
      <CardHeader title="Money position" subtitle="All projects, from recorded bills and payments" />
      <CardBody className="divide-y divide-line pt-1">
        {row("Contract value", money.contractValue)}
        {row("Billed to date", money.billed)}
        {row("Certified to date", money.certified)}
        {row(`Due from ${inSentence(L("customer", "many"))}`, money.receivable, "certified, not received")}
        {row(`${L("retention")} held`, money.retentionHeld, "on certified bills")}
        {row("Received", money.received)}
        {cost && row(`Paid to ${inSentence(L("vendor", "many"))}`, money.paid)}
        {margin && row("Net cash", money.netCash, "received minus paid", money.netCash < 0 ? "text-bad" : "text-ok")}
      </CardBody>
    </Card>
  );
}
