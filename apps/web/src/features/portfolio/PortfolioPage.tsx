import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { ChevronRight, FolderKanban, MapPin, Plus } from "lucide-react";
import { VerticalIcon } from "@/components/AppShell";
import { Page } from "@/components/Page";
import { Badge, Button, Card, CardBody, CardHeader, EmptyState, ErrorNote, PageLoading, ProgressBar, StatTile } from "@/components/ui";
import { useMe } from "@/features/auth/session";
import { api } from "@/lib/api";
import { formatDate, formatMoneyShort } from "@/lib/format";
import { LabelScope, inSentence, useLabels } from "@/lib/labels";
import type { ProjectSummary } from "@/lib/types";

export function PortfolioPage() {
  const projects = useQuery({ queryKey: ["projects"], queryFn: () => api.get<ProjectSummary[]>("/projects") });
  const L = useLabels();
  const navigate = useNavigate();
  const { data: me } = useMe();

  return (
    <Page
      title="Portfolio"
      actions={
        me?.role !== "site_engineer" && (
          <Button variant="primary" onClick={() => navigate({ to: "/projects/new" })}>
            <Plus className="size-4" /> New project
          </Button>
        )
      }
    >
      {projects.isLoading ? (
        <PageLoading />
      ) : projects.error ? (
        <ErrorNote error={projects.error} />
      ) : (
        <PortfolioBody list={projects.data ?? []} />
      )}
    </Page>
  );

  function PortfolioBody({ list }: { list: ProjectSummary[] }) {
    const totalValue = list.reduce((a, p) => a + Number(p.boqValue), 0);
    const achieved = list.reduce((a, p) => a + Number(p.achievedValue), 0);
    const allocated = list.reduce((a, p) => a + Number(p.allocatedValue), 0);
    return (
      <>
        <Card>
          <CardHeader title="Portfolio summary" subtitle="All projects you can access" />
          <CardBody className="grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-4">
            <StatTile tone="lavender" label={L("project", "many")} value={list.length} />
            <StatTile tone="blue" label="Contract value" value={formatMoneyShort(totalValue)} />
            <StatTile tone="mint" label="Work done (value)" value={formatMoneyShort(achieved)} />
            <StatTile tone="peach" label="Overall progress" value={`${allocated > 0 ? ((achieved / allocated) * 100).toFixed(1) : "0.0"}%`} sub="Weighted by value" />
          </CardBody>
        </Card>

        <Card>
          <CardHeader title={L("project", "many")} />
          <CardBody>
            {list.length === 0 ? (
              <EmptyState icon={FolderKanban} title={`No ${inSentence(L("project", "many"))} yet`} body="Projects you are added to appear here." />
            ) : (
              <div className="grid gap-5 lg:grid-cols-2">
                {list.map((p) => (
                  <LabelScope key={p.id} vertical={p.vertical}>
                    <ProjectCard p={p} />
                  </LabelScope>
                ))}
              </div>
            )}
          </CardBody>
        </Card>
      </>
    );
  }
}

function ProjectCard({ p }: { p: ProjectSummary }) {
  const L = useLabels();
  return (
    <Link to="/projects/$projectId" params={{ projectId: p.id }} className="group block rounded-xl border border-line bg-white p-6 transition-shadow hover:shadow-md">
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
        <ChevronRight className="size-5 shrink-0 text-slate-400 transition-colors group-hover:text-brand-600" />
      </div>
      <div className="mt-6 flex items-end justify-between">
        <div>
          <p className="text-sm text-muted">Progress</p>
          <p className="tabular text-[1.625rem] font-semibold leading-tight">{p.progressPercent.toFixed(1)}%</p>
        </div>
        <div className="text-right">
          <p className="text-sm text-muted">Contract value</p>
          <p className="tabular text-[1.0625rem] font-semibold">{formatMoneyShort(p.boqValue)}</p>
        </div>
      </div>
      <ProgressBar value={p.progressPercent} className="mt-3" />
      <div className="mt-3 flex justify-between text-[0.8125rem] text-muted">
        <span>Start {formatDate(p.startDate)}</span>
        <span>
          {p.locationCount} {inSentence(L("location", "many"))}
        </span>
        <span>Finish {formatDate(p.endDate)}</span>
      </div>
    </Link>
  );
}
