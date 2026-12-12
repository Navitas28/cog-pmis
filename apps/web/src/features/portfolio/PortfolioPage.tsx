import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { APPROVAL_TASK_ENTITY, ATTENTION_KINDS, type ProjectHealth } from "@pmis/shared";
import { Link, useNavigate } from "@tanstack/react-router";
import { AlertTriangle, CalendarClock, Check, ChevronRight, ClipboardList, FolderKanban, Lock, MapPin, Plus, ScanEye, Stamp, TrendingDown } from "lucide-react";
import { lazy, type ReactNode, Suspense } from "react";
import { VerticalIcon } from "@/components/AppShell";
import { Page } from "@/components/Page";
import { useToast } from "@/components/overlay";
import { Badge, Button, Card, CardBody, CardHeader, EmptyState, ErrorNote, PageLoading, ProgressBar, StatTile } from "@/components/ui";
import { useAccess } from "@/features/auth/session";
import { periodLabel } from "@/features/periods/PeriodsPage";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { formatDate, formatMoneyShort } from "@/lib/format";
import { LabelScope, inSentence, useLabels } from "@/lib/labels";
import type { Home, HomeProject, TaskRow } from "@/lib/types";

const PortfolioMap = lazy(() => import("./PortfolioMap"));

const healthTone: Record<ProjectHealth, "ok" | "warn" | "bad" | "neutral"> = { on_track: "ok", delayed: "warn", critical: "bad", no_plan: "neutral" };

/**
 * Home screen (domain model 19). Directors (admins) see the whole portfolio: status, money position and what needs
 * attention. Project managers and site engineers see their projects, what needs attention and their own tasks.
 */
export function PortfolioPage() {
  const home = useQuery({ queryKey: ["portfolio"], queryFn: () => api.get<Home>("/portfolio") });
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

/** The director view is for roles that see every project; its money follows the role's field visibility (ADR 0019). */
function HomeBody({ home, director }: { home: Home; director: boolean }) {
  const L = useLabels();
  const { sees } = useAccess();
  const seesMoney = sees("contract_money");
  const list = home.projects;
  const achieved = list.reduce((a, p) => a + Number(p.achievedValue), 0);
  const allocated = list.reduce((a, p) => a + Number(p.allocatedValue), 0);
  const count = (h: ProjectHealth) => list.filter((p) => p.health === h).length;
  const m = home.money;
  return (
    <>
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile
          tone="lavender"
          label={L("project", "many")}
          value={list.length}
          sub={[`${count("on_track")} ${inSentence(L("on_track"))}`, `${count("delayed")} ${inSentence(L("delayed"))}`, `${count("critical")} ${inSentence(L("critical"))}`].join(" · ")}
        />
        {seesMoney ? (
          <>
            <StatTile tone="blue" label="Contract value" value={formatMoneyShort(m.contractValue)} />
            <StatTile tone="mint" label="Work done (value)" value={formatMoneyShort(m.workDone)} sub={`${allocated > 0 ? ((achieved / allocated) * 100).toFixed(1) : "0.0"}% overall, weighted by value`} />
          </>
        ) : (
          <>
            <StatTile tone="blue" label={L("on_track")} value={count("on_track")} sub={`Of ${list.length} ${inSentence(L("project", list.length === 1 ? "one" : "many"))}`} valueTone={count("on_track") === list.length ? "ok" : undefined} />
            <StatTile tone="mint" label="Behind plan" value={count("delayed") + count("critical")} sub={`${count("critical")} ${inSentence(L("critical"))}`} valueTone={count("critical") ? "bad" : count("delayed") ? "warn" : "ok"} />
          </>
        )}
        {director && sees("margin") ? (
          <StatTile tone="peach" label="Net cash" value={formatMoneyShort(m.netCash)} valueTone={m.netCash < 0 ? "bad" : undefined} sub={`Received minus paid to ${inSentence(L("vendor", "many"))}`} />
        ) : (
          <StatTile tone="peach" label="Needs attention" value={home.attention.length} valueTone={home.attention.length ? "warn" : "ok"} sub="Items listed below" />
        )}
      </div>

      <div className={cn("grid gap-6", "xl:grid-cols-[minmax(0,1fr)_26rem]")}>
        <div className="min-w-0 space-y-6">
          {list.length > 0 && (
            <Card>
              <CardHeader title="Map" subtitle={`Every ${inSentence(L("project"))} by status. Click a pin for progress.`} />
              <CardBody>
                <Suspense fallback={<div className="h-[24rem] w-full animate-pulse rounded-xl border border-line bg-slate-100" aria-label="Loading map" />}>
                  <PortfolioMap projects={list} />
                </Suspense>
              </CardBody>
            </Card>
          )}
          <Card>
            <CardHeader title={L("project", "many")} subtitle="Progress weighted by value. The marker shows where the baseline plans to be today." />
            <CardBody>
              {list.length === 0 ? (
                <EmptyState icon={FolderKanban} title={`No ${inSentence(L("project", "many"))} yet`} body="Projects you are added to appear here." />
              ) : (
                <div className="grid gap-5 2xl:grid-cols-2">
                  {list.map((p) => (
                    <LabelScope key={p.id} vertical={p.vertical}>
                      <ProjectCard p={p} />
                    </LabelScope>
                  ))}
                </div>
              )}
            </CardBody>
          </Card>
        </div>
        <div className="space-y-6">
          <Attention home={home} />
          {director && seesMoney && <MoneyPosition money={m} cost={sees("cost")} margin={sees("margin")} />}
          <MyTasks />
        </div>
      </div>
    </>
  );
}

function ProjectCard({ p }: { p: HomeProject }) {
  const L = useLabels();
  const seesMoney = useAccess().sees("contract_money");
  const gap = p.plannedPercent === null ? null : p.progressPercent - p.plannedPercent;
  return (
    <Link to="/projects/$projectId" params={{ projectId: p.id }} className="group block rounded-xl border border-line bg-white p-6 transition-shadow hover:shadow-md" aria-label={p.name}>
      <div className="flex items-start gap-4">
        <div className="grid size-12 shrink-0 place-items-center rounded-full bg-brand-100 text-brand-600">
          <VerticalIcon vertical={p.vertical} className="size-6" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h3 className="truncate text-[1.0625rem] font-semibold text-ink">{p.name}</h3>
            <Badge tone="brand">{L(p.vertical)}</Badge>
          </div>
          <p className="mt-1 flex items-center gap-1 truncate text-sm text-muted">
            <MapPin className="size-3.5 shrink-0" />
            <span className="truncate">
              {[...new Set([p.groupName, p.city].filter(Boolean))].join(", ")} · {p.code}
            </span>
          </p>
          {p.customerName && (
            <p className="mt-0.5 truncate text-sm text-muted">
              {L("customer")}: {p.customerName}
            </p>
          )}
        </div>
        <Badge tone={healthTone[p.health]}>{L(p.health)}</Badge>
        <ChevronRight className="size-5 shrink-0 text-slate-400 transition-colors group-hover:text-brand-600" />
      </div>
      <div className="mt-6 flex items-end justify-between">
        <div>
          <p className="text-sm text-muted">Progress</p>
          <p className="tabular text-[1.625rem] font-semibold leading-tight">{p.progressPercent.toFixed(1)}%</p>
        </div>
        <div className="text-center">
          <p className="text-sm text-muted">Planned today</p>
          <p className="tabular text-[1.0625rem] font-semibold">
            {p.plannedPercent === null ? "-" : `${p.plannedPercent.toFixed(1)}%`}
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
        <span>Start {formatDate(p.startDate)}</span>
        {p.period && seesMoney && (
          <span>
            {periodLabel(p.period)}: achieved {formatMoneyShort(p.period.achievedValue)} of {formatMoneyShort(p.period.targetValue)} {inSentence(L("target"))}
          </span>
        )}
        <span>Finish {formatDate(p.endDate)}</span>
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
    overdue_action: {
      icon: <AlertTriangle className="size-4" />,
      text: `${n} ${inSentence(L("recovery_action", n === 1 ? "one" : "many"))} overdue`,
      to: "/projects/$projectId/periods",
      tone: "bg-red-50 text-red-700",
    },
    period_to_close: { icon: <Lock className="size-4" />, text: `${L("period")} ended: close and review it`, to: "/projects/$projectId/periods", tone: "bg-brand-50 text-brand-700" },
    ai_variance: {
      icon: <ScanEye className="size-4" />,
      text: `${n} ${inSentence(L("allocation", n === 1 ? "one" : "many"))} reported above the ${inSentence(L("ai_estimate"))}`,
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

function MoneyPosition({ money, cost, margin }: { money: Home["money"]; cost: boolean; margin: boolean }) {
  const L = useLabels();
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

function MyTasks() {
  const L = useLabels();
  const qc = useQueryClient();
  const toast = useToast();
  const tasks = useQuery({ queryKey: ["tasks", "mine", "open"], queryFn: () => api.get<TaskRow[]>("/tasks?scope=mine&status=open") });
  const done = useMutation({
    mutationFn: (id: string) => api.patch(`/tasks/${id}`, { status: "done" }),
    onSuccess: async () => {
      toast("ok", "Marked done");
      await Promise.all(["tasks", "portfolio", "period"].map((k) => qc.invalidateQueries({ queryKey: [k] })));
    },
    onError: (e) => toast("error", e.message),
  });
  return (
    <Card>
      <CardHeader title={`My ${inSentence(L("task", "many"))}`} subtitle={`${L("approval", "many")} waiting for you, open ${inSentence(L("recovery_action", "many"))} and other work assigned to you`} />
      <CardBody className="pt-1">
        {tasks.isLoading ? (
          <PageLoading />
        ) : tasks.error ? (
          <ErrorNote error={tasks.error} />
        ) : !tasks.data!.length ? (
          <p className="flex items-center gap-2 py-4 text-sm text-muted">
            <ClipboardList className="size-4" /> Nothing assigned to you.
          </p>
        ) : (
          <ul className="divide-y divide-line">
            {tasks.data!.map((t) =>
              t.entityType === APPROVAL_TASK_ENTITY && t.projectId && t.entityId ? (
                <li key={t.id} className="flex items-start gap-3 py-3" aria-label={t.title}>
                  <Stamp className="mt-0.5 size-4 shrink-0 text-brand-600" />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium">{t.title}</p>
                    <p className="text-[0.8125rem] text-muted">
                      {t.projectName} · waiting for your decision
                    </p>
                  </div>
                  <Link
                    to="/projects/$projectId/approvals/$requestId"
                    params={{ projectId: t.projectId, requestId: t.entityId }}
                    aria-label={`Review: ${t.title}`}
                    className="inline-flex h-8 shrink-0 items-center gap-1 rounded-full border border-line bg-white px-3 text-[0.8125rem] font-medium text-brand-600 hover:border-brand-200 hover:bg-brand-50"
                  >
                    Review <ChevronRight className="size-4" />
                  </Link>
                </li>
              ) : (
                <li key={t.id} className="flex items-start gap-3 py-3" aria-label={t.title}>
                  <CalendarClock className={cn("mt-0.5 size-4 shrink-0", t.overdue ? "text-bad" : "text-muted")} />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium">{t.title}</p>
                    <p className="text-[0.8125rem] text-muted">
                      {t.projectName} · due {formatDate(t.dueDate)} {t.overdue && <Badge tone="bad">Overdue</Badge>}
                    </p>
                  </div>
                  <Button size="sm" variant="ghost" title="Mark done" aria-label={`Mark done: ${t.title}`} onClick={() => done.mutate(t.id)}>
                    <Check className="size-4" />
                  </Button>
                </li>
              ),
            )}
          </ul>
        )}
      </CardBody>
    </Card>
  );
}
