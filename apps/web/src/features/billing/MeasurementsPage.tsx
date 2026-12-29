import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { Plus, Ruler } from "lucide-react";
import { useState } from "react";
import { Page } from "@/components/Page";
import { Badge, Button, Card, CardBody, CardHeader, EmptyState, ErrorNote, PageLoading, Segmented, StatTile } from "@/components/ui";
import { useAccess } from "@/features/auth/session";
import { useProjectId } from "@/features/project/useProject";
import { api } from "@/lib/api";
import { formatDate, formatQty } from "@/lib/format";
import { inSentence, useLabels } from "@/lib/labels";
import type { Measurement, ReadyToMeasure } from "@/lib/types";
import { MEASUREMENT_STATUS, MeasurementModal, placeOf } from "./billing-ui";
import { ReadyToMeasureCard } from "./ReadyToMeasureCard";

type Filter = "all" | Measurement["status"];

/** The measurement book (domain model 13): verified quantities per allocation, checked before they count. */
export function MeasurementsPage() {
  const projectId = useProjectId();
  const L = useLabels();
  const list = useQuery({
    queryKey: ["measurements", projectId],
    queryFn: () => api.get<Measurement[]>(`/projects/${projectId}/measurements`),
  });
  const navigate = useNavigate();
  const canRecord = useAccess().can("measurements", "create");
  /** The open form: a blank one, or one started from reported work. */
  const [recording, setRecording] = useState<{ from?: ReadyToMeasure } | null>(null);
  const [filter, setFilter] = useState<Filter>("all");

  if (list.isLoading) return <PageLoading />;
  if (list.error) return <ErrorNote error={list.error} />;
  const all = list.data!;
  const count = (s: Measurement["status"]) => all.filter((m) => m.status === s).length;
  const shown = filter === "all" ? all : all.filter((m) => m.status === filter);

  return (
    <Page
      title={L("measurement_book")}
      subtitle={`Verified quantities, up to what is reported. Each ${inSentence(L("measurement"))} counts once someone other than the person who measured approves it.`}
      actions={
        canRecord && (
          <Button variant="primary" onClick={() => setRecording({})}>
            <Plus className="size-4" /> Record {inSentence(L("measurement"))}
          </Button>
        )
      }
    >
      <div className="grid grid-cols-2 gap-5 xl:grid-cols-4">
        <StatTile tone="lavender" label="Entries" value={all.length} sub={`In the ${inSentence(L("measurement_book"))}`} />
        <StatTile tone="mint" label="Approved" value={count("approved")} sub="Count as measured" />
        <StatTile tone="blue" label="Waiting for check" value={count("submitted")} valueTone={count("submitted") ? "warn" : undefined} sub={`In the checker's tasks`} />
        <StatTile tone="peach" label="Drafts" value={count("draft")} sub="Not submitted yet" />
      </div>

      <ReadyToMeasureCard projectId={projectId} onMeasure={canRecord ? (from) => setRecording({ from }) : undefined} />

      <Card>
        <CardHeader
          title={L("measurement", "many")}
          subtitle="Newest first."
          actions={
            <Segmented
              value={filter}
              onChange={setFilter}
              options={[
                { value: "all", label: "All" },
                { value: "submitted", label: "Waiting" },
                { value: "draft", label: "Drafts" },
                { value: "approved", label: "Approved" },
                { value: "rejected", label: "Rejected" },
              ]}
            />
          }
        />
        <CardBody className="pt-2">
          {shown.length === 0 ? (
            <EmptyState
              icon={Ruler}
              title={`No ${inSentence(L("measurement", "many"))} here`}
              body={canRecord ? `Record what was measured at a ${inSentence(L("location"))}, with dimensions, and submit it for checking.` : `${L("measurement", "many")} recorded by your team show here.`}
            />
          ) : (
            <div className="overflow-x-auto rounded-xl border border-line">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-left text-[0.8125rem] text-muted">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">No.</th>
                    <th className="px-4 py-2.5 font-medium">{L("boq_item")}</th>
                    <th className="px-4 py-2.5 font-medium">{L("location")}</th>
                    <th className="px-4 py-2.5 text-right font-medium">Quantity</th>
                    <th className="px-4 py-2.5 font-medium">Measured</th>
                    <th className="px-4 py-2.5 font-medium">By</th>
                    <th className="px-4 py-2.5 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((m) => (
                    <tr key={m.id} className="border-t border-line hover:bg-slate-50/60">
                      <td className="whitespace-nowrap px-4 py-3 font-medium">
                        <Link to="/projects/$projectId/measurements/$measurementId" params={{ projectId, measurementId: m.id }} className="text-brand-600 hover:underline">
                          {m.code}
                        </Link>
                      </td>
                      <td className="px-4 py-3">
                        <span className="font-medium">{m.itemCode}</span> {m.itemName}
                      </td>
                      <td className="px-4 py-3 text-muted">
                        {placeOf(m)}
                        {m.layer ? ` · ${L(m.layer)}` : ""}
                      </td>
                      <td className={`tabular whitespace-nowrap px-4 py-3 text-right ${Number(m.quantity) < 0 ? "text-bad" : ""}`}>
                        {formatQty(m.quantity, 3)} <span className="text-xs text-muted">{m.unit}</span>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-muted">{formatDate(m.measuredOn)}</td>
                      <td className="whitespace-nowrap px-4 py-3 text-muted">{m.createdBy?.name ?? "-"}</td>
                      <td className="px-4 py-3">
                        <Badge tone={MEASUREMENT_STATUS[m.status].tone}>
                          {Number(m.quantity) < 0 && m.status !== "rejected" ? `Correction, ${MEASUREMENT_STATUS[m.status].label.toLowerCase()}` : MEASUREMENT_STATUS[m.status].label}
                        </Badge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardBody>
      </Card>

      {recording && (
        <MeasurementModal
          projectId={projectId}
          from={recording.from}
          onClose={() => setRecording(null)}
          onSaved={(m) =>
            navigate({
              to: "/projects/$projectId/measurements/$measurementId",
              params: { projectId, measurementId: m.id },
            })
          }
        />
      )}
    </Page>
  );
}
