import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { formatChainage, formatChainageRange } from "@pmis/shared";
import { ChevronDown, ChevronRight, ClipboardCheck, MapPin, NotebookPen, Plus } from "lucide-react";
import { useMemo, useState } from "react";
import { PhotoViewer } from "@/components/media/PhotoViewer";
import { Page } from "@/components/Page";
import { SCurve } from "@/components/SCurve";
import { Badge, Button, Card, CardBody, CardHeader, EmptyState, ErrorNote, PageLoading, ProgressBar, StatTile } from "@/components/ui";
import { useAccess } from "@/features/auth/session";
import { DataGapBanner } from "@/features/gaps";
import { useProject, useProjectId } from "@/features/project/useProject";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { formatDate, formatMoneyShort, formatPercent, formatQty } from "@/lib/format";
import { inSentence, useLabels } from "@/lib/labels";
import type { LocationProgress, LocationProgressResponse, ProgressCurve, ProgressEntryRow } from "@/lib/types";
import { mediaUrl } from "@/lib/uploads";
import { DailyNoteModal } from "@/features/daily-report/DailyNoteModal";
import { DailyProgressChart } from "@/features/daily-report/DailyProgressChart";
import { RecordProgressDrawer } from "./RecordProgressDrawer";

export function ProgressPage() {
  const projectId = useProjectId();
  const project = useProject();
  const L = useLabels();
  const { can, sees } = useAccess();
  const seesValue = sees("contract_money");
  const locations = useQuery({ queryKey: ["progress-locations", projectId], queryFn: () => api.get<LocationProgressResponse>(`/projects/${projectId}/progress/locations`) });
  const curve = useQuery({ queryKey: ["curve", projectId], queryFn: () => api.get<ProgressCurve>(`/projects/${projectId}/progress/curve`) });
  const [selected, setSelected] = useState<LocationProgress | null>(null);
  const entries = useQuery({
    queryKey: ["progress-entries", projectId, selected?.id ?? null],
    queryFn: () => api.get<ProgressEntryRow[]>(`/projects/${projectId}/progress-entries?limit=30${selected ? `&locationNodeId=${selected.id}` : ""}`),
  });
  const [record, setRecord] = useState<{ locationId: string | null } | null>(null);
  const [noting, setNoting] = useState(false);
  const navigate = useNavigate();

  if (project.isLoading || locations.isLoading) return <PageLoading />;
  if (project.error || locations.error) return <ErrorNote error={project.error ?? locations.error} />;
  const data = locations.data!;
  const roots = data.locations.filter((l) => !l.parentId);
  const value = roots.reduce((s, l) => s + Number(l.value), 0);
  const achieved = roots.reduce((s, l) => s + Number(l.achievedValue), 0);
  const planned = roots.reduce((s, l) => s + Number(l.plannedValue), 0);
  // Without contract money (ADR 0019) the values are left out; the curve's shares are of the same allocated value.
  const achievedPct = seesValue ? (value > 0 ? (achieved / value) * 100 : null) : (curve.data?.achievedPercentToDate ?? null);
  const plannedPct = !data.hasPlan ? null : seesValue ? (value > 0 ? (planned / value) * 100 : null) : (curve.data?.plannedPercentToDate ?? null);
  const gap = achievedPct !== null && plannedPct !== null ? achievedPct - plannedPct : null;

  return (
    <Page
      title={L("progress")}
      subtitle={`Weighted by value, as of ${formatDate(data.asOf)}`}
      actions={
        <>
          <Link to="/projects/$projectId/daily-report" params={{ projectId }} className="inline-flex">
            <Button variant="ghost">{L("daily_report")}</Button>
          </Link>
          {can("progress", "create") && (
            <>
              <Button onClick={() => setNoting(true)}>
                <NotebookPen className="size-4" /> {L("daily_note")}
              </Button>
              <Button variant="primary" onClick={() => setRecord({ locationId: selected?.id ?? null })}>
                <Plus className="size-4" /> Record {inSentence(L("progress_entry"))}
              </Button>
            </>
          )}
        </>
      }
    >
      <DataGapBanner area="progress" />
      <div className="grid grid-cols-2 gap-5 xl:grid-cols-4">
        <StatTile tone="lavender" label="Achieved" value={formatPercent(achievedPct)} sub={seesValue ? `${formatMoneyShort(achieved)} of ${formatMoneyShort(value)}` : "Share of all allocated work"} />
        <StatTile tone="blue" label="Planned by today" value={formatPercent(plannedPct)} sub={data.hasPlan ? `From the active ${inSentence(L("baseline"))}` : `Freeze a ${inSentence(L("baseline"))} to compare`} />
        <StatTile tone="mint" label="Ahead or behind" value={gap === null ? "-" : `${gap >= 0 ? "+" : ""}${gap.toFixed(1)} pts`} valueTone={gap === null ? undefined : gap < -5 ? "bad" : gap < 0 ? "warn" : "ok"} sub="Achieved minus planned" />
        <StatTile tone="peach" label="Latest update" value={formatDate(entries.data?.[0]?.workDate)} sub={entries.data?.[0] ? `${entries.data[0].author ?? ""} · ${entries.data[0].locationName}` : "No updates yet"} />
      </div>

      {curve.data && curve.data.months.length > 0 && (
        <Card>
          <CardHeader title="S-curve" subtitle={curve.data.baseline ? `Planned from ${curve.data.baseline.name}; achieved from ${inSentence(L("progress_entry", "many"))}` : "Achieved only. Freeze a baseline to see the plan."} />
          <CardBody>
            <SCurve curve={curve.data} height={300} />
          </CardBody>
        </Card>
      )}

      <DailyProgressChart projectId={projectId} onPick={(date) => void navigate({ to: "/projects/$projectId/daily-report", params: { projectId }, search: { date } })} />

      <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Card>
          <CardHeader title={`${L("progress")} by ${inSentence(L("location"))}`} subtitle="Bar: achieved. Dark mark: planned by today. Click a row to see its updates." />
          <CardBody className="px-0 pb-2">
            {data.locations.length === 0 ? (
              <div className="px-7 pb-5">
                <EmptyState title={`No ${inSentence(L("location", "many"))} yet`} />
              </div>
            ) : (
              <LocationProgressTree rows={data.locations} selectedId={selected?.id ?? null} onSelect={(l) => setSelected((s) => (s?.id === l.id ? null : l))} onRecord={can("progress", "create") ? (l) => setRecord({ locationId: l.id }) : undefined} />
            )}
          </CardBody>
        </Card>

        <Card>
          <CardHeader
            title={selected ? `Updates at ${selected.name}` : "Latest updates"}
            actions={
              selected && (
                <Button size="sm" variant="ghost" onClick={() => setSelected(null)}>
                  Show all
                </Button>
              )
            }
          />
          <CardBody className="pt-2">
            {entries.isLoading ? (
              <PageLoading />
            ) : !entries.data?.length ? (
              <EmptyState icon={ClipboardCheck} title={`No ${inSentence(L("progress_entry", "many"))} yet`} body="Updates recorded on site appear here with their photos." />
            ) : (
              <ul className="-mr-3 max-h-[40rem] divide-y divide-line overflow-y-auto pr-3">
                {entries.data.map((e) => (
                  <EntryItem key={e.id} e={e} projectId={projectId} />
                ))}
              </ul>
            )}
          </CardBody>
        </Card>
      </div>

      {noting && <DailyNoteModal projectId={projectId} date={data.asOf} onClose={() => setNoting(false)} />}
      {record && <RecordProgressDrawer projectId={projectId} vertical={project.data!.vertical} initialLocationId={record.locationId} onClose={() => setRecord(null)} />}
    </Page>
  );
}

function LocationProgressTree({ rows, selectedId, onSelect, onRecord }: { rows: LocationProgress[]; selectedId: string | null; onSelect: (l: LocationProgress) => void; onRecord?: (l: LocationProgress) => void }) {
  const L = useLabels();
  const children = useMemo(() => {
    const m = new Map<string | null, LocationProgress[]>();
    for (const r of rows) m.set(r.parentId, [...(m.get(r.parentId) ?? []), r]);
    return m;
  }, [rows]);
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set(rows.filter((r) => r.depth >= 2 && children.has(r.id)).map((r) => r.id)));
  const toggle = (id: string) =>
    setCollapsed((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const out: React.ReactNode[] = [];
  const walk = (parentId: string | null) => {
    for (const r of children.get(parentId) ?? []) {
      const kids = children.get(r.id) ?? [];
      const behind = r.percent !== null && r.plannedPercent !== null && r.plannedPercent - r.percent >= 10;
      out.push(
        <div
          key={r.id}
          role="group"
          aria-label={r.name}
          className={cn("group flex cursor-pointer items-center gap-3 border-b border-line px-4 py-2.5 md:px-7 last:border-b-0 hover:bg-slate-50", selectedId === r.id && "bg-brand-50 hover:bg-brand-50")}
          onClick={() => onSelect(r)}
        >
          <div className="flex min-w-0 flex-1 items-center gap-2" style={{ paddingLeft: r.depth * 20 }}>
            {kids.length > 0 ? (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  toggle(r.id);
                }}
                className="rounded p-0.5 text-muted hover:bg-slate-200"
                aria-label={collapsed.has(r.id) ? "Expand" : "Collapse"}
              >
                {collapsed.has(r.id) ? <ChevronRight className="size-4" /> : <ChevronDown className="size-4" />}
              </button>
            ) : (
              <span className="w-5 shrink-0" />
            )}
            <span className="min-w-0">
              <span className="block truncate text-[0.9375rem] font-medium">{r.name}</span>
              <span className="block truncate text-xs text-muted">
                {L(r.nodeType)}
                {/* Generated stretch names already carry their chainage; show it only when the name does not. */}
                {r.fromChainage !== null && r.toChainage !== null && Number(r.toChainage) > Number(r.fromChainage) && !r.name.includes(formatChainage(Number(r.fromChainage))) && ` · ${formatChainage(Number(r.fromChainage))} to ${formatChainage(Number(r.toChainage))}`}
                {Number(r.value) > 0 && ` · ${formatMoneyShort(r.value)}`}
              </span>
            </span>
          </div>
          {r.percent !== null ? (
            <div className="flex w-36 shrink-0 items-center gap-3 md:w-[16.25rem]">
              <ProgressBar value={r.percent} planned={r.plannedPercent ?? undefined} className="flex-1" />
              <span className={cn("tabular w-14 text-right text-sm font-medium", behind && "text-warn")} title={r.plannedPercent !== null ? `Planned ${r.plannedPercent.toFixed(1)}%` : undefined}>
                {r.percent.toFixed(1)}%
              </span>
            </div>
          ) : (
            <span className="w-36 shrink-0 text-right text-[0.8125rem] text-muted md:w-[16.25rem]">No work placed</span>
          )}
          <Button
            size="sm"
            variant="ghost"
            className={cn("opacity-0 group-hover:opacity-100 focus:opacity-100 max-md:opacity-100", (r.percent === null || !onRecord) && "invisible")}
            aria-label={`Record ${inSentence(L("progress"))} at ${r.name}`}
            onClick={(e) => {
              e.stopPropagation();
              onRecord?.(r);
            }}
          >
            <Plus className="size-4" />
          </Button>
        </div>,
      );
      if (!collapsed.has(r.id)) walk(r.id);
    }
  };
  walk(null);
  return <div>{out}</div>;
}

function EntryItem({ e, projectId }: { e: ProgressEntryRow; projectId: string }) {
  const [viewing, setViewing] = useState<number | null>(null);
  const L = useLabels();
  const qty = Number(e.quantity);
  const range =
    e.fromChainage !== null && e.toChainage !== null ? formatChainageRange(Number(e.fromChainage), Number(e.toChainage), e.side) : null;
  const what = e.stage ? `${L("stage")}: ${L(e.stage)}` : range && e.action === "remove" ? `Removed ${range}` : range;
  return (
    <li className="py-3.5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-sm font-medium">
            {e.itemCode} {e.itemName}
          </p>
          <p className="text-[0.8125rem] text-muted">
            {e.locationParent ? `${e.locationParent} · ${e.locationName}` : e.locationName}
            {e.layer && ` · ${L(e.layer)}`}
            {what && ` · ${what}`}
          </p>
        </div>
        <div className="shrink-0 text-right">
          <p className={cn("tabular text-sm font-semibold", qty < 0 && "text-bad")}>
            {qty > 0 ? "+" : ""}
            {formatQty(qty)} {e.unit}
          </p>
          <p className="text-[0.8125rem] text-muted">{formatDate(e.workDate)}</p>
        </div>
      </div>
      <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[0.8125rem] text-muted">
        {e.observationId ? (
          <Link to="/projects/$projectId/observations" params={{ projectId }} title={`From an accepted ${inSentence(L("observation"))}`} className="rounded-full hover:opacity-80">
            <Badge tone="ai">{L(e.source)}</Badge>
          </Link>
        ) : (
          <Badge tone={e.source === "ai_accepted" ? "ai" : "neutral"}>{L(e.source)}</Badge>
        )}
        {e.action === "remove" && <Badge tone="bad">Range correction</Badge>}
        {e.author && <span>{e.author}</span>}
        {e.note && <span className="truncate italic">"{e.note}"</span>}
      </div>
      {e.photos.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-2">
          {e.photos.map((p, i) => (
            <button
              key={p.id}
              type="button"
              onClick={() => setViewing(i)}
              className="group relative block size-16 cursor-zoom-in overflow-hidden rounded-lg border border-line bg-slate-50"
              title={p.fileName}
              aria-label={`Open photo ${p.fileName}`}
            >
              <img src={mediaUrl(projectId, p.id, "thumb")} alt={p.fileName} className="size-full object-cover transition-transform group-hover:scale-105" loading="lazy" />
              {p.lat !== null && <MapPin className="absolute bottom-1 right-1 size-3.5 text-white drop-shadow" />}
            </button>
          ))}
        </div>
      )}
      {viewing !== null && <PhotoViewer projectId={projectId} photos={e.photos.map((p) => ({ ...p, caption: `${e.itemCode} ${e.itemName}, ${e.locationName}` }))} index={viewing} onClose={() => setViewing(null)} />}
    </li>
  );
}
