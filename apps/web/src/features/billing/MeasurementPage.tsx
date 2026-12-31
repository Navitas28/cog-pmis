import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { formatChainage, measurementRowQuantity } from "@pmis/shared";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import { ArrowUpRight, Clock, Pencil, Send, Trash2 } from "lucide-react";
import { useState } from "react";
import { Page } from "@/components/Page";
import { ConfirmButton, useToast } from "@/components/overlay";
import { Badge, Button, Card, CardBody, CardHeader, ErrorNote, PageLoading, StatTile } from "@/components/ui";
import { ApprovalHistory } from "@/features/approvals/ApprovalHistory";
import { CommentsButton } from "@/features/collaboration/CommentsButton";
import { useAccess, useMe } from "@/features/auth/session";
import { api } from "@/lib/api";
import { formatDate, formatMoney, formatQty } from "@/lib/format";
import { inSentence, useLabels } from "@/lib/labels";
import type { ApprovalRequestRow, Measurement } from "@/lib/types";
import { MEASUREMENT_STATUS, MeasurementModal, placeOf } from "./billing-ui";

/** One measurement book entry: its rows, its check (maker-checker, ADR 0011) and its history. */
export function MeasurementPage() {
  const { projectId, measurementId } = useParams({ strict: false }) as {
    projectId: string;
    measurementId: string;
  };
  const L = useLabels();
  const qc = useQueryClient();
  const toast = useToast();
  const navigate = useNavigate();
  const { data: me } = useMe();
  const { can, sees } = useAccess();
  const canSeeCost = sees("contract_money");
  const m = useQuery({
    queryKey: ["measurement", measurementId],
    queryFn: () => api.get<Measurement>(`/projects/${projectId}/measurements/${measurementId}`),
  });
  const approvals = useQuery({
    queryKey: ["approvals", projectId, "measurement", measurementId],
    queryFn: () => api.get<ApprovalRequestRow[]>(`/projects/${projectId}/approvals?recordType=measurement&recordId=${measurementId}`),
  });
  const [editing, setEditing] = useState(false);
  const refresh = () => Promise.all(["measurement", "measurements", "approvals", "item-position", "tasks"].map((k) => qc.invalidateQueries({ queryKey: [k] })));
  const submit = useMutation({
    mutationFn: () => api.post(`/projects/${projectId}/measurements/${measurementId}/submit`, {}),
    onSuccess: async () => {
      toast("ok", "Submitted for checking");
      await refresh();
    },
    onError: (e) => toast("error", e.message),
  });
  const remove = useMutation({
    mutationFn: () => api.del(`/projects/${projectId}/measurements/${measurementId}`),
    onSuccess: async () => {
      toast("ok", "Draft deleted");
      await qc.invalidateQueries({ queryKey: ["measurements", projectId] });
      await navigate({
        to: "/projects/$projectId/measurements",
        params: { projectId },
      });
    },
    onError: (e) => toast("error", e.message),
  });

  if (m.isLoading) return <PageLoading />;
  if (m.error) return <ErrorNote error={m.error} />;
  const d = m.data!;
  const draft = d.status === "draft";
  // The author manages their own draft with create; edit and delete cover other people's (as the API checks).
  const own = d.createdBy?.id === me?.identity?.id;
  const mayChange = draft && can("measurements", "create");
  const canEdit = mayChange && (own || can("measurements", "edit"));
  const canDelete = mayChange && (own || can("measurements", "delete"));
  const history = approvals.data ?? [];
  const pending = history.find((a) => a.status === "pending") ?? null;
  const correction = Number(d.quantity) < 0;
  const status = MEASUREMENT_STATUS[d.status];

  return (
    <Page
      title={`${L("measurement")} ${d.code}`}
      subtitle={`${d.itemCode} ${d.itemName} at ${placeOf(d)}`}
      actions={
        <>
          <CommentsButton projectId={projectId} entityType="measurement" entityId={d.id} />
          {canDelete && (
            <ConfirmButton loading={remove.isPending} confirmLabel="Yes, delete it" onConfirm={() => remove.mutate()}>
              <Trash2 className="size-4" /> Delete draft
            </ConfirmButton>
          )}
          {canEdit && (
            <>
              <Button onClick={() => setEditing(true)}>
                <Pencil className="size-4" /> Edit
              </Button>
              <Button variant="primary" loading={submit.isPending} onClick={() => submit.mutate()}>
                <Send className="size-4" /> Submit for checking
              </Button>
            </>
          )}
        </>
      }
    >
      {pending && (
        <div role="status" className="flex items-center gap-4 rounded-xl border border-brand-200 bg-brand-50 px-6 py-4">
          <Clock className="size-5 shrink-0 text-brand-600" />
          <div className="min-w-0 flex-1 space-y-0.5">
            <p className="font-medium">Waiting for a check</p>
            <p className="text-[0.8125rem] text-muted">Submitted by {pending.submittedBy.name}. It counts as measured once approved, and the person who measured cannot approve it.</p>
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
        <StatTile
          tone="lavender"
          label="Status"
          value={status.label}
          valueTone={d.status === "approved" ? "ok" : d.status === "rejected" ? "bad" : undefined}
          sub={d.decidedAt ? `Decided ${formatDate(d.decidedAt)}` : d.submittedAt ? `Submitted ${formatDate(d.submittedAt)}` : `Recorded ${formatDate(d.createdAt)}`}
        />
        <StatTile
          tone="blue"
          label="Quantity"
          value={`${formatQty(d.quantity, 4)} ${d.unit ?? ""}`}
          valueTone={correction ? "bad" : undefined}
          sub={correction ? "A correction: takes measured work off" : `${d.rows.length} ${d.rows.length === 1 ? "row" : "rows"}`}
        />
        <StatTile tone="mint" label="Measured on" value={formatDate(d.measuredOn)} sub={d.createdBy ? `By ${d.createdBy.name}` : undefined} />
        {canSeeCost && (
          <StatTile
            tone="peach"
            label="Value at current rate"
            value={d.rate === null ? "-" : formatMoney(Number(d.quantity) * Number(d.rate))}
            sub={d.rate === null ? undefined : `At ${formatMoney(d.rate)} per ${d.unit ?? "unit"}`}
          />
        )}
      </div>

      <Card>
        <CardHeader
          title="Rows"
          subtitle={d.note ?? (d.fromChainage !== null && d.toChainage !== null ? `Measured from ${formatChainage(Number(d.fromChainage))} to ${formatChainage(Number(d.toChainage))}` : undefined)}
        />
        <CardBody className="pt-2">
          <div className="overflow-x-auto rounded-xl border border-line">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-left text-[0.8125rem] text-muted">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Description</th>
                  <th className="px-4 py-2.5 text-right font-medium">Nos</th>
                  <th className="px-4 py-2.5 text-right font-medium">Length</th>
                  <th className="px-4 py-2.5 text-right font-medium">Breadth</th>
                  <th className="px-4 py-2.5 text-right font-medium">Height</th>
                  <th className="px-4 py-2.5 text-right font-medium">Quantity</th>
                </tr>
              </thead>
              <tbody>
                {d.rows.map((r, i) => {
                  const q = measurementRowQuantity(r);
                  return (
                    <tr key={i} className="border-t border-line">
                      <td className="px-4 py-2.5">{r.description || <span className="text-muted">-</span>}</td>
                      {(["nos", "length", "breadth", "height"] as const).map((k) => (
                        <td key={k} className="tabular px-4 py-2.5 text-right">
                          {r[k] ?? <span className="text-muted">-</span>}
                        </td>
                      ))}
                      <td className={`tabular px-4 py-2.5 text-right ${Number(q) < 0 ? "text-bad" : ""}`}>{formatQty(q, 4)}</td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="border-t border-line bg-slate-50/60 font-semibold">
                  <td colSpan={5} className="px-4 py-2.5">
                    Total
                  </td>
                  <td className="tabular px-4 py-2.5 text-right">
                    {formatQty(d.quantity, 4)} <span className="text-xs font-normal text-muted">{d.unit}</span>
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
          {d.status === "rejected" && (
            <p className="mt-3 flex items-center gap-2 text-sm text-muted">
              <Badge tone="bad">Rejected</Badge> Kept as a record; it never counts as measured.
            </p>
          )}
        </CardBody>
      </Card>

      <ApprovalHistory requests={history} canSeeAmount={canSeeCost} />

      {editing && <MeasurementModal projectId={projectId} existing={d} onClose={() => setEditing(false)} />}
    </Page>
  );
}
