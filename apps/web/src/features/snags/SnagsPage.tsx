import { SNAG_STATUS_NAMES, type SnagStatus } from "@pmis/shared";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { FileDown, ImageOff, Plus, Sheet, TriangleAlert } from "lucide-react";
import { useState } from "react";
import { Page } from "@/components/Page";
import { useToast } from "@/components/overlay";
import { Button, Card, CardBody, EmptyState, ErrorNote, Input, PageLoading, Select, StatTile, TreeSelect } from "@/components/ui";
import { useAccess, useMe } from "@/features/auth/session";
import { useProjectId } from "@/features/project/useProject";
import { api, downloadFile } from "@/lib/api";
import { cn } from "@/lib/cn";
import { formatDate } from "@/lib/format";
import { inSentence, useLabels } from "@/lib/labels";
import { SnagFormModal } from "./SnagFormModal";
import { snagPhotoUrl, SnagStatusBadge, useSnagOptions } from "./snag-ui";
import type { SnagList, SnagRow } from "./types";

type Show = "all" | SnagStatus | "overdue";

/** The project's snags: defects to fix before handover (domain model 15.1). */
export function SnagsPage() {
  const projectId = useProjectId();
  const L = useLabels();
  const toast = useToast();
  const navigate = useNavigate();
  const { can } = useAccess();
  const { data: me } = useMe();
  const list = useQuery({ queryKey: ["snags", projectId], queryFn: () => api.get<SnagList>(`/projects/${projectId}/snags`) });
  const options = useSnagOptions(projectId);
  const [show, setShow] = useState<Show>("all");
  const [search, setSearch] = useState("");
  const [locationId, setLocation] = useState("");
  const [partyId, setParty] = useState("");
  const [mine, setMine] = useState(false);
  const [raising, setRaising] = useState(false);

  const report = useMutation({
    mutationFn: (format: "pdf" | "xlsx") => {
      const q = new URLSearchParams({ format, ...(show !== "all" && show !== "overdue" ? { status: show } : {}), ...(partyId ? { partyId } : {}) });
      return downloadFile(`/projects/${projectId}/snags/report?${q}`, `snags.${format}`);
    },
    onError: (e) => toast("error", e.message),
  });

  if (list.isLoading) return <PageLoading />;
  if (list.error) return <ErrorNote error={list.error} />;
  const { summary, snags } = list.data!;
  const snagsWord = inSentence(L("snag", "many"));

  // A location stands for itself and everything below it: the entries after it in the tree that sit deeper.
  const locations = options.data?.locations ?? [];
  const at = locations.findIndex((l) => l.id === locationId);
  const under = new Set<string>();
  if (at >= 0) {
    under.add(locationId);
    for (const l of locations.slice(at + 1)) {
      if (l.depth <= locations[at]!.depth) break;
      under.add(l.id);
    }
  }
  const term = search.trim().toLowerCase();
  const shown = snags.filter(
    (s) =>
      (show === "all" || (show === "overdue" ? s.overdue : s.status === show)) &&
      (!under.size || under.has(s.locationNodeId)) &&
      (!partyId || s.party?.id === partyId) &&
      (!mine || s.assignee?.id === me?.identity?.id) &&
      (!term || `${s.code} ${s.title} ${s.locationName} ${s.spot ?? ""}`.toLowerCase().includes(term)),
  );

  const tile = (key: Show, label: string, value: number, tone: "lavender" | "peach" | "blue" | "mint", valueTone?: "bad") => (
    <button type="button" aria-pressed={show === key} onClick={() => setShow(show === key ? "all" : key)} className={cn("rounded-xl text-left focus-visible:outline-2 focus-visible:outline-brand-500", show === key && key !== "all" && "ring-2 ring-brand-500")}>
      <StatTile label={label} value={value} tone={tone} valueTone={valueTone} />
    </button>
  );

  return (
    <Page
      title={L("snag", "many")}
      subtitle="Defects to fix before handover"
      actions={
        <>
          {can("snags", "export") && snags.length > 0 && (
            <>
              <Button loading={report.isPending && report.variables === "pdf"} onClick={() => report.mutate("pdf")}>
                <FileDown className="size-4" /> PDF report
              </Button>
              <Button loading={report.isPending && report.variables === "xlsx"} onClick={() => report.mutate("xlsx")}>
                <Sheet className="size-4" /> Excel
              </Button>
            </>
          )}
          {can("snags", "create") && (
            <Button variant="primary" onClick={() => setRaising(true)}>
              <Plus className="size-4" /> Raise {inSentence(L("snag"))}
            </Button>
          )}
        </>
      }
    >
      <div className="grid grid-cols-2 gap-5 xl:grid-cols-5">
        {tile("all", `All ${snagsWord}`, summary.total, "lavender")}
        {tile("open", SNAG_STATUS_NAMES.open, summary.open, "peach")}
        {tile("resolved", SNAG_STATUS_NAMES.resolved, summary.resolved, "blue")}
        {tile("closed", SNAG_STATUS_NAMES.closed, summary.closed, "mint")}
        {tile("overdue", "Overdue", summary.overdue, "peach", summary.overdue ? "bad" : undefined)}
      </div>

      <Card>
        <CardBody className="space-y-4 pt-6">
          {snags.length === 0 ? (
            <EmptyState icon={TriangleAlert} title={`No ${snagsWord} yet`} body={`Raise one with a photo and a ${inSentence(L("location"))}, and give it to whoever has to fix it.`} />
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-3">
                <Input type="search" aria-label="Search" placeholder="Search" value={search} onChange={(e) => setSearch(e.target.value)} className="max-w-56" />
                <div className="w-56">
                  <TreeSelect aria-label={L("location")} value={locationId} onChange={setLocation} options={locations.map((l) => ({ value: l.id, label: l.name, depth: l.depth }))}>
                    <option value="">Every {inSentence(L("location"))}</option>
                  </TreeSelect>
                </div>
                <div className="w-56">
                  <Select aria-label={L("party")} value={partyId} onChange={(e) => setParty(e.target.value)}>
                    <option value="">Every {inSentence(L("party"))}</option>
                    {options.data?.parties.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </Select>
                </div>
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} className="size-4 accent-brand-600" />
                  Assigned to me
                </label>
                <span className="ml-auto text-[0.8125rem] text-muted">
                  {shown.length} of {snags.length}
                </span>
              </div>
              {shown.length === 0 ? (
                <p className="py-6 text-center text-sm text-muted">No {snagsWord} match these filters.</p>
              ) : (
                <div className="overflow-x-auto rounded-xl border border-line">
                  <table className="w-full text-sm">
                    <thead className="bg-slate-50 text-left text-[0.8125rem] text-muted">
                      <tr>
                        <th className="px-4 py-2.5 font-medium">Photo</th>
                        <th className="px-4 py-2.5 font-medium">{L("snag")}</th>
                        <th className="px-4 py-2.5 font-medium">{L("location")}</th>
                        <th className="px-4 py-2.5 font-medium">To be fixed by</th>
                        <th className="px-4 py-2.5 font-medium">Expected closure</th>
                        <th className="px-4 py-2.5 font-medium">Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {shown.map((s) => (
                        <Row key={s.id} projectId={projectId} snag={s} />
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </CardBody>
      </Card>

      {raising && (
        <SnagFormModal
          projectId={projectId}
          onClose={() => setRaising(false)}
          onSaved={(s) => {
            setRaising(false);
            void navigate({ to: "/projects/$projectId/snags/$snagId", params: { projectId, snagId: s.id } });
          }}
        />
      )}
    </Page>
  );
}

function Row({ projectId, snag: s }: { projectId: string; snag: SnagRow }) {
  return (
    <tr className="border-t border-line hover:bg-slate-50/60">
      <td className="px-4 py-2.5">
        {s.photoId ? (
          <img src={snagPhotoUrl(projectId, s.id, s.photoId, "thumb")} alt="" loading="lazy" className="size-12 rounded-lg object-cover" />
        ) : (
          <span className="grid size-12 place-items-center rounded-lg bg-slate-100 text-slate-400" title="No photo">
            <ImageOff className="size-4" />
          </span>
        )}
      </td>
      <td className="px-4 py-2.5">
        <Link to="/projects/$projectId/snags/$snagId" params={{ projectId, snagId: s.id }} className="font-medium text-brand-600 hover:underline">
          {s.title}
        </Link>
        <p className="text-[0.8125rem] text-muted">
          {s.code}, raised {formatDate(s.createdAt)}
          {s.createdBy ? ` by ${s.createdBy.name}` : ""}
        </p>
      </td>
      <td className="px-4 py-2.5">
        <p>{s.locationName}</p>
        {s.spot && <p className="text-[0.8125rem] text-muted">{s.spot}</p>}
      </td>
      <td className="px-4 py-2.5">
        <p>{s.party?.name ?? s.assignee?.name ?? "-"}</p>
        {s.party && s.assignee && <p className="text-[0.8125rem] text-muted">{s.assignee.name}</p>}
      </td>
      <td className="whitespace-nowrap px-4 py-2.5">{formatDate(s.dueDate)}</td>
      <td className="px-4 py-2.5">
        <SnagStatusBadge status={s.status} overdue={s.overdue} />
      </td>
    </tr>
  );
}
