import type { DailyReport } from "@pmis/shared";
import { useQuery } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { ChevronLeft, ChevronRight, Download, NotebookPen } from "lucide-react";
import { useState } from "react";
import { PhotoViewer } from "@/components/media/PhotoViewer";
import { Page } from "@/components/Page";
import { Badge, Button, Card, CardBody, CardHeader, EmptyState, ErrorNote, Input, PageLoading, StatTile } from "@/components/ui";
import { useAccess } from "@/features/auth/session";
import { useProjectId } from "@/features/project/useProject";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { formatDate, formatPercent, formatQty } from "@/lib/format";
import { inSentence, useLabels } from "@/lib/labels";
import { mediaUrl } from "@/lib/uploads";
import { DailyNoteModal } from "./DailyNoteModal";

export interface DailyReportSearch {
  date?: string;
}
export const validateDailyReportSearch = (s: Record<string, unknown>): DailyReportSearch => ({ date: typeof s.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s.date) ? s.date : undefined });

const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const points = (v: number | null) => (v === null ? "-" : `${v > 0 ? "+" : ""}${v.toFixed(1)} pts`);

/**
 * The daily report (domain model 12.5, ADR 0041): one day's work from the progress entries, how the activities moved,
 * and the optional notes and photos of the site team. Derived on every read; a PDF of it is one click away.
 */
export function DailyReportPage() {
  const projectId = useProjectId();
  const L = useLabels();
  const { can } = useAccess();
  const search = useSearch({ strict: false }) as DailyReportSearch;
  const navigate = useNavigate();
  const [writing, setWriting] = useState(false);
  const [viewing, setViewing] = useState<number | null>(null);
  const report = useQuery({ queryKey: ["daily-report", projectId, search.date ?? "today"], queryFn: () => api.get<DailyReport>(`/projects/${projectId}/daily-report${search.date ? `?date=${search.date}` : ""}`) });
  const go = (date: string | undefined) => void navigate({ to: "/projects/$projectId/daily-report", params: { projectId }, search: { date }, replace: true });

  if (report.isLoading) return <PageLoading />;
  if (report.error) return <ErrorNote error={report.error} />;
  const r = report.data!;
  const pdf = (version: "internal" | "customer") => `/api/v1/projects/${projectId}/daily-report/pdf?date=${r.date}&version=${version}`;
  const gallery = [
    ...r.notes.flatMap((n) => n.photos.map((p) => ({ id: p.id, caption: n.author?.name ?? "Site team", fileName: p.fileName }))),
    ...r.photos.map((p) => ({ id: p.id, caption: p.caption, fileName: p.caption ?? "photo" })),
  ].map((p) => ({ id: p.id, fileName: p.fileName, mimeType: "image/jpeg", sizeBytes: 0, width: null, height: null, takenAt: null, lat: null, lon: null, createdAt: "", author: null, caption: p.caption }));
  const withText = r.notes.filter((n) => n.todayWork || n.blockers || n.tomorrowPlan);
  const noteSection = (title: string, pick: (n: (typeof r.notes)[number]) => string | null) => {
    const list = r.notes.filter((n) => pick(n));
    if (!list.length) return null;
    return (
      <Card>
        <CardHeader title={title} />
        <CardBody className="space-y-3 pt-1">
          {list.map((n) => (
            <div key={n.id}>
              <p className="whitespace-pre-line text-sm">{pick(n)}</p>
              <p className="mt-0.5 text-[0.8125rem] text-muted">{n.author?.name ?? "Site team"}</p>
            </div>
          ))}
        </CardBody>
      </Card>
    );
  };

  return (
    <Page
      title={L("daily_report")}
      subtitle="One day's work from the progress updates, with the site team's notes and photos."
      actions={
        <>
          {can("progress", "create") && (
            <Button onClick={() => setWriting(true)}>
              <NotebookPen className="size-4" /> {L("daily_note")}
            </Button>
          )}
          <a href={pdf("internal")} className="inline-flex">
            <Button variant="primary">
              <Download className="size-4" /> PDF
            </Button>
          </a>
          <a href={pdf("customer")} className="inline-flex" title={`Without blockers, ${inSentence(L("hindrance", "many"))} and ${inSentence(L("observation", "many"))}`}>
            <Button variant="ghost">{L("customer")} PDF</Button>
          </a>
        </>
      }
    >
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="ghost" aria-label="Previous day" onClick={() => go(addDays(r.date, -1))}>
          <ChevronLeft className="size-4" />
        </Button>
        <Input type="date" aria-label="Report date" className="w-44" value={r.date} max={r.isToday ? r.date : undefined} onChange={(e) => e.target.value && go(e.target.value)} />
        <Button variant="ghost" aria-label="Next day" disabled={r.isToday} onClick={() => go(addDays(r.date, 1))}>
          <ChevronRight className="size-4" />
        </Button>
        {!r.isToday && (
          <Button variant="ghost" onClick={() => go(undefined)}>
            Today
          </Button>
        )}
        <p className="ml-2 text-sm text-muted">{formatDate(r.date)}</p>
      </div>

      <div className="grid grid-cols-2 gap-5 xl:grid-cols-4">
        <StatTile tone="mint" label="Done that day" value={points(r.todayPoints)} valueTone={r.todayPoints !== null && r.todayPoints < 0 ? "bad" : undefined} sub={`${r.entryCount} ${inSentence(L("progress_entry", r.entryCount === 1 ? "one" : "many"))}`} />
        <StatTile tone="lavender" label="Achieved to date" value={formatPercent(r.achievedPercent)} sub="Weighted by value" />
        <StatTile tone="blue" label="Planned to date" value={r.hasPlan ? formatPercent(r.plannedPercent) : "-"} sub={r.hasPlan ? `From the active ${inSentence(L("baseline"))}` : "No baseline yet"} />
        <StatTile tone="peach" label="Ahead or behind" value={points(r.gapPoints)} valueTone={r.gapPoints === null ? undefined : r.gapPoints < -5 ? "bad" : r.gapPoints < 0 ? "warn" : "ok"} sub="Achieved minus planned" />
      </div>

      <Card>
        <CardHeader title="Work reported" subtitle="By location, with how far each item has come." />
        <CardBody className="pt-2">
          {r.locations.length === 0 ? (
            <EmptyState title="No progress was reported on this day" body={can("progress", "create") ? `Record a progress update, or add a ${inSentence(L("daily_note"))}.` : undefined} />
          ) : (
            <div className="overflow-x-auto rounded-xl border border-line">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-left text-[0.8125rem] text-muted">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">{L("location")}</th>
                    <th className="px-4 py-2.5 font-medium">{L("boq_item")}</th>
                    <th className="px-4 py-2.5 text-right font-medium">That day</th>
                    <th className="px-4 py-2.5 text-right font-medium">To date</th>
                    <th className="px-4 py-2.5 text-right font-medium">Done</th>
                  </tr>
                </thead>
                <tbody>
                  {r.locations.flatMap((l) =>
                    l.items.map((i, idx) => (
                      <tr key={`${l.locationId}-${i.itemCode}-${i.layer ?? ""}`} className={cn(idx === 0 && "border-t border-line")}>
                        <td className="px-4 py-2.5 font-medium">{idx === 0 ? `${l.parent ? `${l.parent} · ` : ""}${l.name}` : ""}</td>
                        <td className="px-4 py-2.5">
                          {i.itemCode} {i.itemName}
                          {i.layer ? <span className="text-muted"> · {L(i.layer)}</span> : null}
                        </td>
                        <td className={cn("tabular px-4 py-2.5 text-right font-medium", i.today < 0 && "text-bad")}>
                          {i.today > 0 ? "+" : ""}
                          {formatQty(i.today, 3)} <span className="text-xs font-normal text-muted">{i.unit}</span>
                        </td>
                        <td className="tabular px-4 py-2.5 text-right text-muted">
                          {formatQty(i.done, 3)} of {formatQty(i.allocated, 3)}
                        </td>
                        <td className="tabular px-4 py-2.5 text-right">{formatPercent(i.percent)}</td>
                      </tr>
                    )),
                  )}
                </tbody>
              </table>
            </div>
          )}
        </CardBody>
      </Card>

      {r.activities.length > 0 && (
        <Card>
          <CardHeader title={`${L("activity", "many")} worked`} subtitle={`${L("activity", "many")} whose linked work moved that day. Their progress comes from the same updates.`} />
          <CardBody className="pt-2">
            <div className="overflow-x-auto rounded-xl border border-line">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-left text-[0.8125rem] text-muted">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">WBS</th>
                    <th className="px-4 py-2.5 font-medium">{L("activity")}</th>
                    <th className="px-4 py-2.5 text-right font-medium">Moved that day</th>
                    <th className="px-4 py-2.5 text-right font-medium">Done</th>
                    <th className="px-4 py-2.5 text-right font-medium">Planned</th>
                  </tr>
                </thead>
                <tbody>
                  {r.activities.map((a) => (
                    <tr key={a.id} className="border-t border-line">
                      <td className="px-4 py-2.5 text-muted">{a.code}</td>
                      <td className="px-4 py-2.5">{a.name}</td>
                      <td className="tabular px-4 py-2.5 text-right font-medium">{points(a.todayPoints)}</td>
                      <td className="tabular px-4 py-2.5 text-right">{formatPercent(a.donePercent)}</td>
                      <td className="tabular px-4 py-2.5 text-right text-muted">{formatPercent(a.plannedPercent)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {r.unlinkedPercent !== null && r.unlinkedPercent > 0 && (
              <p className="mt-3 text-[0.8125rem] text-muted">
                {formatPercent(r.unlinkedPercent)} of the allocated work is not linked to any {inSentence(L("activity"))}, so it counts in progress but not here.
              </p>
            )}
          </CardBody>
        </Card>
      )}

      {withText.length === 0 && r.notes.length === 0 && (
        <Card>
          <CardBody className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-muted">No {inSentence(L("daily_note", "many"))} for this day. The site team can add today's work, blockers, tomorrow's plan and photos.</p>
            {can("progress", "create") && (
              <Button onClick={() => setWriting(true)}>
                <NotebookPen className="size-4" /> {L("daily_note")}
              </Button>
            )}
          </CardBody>
        </Card>
      )}
      {noteSection("Today's work", (n) => n.todayWork)}
      {noteSection("Blockers", (n) => n.blockers)}
      {r.hindrances.length > 0 && (
        <Card>
          <CardHeader title={`Open ${inSentence(L("hindrance", "many"))}`} subtitle="Recovery actions from period reviews that are still open." />
          <CardBody className="space-y-2 pt-1 text-sm">
            {r.hindrances.map((h, i) => (
              <p key={i}>
                {h.title} <span className="text-muted">({h.itemCode}, {h.locationName}{h.dueDate ? `, due ${formatDate(h.dueDate)}` : ""})</span> {h.overdue && <Badge tone="bad">Overdue</Badge>}
              </p>
            ))}
          </CardBody>
        </Card>
      )}
      {noteSection("Tomorrow's plan", (n) => n.tomorrowPlan)}

      {r.observations.length > 0 && (
        <Card>
          <CardHeader title={L("observation", "many")} subtitle="Seen by the AI that day." />
          <CardBody className="space-y-1.5 pt-1 text-sm">
            {r.observations.map((o) => (
              <p key={o.id}>
                {o.locationName}
                {o.itemCode ? ` · ${o.itemCode}` : ""}: <span className="font-medium">{formatPercent(o.estimatedPercent)}</span> <span className="text-muted">(confidence {o.confidence.toFixed(2)}, {o.status.replace("_", " ")})</span>
              </p>
            ))}
          </CardBody>
        </Card>
      )}

      {gallery.length > 0 && (
        <Card>
          <CardHeader title="Photos" subtitle="From the day's progress updates and notes." />
          <CardBody className="pt-1">
            <div className="flex flex-wrap gap-3">
              {gallery.map((p, i) => (
                <button key={`${p.id}-${i}`} type="button" onClick={() => setViewing(i)} className="group block w-40 cursor-zoom-in text-left" aria-label={`Open photo ${p.caption ?? ""}`}>
                  <img src={mediaUrl(projectId, p.id, "thumb")} alt={p.caption ?? "Site photo"} className="h-28 w-40 rounded-lg border border-line object-cover transition-transform group-hover:scale-[1.02]" loading="lazy" />
                  {p.caption && <span className="mt-1 line-clamp-2 block text-[0.75rem] text-muted">{p.caption}</span>}
                </button>
              ))}
            </div>
          </CardBody>
        </Card>
      )}

      {writing && <DailyNoteModal projectId={projectId} date={r.date} onClose={() => setWriting(false)} />}
      {viewing !== null && <PhotoViewer projectId={projectId} photos={gallery} index={viewing} onClose={() => setViewing(null)} />}
    </Page>
  );
}
