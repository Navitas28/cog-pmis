import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { FilePen, Plus } from "lucide-react";
import { useState } from "react";
import { Page } from "@/components/Page";
import { Badge, Button, Card, CardBody, CardHeader, EmptyState, ErrorNote, PageLoading, StatTile } from "@/components/ui";
import { useAccess } from "@/features/auth/session";
import { useProjectId } from "@/features/project/useProject";
import { api } from "@/lib/api";
import { formatDate, formatMoneyShort } from "@/lib/format";
import { inSentence, useLabels } from "@/lib/labels";
import type { BoqRow, ContractValues, VariationSummaryRow } from "@/lib/types";
import { emptyLine, RaiseVariationModal, reasonLabel, signedMoney, signedMoneyShort, VARIATION_STATUS } from "./variation-ui";

/** Variations of the customer contract and the contract value report (domain model 10.7). */
export function VariationsPage() {
  const projectId = useProjectId();
  const L = useLabels();
  const { can, sees } = useAccess();
  const canSeeCost = sees("contract_money");
  const canEdit = can("variations", "create");
  const list = useQuery({ queryKey: ["variations", projectId], queryFn: () => api.get<{ summary: ContractValues; variations: VariationSummaryRow[] }>(`/projects/${projectId}/variations`) });
  const boq = useQuery({ queryKey: ["boq", projectId], queryFn: () => api.get<BoqRow[]>(`/projects/${projectId}/boq`) });
  const [raising, setRaising] = useState(false);

  if (list.isLoading) return <PageLoading />;
  if (list.error) return <ErrorNote error={list.error} />;
  const { summary, variations } = list.data!;
  const confirmed = (boq.data ?? []).some((i) => i.status === "confirmed");
  const count = (s: VariationSummaryRow["status"][]) => variations.filter((v) => s.includes(v.status)).length;

  return (
    <Page
      title={L("variation", "many")}
      subtitle={`Changes to the confirmed ${L("boq")}: quantity and rate changes, new items and cancellations, each approved before it counts.`}
      actions={
        canEdit &&
        confirmed && (
          <Button variant="primary" onClick={() => setRaising(true)}>
            <Plus className="size-4" /> Raise {inSentence(L("variation"))}
          </Button>
        )
      }
    >
      {canSeeCost && (
        <div className="grid grid-cols-2 gap-5 xl:grid-cols-5">
          <StatTile tone="lavender" label="Original contract value" value={formatMoneyShort(summary.original)} sub="As confirmed" />
          <StatTile tone="mint" label={`Approved ${inSentence(L("variation", "many"))}`} value={signedMoneyShort(summary.approved)} sub={`${count(["approved", "partly_approved"])} approved`} />
          <StatTile tone="blue" label="Pending" value={signedMoneyShort(summary.pending)} sub={`${count(["submitted"])} waiting for ${inSentence(L("approval"))}`} valueTone={Number(summary.pending) !== 0 ? "warn" : undefined} />
          <StatTile tone="peach" label="Rejected" value={signedMoneyShort(summary.rejected)} sub="Not on the contract" />
          <StatTile tone="lavender" label="Revised contract value" value={formatMoneyShort(summary.revised)} sub="Original plus approved" />
        </div>
      )}

      <Card>
        <CardHeader title={L("variation", "many")} subtitle="Newest first. Drafts are not counted until submitted." />
        <CardBody className="pt-2">
          {variations.length === 0 ? (
            <EmptyState
              icon={FilePen}
              title={`No ${inSentence(L("variation", "many"))} yet`}
              body={
                confirmed
                  ? `Raise one here, or edit a confirmed item in the ${L("boq")}: the screen offers a ${inSentence(L("variation"))} instead of saving.`
                  : `${L("variation", "many")} change a confirmed ${L("boq")}. Submit the ${L("boq")} for ${inSentence(L("approval"))} first.`
              }
            />
          ) : (
            <div className="overflow-x-auto rounded-xl border border-line">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-left text-[0.8125rem] text-muted">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">No.</th>
                    <th className="px-4 py-2.5 font-medium">Title</th>
                    <th className="px-4 py-2.5 font-medium">Reason</th>
                    <th className="px-4 py-2.5 text-right font-medium">Lines</th>
                    {canSeeCost && <th className="px-4 py-2.5 text-right font-medium">Proposed</th>}
                    {canSeeCost && <th className="px-4 py-2.5 text-right font-medium">Approved</th>}
                    <th className="px-4 py-2.5 font-medium">Status</th>
                    <th className="px-4 py-2.5 font-medium">Raised</th>
                  </tr>
                </thead>
                <tbody>
                  {variations.map((v) => (
                    <tr key={v.id} className="border-t border-line hover:bg-slate-50/60">
                      <td className="whitespace-nowrap px-4 py-3 font-medium">
                        <Link to="/projects/$projectId/variations/$variationId" params={{ projectId, variationId: v.id }} className="text-brand-600 hover:underline">
                          {v.code}
                        </Link>
                      </td>
                      <td className="px-4 py-3">
                        <p>{v.title}</p>
                        {v.customerReference && <p className="text-[0.8125rem] text-muted">{v.customerReference}</p>}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-muted">{reasonLabel(v.reason)}</td>
                      <td className="tabular px-4 py-3 text-right">{v.lineCount}</td>
                      {canSeeCost && <td className="tabular whitespace-nowrap px-4 py-3 text-right">{signedMoney(v.value)}</td>}
                      {canSeeCost && <td className="tabular whitespace-nowrap px-4 py-3 text-right">{v.approvedValue === null ? "-" : signedMoney(v.approvedValue)}</td>}
                      <td className="px-4 py-3">
                        <Badge tone={VARIATION_STATUS[v.status].tone}>{VARIATION_STATUS[v.status].label}</Badge>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-muted">
                        {formatDate(v.createdAt)}
                        {v.createdBy ? `, ${v.createdBy.name}` : ""}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardBody>
      </Card>

      {raising && boq.data && <RaiseVariationModal projectId={projectId} items={boq.data} initial={emptyLine("quantity")} onClose={() => setRaising(false)} />}
    </Page>
  );
}
