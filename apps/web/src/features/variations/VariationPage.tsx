import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import { ArrowUpRight, Clock, Pencil, Plus, Send, Trash2 } from "lucide-react";
import { useState } from "react";
import { Page } from "@/components/Page";
import { ConfirmButton, useToast } from "@/components/overlay";
import { Badge, Button, Card, CardBody, CardHeader, ErrorNote, PageLoading, StatTile } from "@/components/ui";
import { ApprovalHistory } from "@/features/approvals/ApprovalHistory";
import { CommentsPanel } from "@/features/collaboration/CommentsPanel";
import { useAccess } from "@/features/auth/session";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { formatDate, formatMoney, formatQty } from "@/lib/format";
import { inSentence, useLabels } from "@/lib/labels";
import type { ApprovalRequestRow, BoqRow, VariationDetail, VariationLine } from "@/lib/types";
import { AddLineModal, ApprovedValuesModal, LINE_KIND, lineChangeText, reasonLabel, signedMoney, SubmitVariationModal, VARIATION_STATUS } from "./variation-ui";

/** How the variation came about. */
const SOURCE: Record<VariationDetail["source"], (L: (key: string, form?: "one" | "many") => string) => string> = {
  manual: () => "Raised by hand",
  import: (L) => `From a ${L("boq")} import`,
  migration: (L) => `Edits made before ${inSentence(L("variation", "many"))}`,
};

const STATUS_TONE: Record<VariationDetail["status"], "ok" | "warn" | "bad" | undefined> = { draft: undefined, submitted: undefined, approved: "ok", partly_approved: "warn", rejected: "bad" };

/** One variation: its lines with before, proposed and approved values, and its approval (ADR 0011, ADR 0012). */
export function VariationPage() {
  const { projectId, variationId } = useParams({ strict: false }) as { projectId: string; variationId: string };
  const L = useLabels();
  const qc = useQueryClient();
  const toast = useToast();
  const navigate = useNavigate();
  const { can, sees } = useAccess();
  const canSeeCost = sees("contract_money");
  const canEdit = can("variations", "edit");
  const canDelete = can("variations", "delete");
  const v = useQuery({ queryKey: ["variation", variationId], queryFn: () => api.get<VariationDetail>(`/projects/${projectId}/variations/${variationId}`) });
  const boq = useQuery({ queryKey: ["boq", projectId], queryFn: () => api.get<BoqRow[]>(`/projects/${projectId}/boq`) });
  const approvals = useQuery({
    queryKey: ["approvals", projectId, "variation", variationId],
    queryFn: () => api.get<ApprovalRequestRow[]>(`/projects/${projectId}/approvals?recordType=variation&recordId=${variationId}`),
  });
  const [adding, setAdding] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [deciding, setDeciding] = useState<VariationLine | null>(null);

  const refresh = () => Promise.all(["variation", "variations", "boq", "item-position"].map((k) => qc.invalidateQueries({ queryKey: [k] })));
  const removeLine = useMutation({
    mutationFn: (lineId: string) => api.del(`/projects/${projectId}/variations/${variationId}/lines/${lineId}`),
    onSuccess: refresh,
    onError: (e) => toast("error", e.message),
  });
  const remove = useMutation({
    mutationFn: () => api.del(`/projects/${projectId}/variations/${variationId}`),
    onSuccess: async () => {
      toast("ok", `Draft ${inSentence(L("variation"))} deleted`);
      await qc.invalidateQueries({ queryKey: ["variations", projectId] });
      await navigate({ to: "/projects/$projectId/variations", params: { projectId } });
    },
    onError: (e) => toast("error", e.message),
  });

  if (v.isLoading) return <PageLoading />;
  if (v.error) return <ErrorNote error={v.error} />;
  const d = v.data!;
  const draft = d.status === "draft";
  const history = approvals.data ?? [];
  const pending = history.find((a) => a.status === "pending") ?? null;
  const canDecide = d.status === "submitted" && !!pending?.canDecide;
  const showApproved = d.lines.some((l) => l.approvedQuantity !== null || l.approvedRate !== null || l.status !== "proposed");

  return (
    <Page
      title={`${L("variation")} ${d.code}`}
      subtitle={d.title}
      actions={
        draft && (
          <>
            {canDelete && (
              <ConfirmButton loading={remove.isPending} confirmLabel="Yes, delete it" onConfirm={() => remove.mutate()}>
                <Trash2 className="size-4" /> Delete draft
              </ConfirmButton>
            )}
            {canEdit && (
              <>
                <Button onClick={() => setAdding(true)}>
                  <Plus className="size-4" /> Add line
                </Button>
                <Button variant="primary" disabled={d.lines.length === 0} onClick={() => setSubmitting(true)}>
                  <Send className="size-4" /> Submit for {inSentence(L("approval"))}
                </Button>
              </>
            )}
          </>
        )
      }
    >
      {pending && (
        <div role="status" className="flex items-center gap-4 rounded-xl border border-brand-200 bg-brand-50 px-6 py-4">
          <Clock className="size-5 shrink-0 text-brand-600" />
          <div className="min-w-0 flex-1 space-y-0.5">
            <p className="font-medium">Waiting for {inSentence(L("approval"))}</p>
            <p className="text-[0.8125rem] text-muted">
              Submitted by {pending.submittedBy.name}. Nothing changes on the contract until it is approved.
              {canDecide && ` As an approver you can record what the ${inSentence(L("customer"))} agreed per line before approving.`}
            </p>
          </div>
          <Link
            to="/projects/$projectId/approvals/$requestId"
            params={{ projectId, requestId: pending.id }}
            className="inline-flex shrink-0 items-center gap-1 rounded-full border border-line bg-white px-4 py-1.5 text-sm font-medium text-brand-600 hover:border-brand-200"
          >
            Open {inSentence(L("approval"))} <ArrowUpRight className="size-4" />
          </Link>
        </div>
      )}

      <div className="grid grid-cols-2 gap-5 xl:grid-cols-4">
        <StatTile tone="lavender" label="Status" value={VARIATION_STATUS[d.status].label} valueTone={STATUS_TONE[d.status]} sub={d.decidedAt ? `Decided ${formatDate(d.decidedAt)}` : d.submittedAt ? `Submitted ${formatDate(d.submittedAt)}` : `Raised ${formatDate(d.createdAt)}`} />
        <StatTile tone="blue" label="Lines" value={d.lineCount} sub={SOURCE[d.source](L)} />
        {canSeeCost && <StatTile tone="mint" label="Proposed change" value={signedMoney(d.value)} sub="Contract value, as proposed" />}
        {canSeeCost && <StatTile tone="peach" label="Approved change" value={d.approvedValue === null ? "-" : signedMoney(d.approvedValue)} sub={d.approvedValue === null ? "Once approved" : "Added to the revised contract value"} />}
      </div>

      <Card>
        <CardHeader title="Details" />
        <CardBody className="grid gap-x-10 gap-y-3 pt-1 text-sm md:grid-cols-2">
          <Detail label="Reason" value={reasonLabel(d.reason)} />
          <Detail label={`${L("customer")} reference`} value={d.customerReference ?? "-"} />
          <Detail label="Raised by" value={d.createdBy?.name ?? "-"} />
          <Detail label="Raised on" value={formatDate(d.createdAt)} />
          {d.description && (
            <div className="md:col-span-2">
              <Detail label="Description" value={d.description} />
            </div>
          )}
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="Lines" subtitle={draft ? "Valued against the items as they stand now." : "Valued against the items as they stood when submitted and decided."} />
        <CardBody className="pt-2">
          {d.lines.length === 0 ? (
            <p className="py-4 text-sm text-muted">No lines yet. Add a quantity change, a rate change, a new item or a cancellation.</p>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-line">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-left text-[0.8125rem] text-muted">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">Change</th>
                    <th className="px-4 py-2.5 font-medium">{L("boq_item")}</th>
                    <th className="px-4 py-2.5 text-right font-medium">Before</th>
                    <th className="px-4 py-2.5 text-right font-medium">Proposed</th>
                    {showApproved && <th className="px-4 py-2.5 text-right font-medium">Approved</th>}
                    {canSeeCost && <th className="px-4 py-2.5 text-right font-medium">Value</th>}
                    <th className="px-4 py-2.5 font-medium">Status</th>
                    <th className="w-0 px-2 py-2.5" />
                  </tr>
                </thead>
                <tbody>
                  {d.lines.map((l) => (
                    <tr key={l.id} className={cn("border-t border-line align-top", l.problem && "bg-red-50/50")} aria-label={`${LINE_KIND[l.kind]} ${l.itemCode ?? ""}`}>
                      <td className="whitespace-nowrap px-4 py-3 font-medium">{LINE_KIND[l.kind]}</td>
                      <td className="px-4 py-3">
                        <p>
                          <span className="font-medium">{l.itemCode}</span> {l.itemName}
                        </p>
                        {l.kind === "rate" && l.effectiveDate && <p className="text-[0.8125rem] text-muted">From {formatDate(l.effectiveDate)}</p>}
                        {l.note && <p className="text-[0.8125rem] text-muted">{l.note}</p>}
                        {l.problem && <p className="text-[0.8125rem] text-bad">{l.problem}</p>}
                      </td>
                      <td className="tabular whitespace-nowrap px-4 py-3 text-right text-muted">
                        {l.kind === "new_item" ? "-" : l.beforeRate === null ? formatQty(l.beforeQuantity, 4) : `${formatQty(l.beforeQuantity, 4)} @ ${formatMoney(l.beforeRate)}`}
                      </td>
                      <td className="tabular whitespace-nowrap px-4 py-3 text-right">{lineChangeText(l)}</td>
                      {showApproved && (
                        <td className="tabular whitespace-nowrap px-4 py-3 text-right">
                          {l.status === "rejected" ? <span className="text-bad">Rejected</span> : l.approvedQuantity !== null || l.approvedRate !== null || l.status === "approved" ? lineChangeText(l, true) : "As proposed"}
                        </td>
                      )}
                      {canSeeCost && (
                        <td className="tabular whitespace-nowrap px-4 py-3 text-right">
                          {signedMoney(l.status === "approved" ? l.approvedValue : l.value)}
                          {l.status === "approved" && l.approvedValue !== l.value && <p className="text-[0.8125rem] text-muted">proposed {signedMoney(l.value)}</p>}
                        </td>
                      )}
                      <td className="px-4 py-3">
                        <Badge tone={l.status === "approved" ? "ok" : l.status === "rejected" ? "bad" : draft ? "neutral" : "brand"}>{l.status === "proposed" ? (draft ? "Draft" : "Pending") : l.status === "approved" ? "Approved" : "Rejected"}</Badge>
                      </td>
                      <td className="whitespace-nowrap px-2 py-2">
                        {draft && canEdit && (
                          <ConfirmButton
                            confirmLabel="Yes, remove it"
                            warning="The line is removed from this draft. This cannot be undone."
                            onConfirm={() => removeLine.mutate(l.id)}
                            trigger={(ask) => (
                              <Button size="sm" variant="ghost" aria-label={`Remove line ${l.itemCode ?? ""}`} onClick={ask}>
                                <Trash2 className="size-4" />
                              </Button>
                            )}
                          />
                        )}
                        {canDecide && (
                          <Button size="sm" variant="ghost" aria-label={`Approved values for ${l.itemCode ?? ""}`} onClick={() => setDeciding(l)}>
                            <Pencil className="size-4" />
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardBody>
      </Card>

      <ApprovalHistory requests={history} canSeeAmount={canSeeCost} />

      <Card>
        <CardHeader title={L("comment", "many")} subtitle={`Questions and notes on this ${inSentence(L("variation"))}. Mention people with @ to tell them.`} />
        <CardBody className="pt-2">
          <CommentsPanel projectId={projectId} entityType="variation" entityId={variationId} heading={false} className="max-w-3xl" />
        </CardBody>
      </Card>

      {adding && boq.data && <AddLineModal projectId={projectId} variationId={variationId} items={boq.data} onClose={() => setAdding(false)} />}
      {submitting && <SubmitVariationModal projectId={projectId} variation={d} canSeeAmount={canSeeCost} onClose={() => setSubmitting(false)} />}
      {deciding && <ApprovedValuesModal projectId={projectId} variationId={variationId} line={deciding} onClose={() => setDeciding(null)} />}
    </Page>
  );
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-[0.8125rem] text-muted">{label}</p>
      <p className="mt-0.5 text-ink">{value}</p>
    </div>
  );
}
