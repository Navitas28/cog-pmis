import { useQuery } from "@tanstack/react-query";
import { formatChainage } from "@pmis/shared";
import { Ruler } from "lucide-react";
import { Button, Card, CardBody, CardHeader, EmptyState, ErrorNote, PageLoading } from "@/components/ui";
import { api } from "@/lib/api";
import { formatDate, formatQty } from "@/lib/format";
import { inSentence, useLabels } from "@/lib/labels";
import type { ReadyToMeasure } from "@/lib/types";
import { placeOf } from "./billing-ui";

/**
 * Reported quantities that are not in the measurement book yet (domain model 13). Measuring one opens the form filled
 * in; the list is worked out by the API, so a saved draft takes its quantity off.
 */
export function ReadyToMeasureCard({ projectId, onMeasure }: { projectId: string; onMeasure?: (row: ReadyToMeasure) => void }) {
  const L = useLabels();
  // Under the "measurements" key, so whatever refreshes the measurement book refreshes this too.
  const ready = useQuery({
    queryKey: ["measurements", projectId, "ready"],
    queryFn: () => api.get<ReadyToMeasure[]>(`/projects/${projectId}/measurements/ready`),
  });
  const rows = ready.data ?? [];
  return (
    <Card>
      <CardHeader
        title={rows.length ? `${L("ready_to_measure")} (${rows.length})` : L("ready_to_measure")}
        subtitle={`Quantities reported by the ${inSentence(L("site_team"))} that are not in the ${inSentence(L("measurement_book"))} yet. Work reported by ${inSentence(L("stage"))} is not listed; use Record ${inSentence(L("measurement"))} for it.`}
      />
      <CardBody className="pt-2">
        {ready.isLoading ? (
          <PageLoading />
        ) : ready.error ? (
          <ErrorNote error={ready.error} />
        ) : rows.length === 0 ? (
          <EmptyState icon={Ruler} title="Nothing waiting to be measured" body={`Quantities reported on the ${L("progress")} screen show here until they are measured.`} />
        ) : (
          <div className="max-h-96 overflow-auto rounded-xl border border-line">
            <table aria-label={L("ready_to_measure")} className="w-full text-sm">
              <thead className="sticky top-0 z-10 bg-slate-50 text-left text-[0.8125rem] text-muted">
                <tr>
                  <th className="px-4 py-2.5 font-medium">{L("boq_item")}</th>
                  <th className="px-4 py-2.5 font-medium">{L("location")}</th>
                  <th className="px-4 py-2.5 text-right font-medium">Reported</th>
                  <th className="px-4 py-2.5 text-right font-medium">Already measured</th>
                  <th className="px-4 py-2.5 text-right font-medium">To measure</th>
                  <th className="px-4 py-2.5 font-medium">Last reported</th>
                  {onMeasure && <th className="w-0 px-4 py-2.5" />}
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.allocationId} className="border-t border-line hover:bg-slate-50/60">
                    <td className="px-4 py-3">
                      <span className="font-medium">{r.itemCode}</span> {r.itemName}
                    </td>
                    <td className="px-4 py-3 text-muted">
                      {placeOf(r)}
                      {r.layer ? ` · ${L(r.layer)}` : ""}
                      {r.fromChainage !== null && r.toChainage !== null && Number(r.toChainage) > Number(r.fromChainage) && (
                        <span className="block text-xs">
                          {formatChainage(Number(r.fromChainage))} to {formatChainage(Number(r.toChainage))}
                        </span>
                      )}
                    </td>
                    <td className="tabular whitespace-nowrap px-4 py-3 text-right">{formatQty(r.reportedQuantity, 3)}</td>
                    <td className="tabular whitespace-nowrap px-4 py-3 text-right">
                      {formatQty(r.measuredQuantity, 3)}
                      {Number(r.waitingQuantity) !== 0 && <span className="block text-xs text-muted">{formatQty(r.waitingQuantity, 3)} not approved yet</span>}
                    </td>
                    <td className="tabular whitespace-nowrap px-4 py-3 text-right font-semibold">
                      {formatQty(r.readyQuantity, 3)} <span className="text-xs font-normal text-muted">{r.unit}</span>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-muted">{formatDate(r.lastWorkDate)}</td>
                    {onMeasure && (
                      <td className="px-4 py-3">
                        <Button size="sm" aria-label={`Measure ${r.itemCode} at ${placeOf(r)}`} onClick={() => onMeasure(r)}>
                          Measure
                        </Button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </CardBody>
    </Card>
  );
}
