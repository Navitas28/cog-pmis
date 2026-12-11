import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { MapPin } from "lucide-react";
import { VerticalIcon } from "@/components/AppShell";
import { Badge, Card, EmptyState, ErrorNote, PageHeader, PageLoading, ProgressBar, Stat } from "@/components/ui";
import { api } from "@/lib/api";
import { formatDate, formatMoneyShort } from "@/lib/format";
import { LabelScope, useLabels } from "@/lib/labels";
import type { ProjectSummary } from "@/lib/types";

export function PortfolioPage() {
  const projects = useQuery({ queryKey: ["projects"], queryFn: () => api.get<ProjectSummary[]>("/projects") });
  const L = useLabels();

  if (projects.isLoading) return <PageLoading />;
  if (projects.error) return <ErrorNote error={projects.error} />;
  const list = projects.data ?? [];
  const totalValue = list.reduce((a, p) => a + Number(p.boqValue), 0);
  const achieved = list.reduce((a, p) => a + Number(p.achievedValue), 0);
  const allocated = list.reduce((a, p) => a + Number(p.allocatedValue), 0);

  return (
    <div className="mx-auto max-w-6xl px-8 py-7">
      <PageHeader title="Portfolio" subtitle={`${list.length} ${L("project", list.length === 1 ? "one" : "many").toLowerCase()}`} />

      <Card className="mb-6 grid grid-cols-2 gap-6 px-6 py-5 md:grid-cols-4">
        <Stat label={L("project", "many")} value={list.length} />
        <Stat label="Contract value" value={formatMoneyShort(totalValue)} />
        <Stat label="Work done (value)" value={formatMoneyShort(achieved)} />
        <Stat label="Overall progress" value={`${allocated > 0 ? ((achieved / allocated) * 100).toFixed(1) : "0.0"}%`} sub="Weighted by value" />
      </Card>

      {list.length === 0 ? (
        <Card>
          <EmptyState title={`No ${L("project", "many").toLowerCase()} yet`} body="Projects you are added to appear here." />
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {list.map((p) => (
            <LabelScope key={p.id} vertical={p.vertical}>
              <ProjectCard p={p} />
            </LabelScope>
          ))}
        </div>
      )}
    </div>
  );
}

function ProjectCard({ p }: { p: ProjectSummary }) {
  const L = useLabels();
  return (
    <Link to="/projects/$projectId" params={{ projectId: p.id }} className="group block">
      <Card className="p-5 transition-shadow group-hover:shadow-md">
        <div className="flex items-start gap-3">
          <div className="grid size-10 shrink-0 place-items-center rounded-lg bg-brand-50 text-brand-700">
            <VerticalIcon vertical={p.vertical} className="size-5" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <h3 className="truncate text-[15px] font-semibold text-ink">{p.name}</h3>
              <Badge tone="neutral">{p.code}</Badge>
            </div>
            <p className="mt-0.5 flex items-center gap-1 truncate text-[13px] text-muted">
              <MapPin className="size-3.5" />
              {[...new Set([p.groupName, p.city].filter(Boolean))].join(", ")}
              {p.customerName && <span className="truncate"> · {L("customer")}: {p.customerName}</span>}
            </p>
          </div>
          <Badge tone="brand">{L(p.vertical)}</Badge>
        </div>
        <div className="mt-5 flex items-end justify-between">
          <div>
            <p className="text-xs text-muted">Progress</p>
            <p className="tabular text-2xl font-semibold">{p.progressPercent.toFixed(1)}%</p>
          </div>
          <div className="text-right">
            <p className="text-xs text-muted">Contract value</p>
            <p className="tabular text-[15px] font-semibold">{formatMoneyShort(p.boqValue)}</p>
          </div>
        </div>
        <ProgressBar value={p.progressPercent} className="mt-2" />
        <div className="mt-3 flex justify-between text-xs text-muted">
          <span>Start {formatDate(p.startDate)}</span>
          <span>
            {p.locationCount} {L("location", "many").toLowerCase()}
          </span>
          <span>Finish {formatDate(p.endDate)}</span>
        </div>
      </Card>
    </Link>
  );
}
