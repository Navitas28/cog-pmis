import { Link } from "@tanstack/react-router";
import { ArrowUpRight, History } from "lucide-react";
import { Badge, Card, CardBody, CardHeader } from "@/components/ui";
import { formatDate, formatMoneyShort } from "@/lib/format";
import { inSentence, useLabels } from "@/lib/labels";
import type { ApprovalRequestRow } from "@/lib/types";
import { ApprovalSteps, REQUEST_STATUS } from "./approval-ui";

/** Every submission of a record, newest first, with each step's decision and comment (ADR 0011). */
export function ApprovalHistory({ requests, canSeeAmount }: { requests: ApprovalRequestRow[]; canSeeAmount: boolean }) {
  const L = useLabels();
  return (
    <Card>
      <CardHeader title={`${L("approval")} history`} subtitle="Each submission with its decisions and comments, newest first." />
      <CardBody className="pt-1">
        {requests.length === 0 ? (
          <p className="flex items-center gap-2 py-2 text-sm text-muted">
            <History className="size-4" /> Not submitted for {inSentence(L("approval"))} yet.
          </p>
        ) : (
          <ul className="divide-y divide-line">
            {requests.map((r) => (
              <li key={r.id} className="py-5 first:pt-2 last:pb-0" aria-label={`Submission of ${formatDate(r.submittedAt)}`}>
                <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-medium">
                      Submitted by {r.submittedBy.name} on {formatDate(r.submittedAt)}
                      {canSeeAmount && r.amount !== null && <span className="text-muted"> · {formatMoneyShort(r.amount)}</span>}
                    </p>
                    {r.note && <p className="mt-0.5 text-[0.8125rem] text-muted">{r.note}</p>}
                  </div>
                  <div className="flex items-center gap-3">
                    <Badge tone={REQUEST_STATUS[r.status].tone}>{REQUEST_STATUS[r.status].label}</Badge>
                    <Link to="/projects/$projectId/approvals/$requestId" params={{ projectId: r.projectId, requestId: r.id }} className="inline-flex items-center gap-1 text-sm font-medium text-brand-600 hover:underline">
                      Open <ArrowUpRight className="size-3.5" />
                    </Link>
                  </div>
                </div>
                <ApprovalSteps steps={r.steps} />
              </li>
            ))}
          </ul>
        )}
      </CardBody>
    </Card>
  );
}
