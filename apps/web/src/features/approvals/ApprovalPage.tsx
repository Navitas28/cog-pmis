import type { ApprovalAction } from "@pmis/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useParams } from "@tanstack/react-router";
import { ArrowUpRight, Check, MessageSquareWarning, X } from "lucide-react";
import { useState } from "react";
import { Page } from "@/components/Page";
import { useToast } from "@/components/overlay";
import { Badge, Button, Card, CardBody, CardHeader, ErrorNote, Field, PageLoading } from "@/components/ui";
import { useAccess } from "@/features/auth/session";
import { api } from "@/lib/api";
import { formatDateTime, formatMoney } from "@/lib/format";
import { inSentence, useLabels } from "@/lib/labels";
import type { ApprovalRequestRow } from "@/lib/types";
import { ApprovalSteps, RECORD_ROUTES, REQUEST_STATUS, textareaClass } from "./approval-ui";

/** Whom a pending step waits for; when nobody can decide it, where to add someone who can. */
function WaitingOn({ people }: { people: { id: string; name: string }[] }) {
  const L = useLabels();
  const { can } = useAccess();
  if (people.length) {
    return (
      <p className="text-ink">
        <span className="text-muted">Waiting for </span>
        {people.map((p) => p.name).join(", ")}
      </p>
    );
  }
  return (
    <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-ink">
      <p>Nobody else can decide this step now.</p>
      {can("users", "create") ? (
        <Link to="/settings/users" className="mt-1 inline-flex items-center gap-1 font-medium text-brand-700 hover:underline">
          Add a {inSentence(L("user"))} who can approve <ArrowUpRight className="size-3.5" />
        </Link>
      ) : (
        <p className="mt-1 text-muted">Ask the person who manages {inSentence(L("user", "many"))} to add an approver to this {inSentence(L("project"))}.</p>
      )}
    </div>
  );
}

const DONE: Record<ApprovalAction, string> = { approve: "Approved", reject: "Rejected", request_changes: "Changes requested" };

/** One approval request (ADR 0011): what was submitted, its steps and decisions, and the decision panel for its approvers. */
export function ApprovalPage() {
  const { projectId, requestId } = useParams({ strict: false }) as { projectId: string; requestId: string };
  const L = useLabels();
  const { sees } = useAccess();
  const qc = useQueryClient();
  const toast = useToast();
  const [comment, setComment] = useState("");
  const req = useQuery({ queryKey: ["approval", requestId], queryFn: () => api.get<ApprovalRequestRow>(`/approvals/${requestId}`) });
  const decide = useMutation({
    mutationFn: (action: ApprovalAction) => api.post<ApprovalRequestRow>(`/approvals/${requestId}/decision`, { action, comment: comment.trim() || undefined }),
    onSuccess: async (r, action) => {
      toast("ok", DONE[action]);
      setComment("");
      qc.setQueryData(["approval", requestId], r);
      await Promise.all(["tasks", "approvals", "boq", "portfolio", "projects"].map((k) => qc.invalidateQueries({ queryKey: [k] })));
    },
    onError: (e) => toast("error", e.message),
  });

  if (req.isLoading) return <PageLoading />;
  if (req.error) return <ErrorNote error={req.error} />;
  const r = req.data!;
  const status = REQUEST_STATUS[r.status];
  const route = RECORD_ROUTES[r.recordType]?.({ projectId, recordId: r.recordId });
  const needsComment = !comment.trim();

  return (
    <Page
      title={L("approval")}
      subtitle={r.title}
      actions={
        route && (
          <Link to={route.to} params={route.params} search={route.search} className="inline-flex h-10 items-center gap-2 rounded-lg border border-line bg-white px-4 text-[0.9375rem] font-medium text-ink hover:border-slate-300 hover:bg-slate-50">
            Open {inSentence(L(r.labelKey))} <ArrowUpRight className="size-4" />
          </Link>
        )
      }
    >
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_26rem]">
        <Card>
          <CardHeader title="Steps" subtitle="Each step decides in turn. Every decision keeps who, when and why." actions={<Badge tone={status.tone}>{status.label}</Badge>} />
          <CardBody>
            <ApprovalSteps steps={r.steps} />
            {r.steps.length === 0 && <p className="text-sm text-muted">No step applied to this amount, so it was approved on submission.</p>}
          </CardBody>
        </Card>

        <div className="space-y-6">
          <Card>
            <CardHeader title="Submission" />
            <CardBody className="space-y-3 pt-2 text-sm">
              <Row label={L("project")} value={r.projectName} />
              <Row label="Submitted by" value={r.submittedBy.name} />
              <Row label="Submitted" value={formatDateTime(r.submittedAt)} />
              {r.amount !== null && sees("contract_money") && <Row label="Amount" value={formatMoney(r.amount)} />}
              {r.note && <blockquote className="rounded-lg border-l-4 border-brand-200 bg-slate-50 px-3 py-2 text-ink">{r.note}</blockquote>}
            </CardBody>
          </Card>

          {r.status === "pending" && (
            <Card>
              <CardHeader title="Your decision" subtitle={r.canDecide ? "Rejecting or asking for changes returns it to the submitter, with your comment." : undefined} />
              <CardBody className="space-y-4 pt-2">
                {r.canDecide ? (
                  <>
                    <Field label="Comment" hint="Needed to reject or ask for changes.">
                      <textarea value={comment} onChange={(e) => setComment(e.target.value)} rows={3} maxLength={2000} className={textareaClass} />
                    </Field>
                    <div className="grid grid-cols-2 gap-2">
                      <Button variant="primary" className="col-span-2" loading={decide.isPending && decide.variables === "approve"} disabled={decide.isPending} onClick={() => decide.mutate("approve")}>
                        <Check className="size-4" /> Approve
                      </Button>
                      <Button className="whitespace-nowrap" loading={decide.isPending && decide.variables === "request_changes"} disabled={decide.isPending || needsComment} onClick={() => decide.mutate("request_changes")}>
                        <MessageSquareWarning className="size-4" /> Ask for changes
                      </Button>
                      <Button className="text-bad hover:bg-red-50 hover:text-bad" loading={decide.isPending && decide.variables === "reject"} disabled={decide.isPending || needsComment} onClick={() => decide.mutate("reject")}>
                        <X className="size-4" /> Reject
                      </Button>
                    </div>
                  </>
                ) : (
                  <div className="space-y-3 text-sm">
                    <p className="text-muted">{r.cannotDecideReason}</p>
                    {r.waitingOn && (
                      <WaitingOn people={r.waitingOn} />
                    )}
                  </div>
                )}
              </CardBody>
            </Card>
          )}
        </div>
      </div>
    </Page>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <span className="text-muted">{label}</span>
      <span className="text-right font-medium">{value}</span>
    </div>
  );
}
