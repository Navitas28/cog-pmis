import { stepsForAmount } from "@pmis/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { ArrowUpRight, Clock, MessageSquareWarning, Send } from "lucide-react";
import { type ReactNode, useState } from "react";
import { Modal, useToast } from "@/components/overlay";
import { Button, Field } from "@/components/ui";
import { textareaClass, useApproverText } from "@/features/approvals/approval-ui";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { formatMoneyShort } from "@/lib/format";
import { inSentence, useLabels } from "@/lib/labels";
import type { ApprovalRequestRow, ApprovalWorkflowRow, BoqRow } from "@/lib/types";

/**
 * State of the BOQ's latest submission: waiting, or sent back with the approver's comment while items are in draft.
 * Nothing is shown once it is approved; the history card keeps every decision.
 */
export function BoqApprovalBanner({ latest, draftCount }: { latest: ApprovalRequestRow | null; draftCount: number }) {
  const L = useLabels();
  if (!latest) return null;
  if (latest.status === "pending") {
    const step = latest.steps.find((s) => s.status === "pending");
    return (
      <Banner tone="brand" icon={<Clock className="size-5" />} request={latest}>
        <p className="font-medium">
          Waiting for {inSentence(L("approval"))}
          {step && latest.steps.length > 1 ? `: step ${step.position} of ${latest.steps.length}, ${step.name}` : step ? `: ${step.name}` : ""}
        </p>
        <p className="text-[0.8125rem] text-muted">
          Submitted by {latest.submittedBy.name}. Submitted items are locked until the decision.
        </p>
      </Banner>
    );
  }
  if ((latest.status === "rejected" || latest.status === "changes_requested") && draftCount > 0) {
    const step = latest.steps.find((s) => s.status === latest.status);
    return (
      <Banner tone="warn" icon={<MessageSquareWarning className="size-5" />} request={latest}>
        <p className="font-medium">
          {latest.status === "rejected" ? "Rejected" : "Changes requested"}
          {step?.decidedBy ? ` by ${step.decidedBy.name}` : ""}: back in draft
        </p>
        {step?.comment && <p className="text-[0.8125rem] text-ink">&ldquo;{step.comment}&rdquo;</p>}
      </Banner>
    );
  }
  return null;
}

function Banner({ tone, icon, request, children }: { tone: "brand" | "warn"; icon: ReactNode; request: ApprovalRequestRow; children: ReactNode }) {
  const L = useLabels();
  return (
    <div role="status" className={cn("flex items-center gap-4 rounded-xl border px-6 py-4", tone === "brand" ? "border-brand-200 bg-brand-50" : "border-amber-200 bg-amber-50")}>
      <span className={cn("shrink-0", tone === "brand" ? "text-brand-600" : "text-warn")}>{icon}</span>
      <div className="min-w-0 flex-1 space-y-0.5">{children}</div>
      <Link
        to="/projects/$projectId/approvals/$requestId"
        params={{ projectId: request.projectId, requestId: request.id }}
        className="inline-flex shrink-0 items-center gap-1 rounded-full border border-line bg-white px-4 py-1.5 text-sm font-medium text-brand-600 hover:border-brand-200"
      >
        Open {inSentence(L("approval"))} <ArrowUpRight className="size-4" />
      </Link>
    </div>
  );
}

/** Submits every draft item for confirmation. Shows who will decide, from the company's workflow and the amount. */
export function SubmitBoqModal({ projectId, drafts, canSeeAmount, onClose }: { projectId: string; drafts: BoqRow[]; canSeeAmount: boolean; onClose: () => void }) {
  const L = useLabels();
  const qc = useQueryClient();
  const toast = useToast();
  const navigate = useNavigate();
  const approverText = useApproverText();
  const [note, setNote] = useState("");
  const workflows = useQuery({ queryKey: ["approval-workflows"], queryFn: () => api.get<ApprovalWorkflowRow[]>("/approval-workflows") });
  const amount = drafts.reduce((a, r) => a + Number(r.amount), 0);
  // A preview with the API's rule; the API picks the steps again from the exact amount.
  const steps = stepsForAmount(workflows.data?.find((w) => w.recordType === "boq")?.steps ?? [], amount.toFixed(2));
  const submit = useMutation({
    mutationFn: () => api.post<ApprovalRequestRow>(`/projects/${projectId}/boq/submit`, { note: note.trim() || undefined }),
    onSuccess: async (r) => {
      toast("ok", `Submitted for ${inSentence(L("approval"))}`);
      await Promise.all(["boq", "approvals", "tasks"].map((k) => qc.invalidateQueries({ queryKey: [k] })));
      onClose();
      if (r.status === "approved") await navigate({ to: "/projects/$projectId/approvals/$requestId", params: { projectId, requestId: r.id } });
    },
    onError: (e) => toast("error", e.message),
  });

  return (
    <Modal
      open
      onClose={onClose}
      title={`Submit ${L("boq")} for ${inSentence(L("approval"))}`}
      subtitle={`${drafts.length} draft ${inSentence(L("boq_item", drafts.length === 1 ? "one" : "many"))}${canSeeAmount ? ` worth ${formatMoneyShort(amount)}` : ""} will wait for a decision, and cannot change until then.`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={submit.isPending} onClick={() => submit.mutate()}>
            <Send className="size-4" /> Submit
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        {steps.length > 0 && (
          <div>
            <p className="mb-2 text-sm font-medium">Who decides</p>
            <ol className="space-y-2">
              {steps.map((s, i) => (
                <li key={i} className="flex items-center gap-3 text-sm">
                  <span className="grid size-6 shrink-0 place-items-center rounded-full bg-brand-50 text-[0.75rem] font-semibold text-brand-700">{i + 1}</span>
                  <span>
                    <span className="font-medium">{s.name}</span> <span className="text-muted">· {approverText(s.approver)}</span>
                  </span>
                </li>
              ))}
            </ol>
          </div>
        )}
        <Field label="Note for the approver" hint="Optional.">
          <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3} maxLength={2000} className={textareaClass} />
        </Field>
      </div>
    </Modal>
  );
}
