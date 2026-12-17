import type { ApprovalRequestStatus, ApprovalStepStatus } from "@pmis/shared";
import { Check, Clock, MessageSquareWarning, X } from "lucide-react";
import { Badge } from "@/components/ui";
import { cn } from "@/lib/cn";
import { formatDateTime, formatMoneyShort } from "@/lib/format";
import { inSentence, useLabels, useRoleLabel } from "@/lib/labels";
import type { ApprovalStepRow, ApproverView } from "@/lib/types";

export const textareaClass = "w-full rounded-lg border border-line bg-white px-3 py-2 text-[0.9375rem] focus:border-brand-500 focus:outline-none focus:ring-3 focus:ring-brand-100";

/**
 * Where each approvable record type is shown, so an approval can link back to its record (ADR 0011).
 * Add an entry when a module registers a new record type.
 */
type RecordRoute = { to: string; params: Record<string, string>; search?: Record<string, string> };
const orderRoute = (r: { projectId: string; recordId: string }, tab: string): RecordRoute => ({ to: "/projects/$projectId/order", params: { projectId: r.projectId }, search: { tab, open: r.recordId } });
const clientRoute = (r: { projectId: string; recordId: string }, tab: string): RecordRoute => ({ to: "/projects/$projectId/client-billing", params: { projectId: r.projectId }, search: { tab, open: r.recordId } });
export const RECORD_ROUTES: Record<string, (r: { projectId: string; recordId: string }) => RecordRoute> = {
  boq: (r) => ({ to: "/projects/$projectId/boq", params: { projectId: r.projectId } }),
  variation: (r) => ({ to: "/projects/$projectId/variations/$variationId", params: { projectId: r.projectId, variationId: r.recordId } }),
  measurement: (r) => ({ to: "/projects/$projectId/measurements/$measurementId", params: { projectId: r.projectId, measurementId: r.recordId } }),
  running_bill: (r) => ({ to: "/projects/$projectId/bills/$billId", params: { projectId: r.projectId, billId: r.recordId } }),
  purchase_request: (r) => orderRoute(r, "requests"),
  vendor_proposal: (r) => orderRoute(r, "proposals"),
  vendor_order: (r) => orderRoute(r, "orders"),
  vendor_invoice: (r) => orderRoute(r, "invoices"),
  vendor_payment: (r) => orderRoute(r, "payments"),
  expense: (r) => orderRoute(r, "expenses"),
  client_proposal: (r) => clientRoute(r, "proposals"),
};

export const REQUEST_STATUS: Record<ApprovalRequestStatus, { label: string; tone: "brand" | "ok" | "bad" | "warn" }> = {
  pending: { label: "Waiting for approval", tone: "brand" },
  approved: { label: "Approved", tone: "ok" },
  rejected: { label: "Rejected", tone: "bad" },
  changes_requested: { label: "Changes requested", tone: "warn" },
};

const STEP_STATUS: Record<ApprovalStepStatus, { label: string; tone: "neutral" | "brand" | "ok" | "bad" | "warn" }> = {
  waiting: { label: "Not reached", tone: "neutral" },
  pending: { label: "Deciding now", tone: "brand" },
  approved: { label: "Approved", tone: "ok" },
  rejected: { label: "Rejected", tone: "bad" },
  changes_requested: { label: "Changes requested", tone: "warn" },
};

/** "Any project manager on the project", "Any admin" or the person's name. Custom roles carry their name. */
export function useApproverText() {
  const L = useLabels();
  const roleLabel = useRoleLabel();
  return (a: ApproverView) =>
    a.kind === "person" ? (a.name ?? "A named person") : a.role === "admin" ? `Any ${inSentence(L("admin"))}` : `Any ${inSentence(roleLabel(a.role, a.name))} on the ${inSentence(L("project"))}`;
}

const DOT: Record<ApprovalStepStatus, string> = {
  waiting: "border-line bg-white text-muted",
  pending: "border-brand-600 bg-brand-50 text-brand-700",
  approved: "border-green-600 bg-green-600 text-white",
  rejected: "border-red-600 bg-red-600 text-white",
  changes_requested: "border-amber-500 bg-amber-500 text-white",
};

/** The steps of a request as a vertical timeline, with each decision and its comment. */
export function ApprovalSteps({ steps }: { steps: ApprovalStepRow[] }) {
  const approverText = useApproverText();
  return (
    <ol className="space-y-0">
      {steps.map((s, i) => (
        <li key={s.position} className="relative flex gap-4 pb-5 last:pb-0" aria-label={`Step ${s.position}: ${s.name}`}>
          {i < steps.length - 1 && <span className="absolute left-[0.9375rem] top-8 h-[calc(100%-2rem)] w-px bg-line" aria-hidden />}
          <span className={cn("relative grid size-8 shrink-0 place-items-center rounded-full border-2 text-sm font-semibold", DOT[s.status])}>
            {s.status === "approved" ? <Check className="size-4" /> : s.status === "rejected" ? <X className="size-4" /> : s.status === "changes_requested" ? <MessageSquareWarning className="size-4" /> : s.status === "pending" ? <Clock className="size-4" /> : s.position}
          </span>
          <div className="min-w-0 flex-1 pt-1">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <p className="font-medium">{s.name}</p>
              <Badge tone={STEP_STATUS[s.status].tone}>{STEP_STATUS[s.status].label}</Badge>
            </div>
            <p className="mt-0.5 text-[0.8125rem] text-muted">
              {approverText(s.approver)}
              {s.minAmount !== null && ` · from ${formatMoneyShort(s.minAmount)}`}
            </p>
            {s.decidedBy && (
              <p className="mt-1 text-[0.8125rem] text-muted">
                {STEP_STATUS[s.status].label} by <span className="font-medium text-ink">{s.decidedBy.name}</span>, {formatDateTime(s.decidedAt!)}
              </p>
            )}
            {s.comment && <blockquote className="mt-2 rounded-lg border-l-4 border-brand-200 bg-slate-50 px-3 py-2 text-sm text-ink">{s.comment}</blockquote>}
          </div>
        </li>
      ))}
    </ol>
  );
}
