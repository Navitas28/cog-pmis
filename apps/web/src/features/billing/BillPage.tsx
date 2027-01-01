import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { decimal, ungroup } from "@pmis/shared";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import { ArrowUpRight, BadgeCheck, Clock, ReceiptIndianRupee, Save, Send, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { Page } from "@/components/Page";
import { ConfirmButton, useToast } from "@/components/overlay";
import { Badge, Button, Card, CardBody, CardHeader, ErrorNote, Field, HiddenForRole, Input, PageLoading, Select, StatTile } from "@/components/ui";
import { ApprovalHistory } from "@/features/approvals/ApprovalHistory";
import { CommentsButton } from "@/features/collaboration/CommentsButton";
import { useAccess } from "@/features/auth/session";
import { DataGapBanner, useGapBlocked } from "@/features/gaps";
import { useProject } from "@/features/project/useProject";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { formatDate, formatMoneyShort, formatQty, todayIso } from "@/lib/format";
import { inSentence, useLabels } from "@/lib/labels";
import type { ApprovalRequestRow, BillDetail, BillLine } from "@/lib/types";
import type { ClientPayment } from "@/features/order/types";
import { BILL_STATUS, money, placeOf, ReceiptModal, ReverseReceipt, termsText, UndoCertification, useBillName } from "./billing-ui";
import { InvoiceCard, useBillInvoice } from "./InvoiceCard";

interface Cert {
  quantity: string;
  reason: string;
  comment: string;
}

/** Short status for the tile, so it fits on one line; the badge text is the sub line. */
const STATUS_TILE: Record<BillDetail["status"], string> = {
  draft: "Draft",
  submitted: "In approval",
  claimed: "Sent",
  certified: "Certified",
};

const isQty = (v: string) => /^\d{1,15}(\.\d{1,4})?$/.test(ungroup(v));

/**
 * One running bill (ADR 0013): per allocation, measured, up-to-previous, claimed up to date, this bill and certified,
 * with the deductions from the terms copied to the bill. Draft claims are edited here; the customer's certification
 * is recorded here, line by line, with a reason where less than claimed was certified.
 */
export function BillPage() {
  const { projectId, billId } = useParams({ strict: false }) as {
    projectId: string;
    billId: string;
  };
  const L = useLabels();
  const qc = useQueryClient();
  const toast = useToast();
  const navigate = useNavigate();
  const billName = useBillName();
  const project = useProject();
  const { can, sees } = useAccess();
  const canEdit = can("bills", "edit");
  const canDelete = can("bills", "delete");
  const seesMoney = sees("contract_money");
  const bill = useQuery({
    queryKey: ["bill", billId],
    queryFn: () => api.get<BillDetail>(`/projects/${projectId}/bills/${billId}`),
  });
  const approvals = useQuery({
    queryKey: ["approvals", projectId, "running_bill", billId],
    queryFn: () => api.get<ApprovalRequestRow[]>(`/projects/${projectId}/approvals?recordType=running_bill&recordId=${billId}`),
  });
  // Only the latest bill's certification can be undone.
  const all = useQuery({ queryKey: ["bills", projectId], queryFn: () => api.get<{ id: string }[]>(`/projects/${projectId}/bills`), enabled: seesMoney && can("bills", "delete") });
  const [claims, setClaims] = useState<Record<string, string>>({});
  const [certifying, setCertifying] = useState(false);
  const [cert, setCert] = useState<Record<string, Cert>>({});
  const [certifiedOn, setCertifiedOn] = useState(todayIso());
  const [reference, setReference] = useState("");
  const [receipt, setReceipt] = useState(false);
  const reasons = (project.data?.settings.certificationReasons ?? []).filter((r) => r.active);
  const { invoice } = useBillInvoice(projectId, bill.data);
  /** An issued invoice is what the customer pays against: net payable plus tax. */
  const issued = invoice?.status === "issued" ? invoice : null;
  const payments = useQuery({
    queryKey: ["client-payments", projectId],
    queryFn: () => api.get<ClientPayment[]>(`/projects/${projectId}/client-payments`),
    enabled: !!issued && can("client_payments", "view"),
  });

  const refresh = () => Promise.all(["bill", "bills", "approvals", "item-position", "portfolio", "cash-flow", "receipts"].map((k) => qc.invalidateQueries({ queryKey: [k] })));
  const saveClaims = useMutation({
    mutationFn: () =>
      api.patch(`/projects/${projectId}/bills/${billId}/claims`, {
        lines: Object.entries(claims).map(([lineId, claimedQuantity]) => ({
          lineId,
          claimedQuantity: claimedQuantity.trim(),
        })),
      }),
    onSuccess: async () => {
      setClaims({});
      toast("ok", "Claims saved");
      await refresh();
    },
    onError: (e) => toast("error", e.message),
  });
  const submitBlock = useGapBlocked("bill_submit");
  const submit = useMutation({
    mutationFn: () => api.post(`/projects/${projectId}/bills/${billId}/submit`, {}),
    onSuccess: async () => {
      toast("ok", `Submitted for ${inSentence(L("approval"))}`);
      await refresh();
    },
    onError: (e) => toast("error", e.message),
  });
  const remove = useMutation({
    mutationFn: () => api.del(`/projects/${projectId}/bills/${billId}`),
    onSuccess: async () => {
      toast("ok", "Draft bill deleted");
      await qc.invalidateQueries({ queryKey: ["bills", projectId] });
      await navigate({
        to: "/projects/$projectId/bills",
        params: { projectId },
      });
    },
    onError: (e) => toast("error", e.message),
  });
  const certify = useMutation({
    mutationFn: () =>
      api.post(`/projects/${projectId}/bills/${billId}/certify`, {
        certifiedOn,
        reference: reference.trim() || undefined,
        lines: Object.entries(cert).map(([lineId, c]) => ({
          lineId,
          certifiedQuantity: c.quantity.trim(),
          reason: c.reason || undefined,
          comment: c.comment.trim() || undefined,
        })),
      }),
    onSuccess: async () => {
      setCertifying(false);
      setCert({});
      toast("ok", "Certification recorded");
      await refresh();
    },
    onError: (e) => toast("error", e.message),
  });

  const d = bill.data;
  const certProblem = useMemo(() => {
    if (!d) return null;
    for (const l of d.lines) {
      const c = cert[l.id];
      if (!c) continue;
      if (!isQty(c.quantity)) return `${l.itemCode} at ${placeOf(l)}: enter a quantity`;
      if (decimal.cmp(ungroup(c.quantity), l.claimedQuantity) > 0) return `${l.itemCode} at ${placeOf(l)}: cannot certify more than claimed`;
      if (decimal.cmp(ungroup(c.quantity), l.claimedQuantity) < 0) {
        const r = reasons.find((x) => x.key === c.reason);
        if (!r) return `${l.itemCode} at ${placeOf(l)}: choose why less was certified`;
        if (r.needsComment && !c.comment.trim()) return `${l.itemCode} at ${placeOf(l)}: "${r.label}" needs a comment`;
      }
    }
    return null;
  }, [d, cert, reasons]);

  if (!seesMoney) {
    return (
      <Page title={L("running_bill")}>
        <HiddenForRole title={`${L("running_bill", "many")} are amounts your role does not see`} />
      </Page>
    );
  }
  if (bill.isLoading || project.isLoading) return <PageLoading />;
  if (bill.error) return <ErrorNote error={bill.error} />;
  const b = d!;
  const draft = b.status === "draft";
  const certified = b.status === "certified";
  const history = approvals.data ?? [];
  const pending = history.find((a) => a.status === "pending") ?? null;
  const claimsDirty = Object.keys(claims).length > 0;
  const claimInvalid = Object.values(claims).some((v) => !isQty(v));
  const terms = b.terms;
  const thisBill = certified ? b.thisBillCertified! : b.thisBillClaimed;
  const status = BILL_STATUS[b.status];
  const due = issued?.outstanding ?? b.outstanding;
  const unpaid = certified && decimal.cmp(due, "0") > 0;
  /** A negative bill: money owed to the customer, deducted from later bills. */
  const credit = certified && decimal.cmp(b.netPayable, "0") < 0;
  const toDeduct = credit && decimal.cmp(due, "0") < 0 ? decimal.neg(due) : null;
  const dueOn = issued?.dueDate ?? b.dueDate;
  const payOnInvoice = !!issued && unpaid && can("client_payments", "create");
  const payOnBill = certified && decimal.cmp(b.outstanding, "0") > 0 && can("bills", "create") && canEdit;
  /** Money on the bill, and the tax paid on its invoice. */
  const paid = issued && payments.data ? payments.data.filter((p) => p.invoiceId === issued.id || p.billNumber === b.number) : b.receipts;
  /** Certified and short-by columns: once there is a certification to show or record. */
  const showCert = certified || certifying;

  const claimOf = (l: BillLine) => claims[l.id] ?? l.claimedQuantity;
  const certOf = (l: BillLine): Cert => cert[l.id] ?? { quantity: l.claimedQuantity, reason: "", comment: "" };
  const setCertLine = (l: BillLine, patch: Partial<Cert>) => setCert((c) => ({ ...c, [l.id]: { ...certOf(l), ...patch } }));

  return (
    <Page
      title={billName(b)}
      subtitle={`Dated ${formatDate(b.billDate)}, ${inSentence(L("measurement", "many"))} up to ${formatDate(b.measuredUpTo)}`}
      wide
      actions={
        <>
          <CommentsButton projectId={projectId} entityType="running_bill" entityId={b.id} />
          {draft && canDelete && (
            <ConfirmButton loading={remove.isPending} confirmLabel="Yes, delete it" onConfirm={() => remove.mutate()}>
              <Trash2 className="size-4" /> Delete draft
            </ConfirmButton>
          )}
          {canEdit && (
            <>
              {draft && (
                <>
                  <Button disabled={!claimsDirty || claimInvalid} loading={saveClaims.isPending} onClick={() => saveClaims.mutate()}>
                    <Save className="size-4" /> Save claims
                  </Button>
                  <span className="inline-flex" title={claimsDirty ? "Save the claims first" : (submitBlock.reason ?? undefined)}>
                    <Button variant="primary" disabled={claimsDirty || submitBlock.blocked} loading={submit.isPending} onClick={() => submit.mutate()}>
                      <Send className="size-4" /> Submit for {inSentence(L("approval"))}
                    </Button>
                  </span>
                </>
              )}
              {b.status === "claimed" && !certifying && (
                <Button variant="primary" onClick={() => setCertifying(true)}>
                  <BadgeCheck className="size-4" /> Record certification
                </Button>
              )}
            </>
          )}
          {certified && can("bills", "delete") && all.data?.[0]?.id === b.id && <UndoCertification projectId={projectId} billId={b.id} />}
          {(payOnInvoice || payOnBill) && (
            <Button variant="primary" onClick={() => setReceipt(true)}>
              <ReceiptIndianRupee className="size-4" /> Record payment
            </Button>
          )}
        </>
      }
    >
      {draft && <DataGapBanner area="bills" />}
      {pending && (
        <div role="status" className="flex items-center gap-4 rounded-xl border border-brand-200 bg-brand-50 px-6 py-4">
          <Clock className="size-5 shrink-0 text-brand-600" />
          <div className="min-w-0 flex-1 space-y-0.5">
            <p className="font-medium">Waiting for {inSentence(L("approval"))}</p>
            <p className="text-[0.8125rem] text-muted">
              Submitted by {pending.submittedBy.name}. The claim goes to the {inSentence(L("customer"))} once approved.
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

      <div className="grid grid-cols-2 gap-5 xl:grid-cols-5">
        <StatTile
          tone="lavender"
          label="Status"
          value={credit ? (toDeduct ? "Certified" : "Adjusted") : certified && !unpaid ? "Paid" : issued ? "Invoiced" : STATUS_TILE[b.status]}
          valueTone={certified ? "ok" : undefined}
          sub={
            certified
              ? `On ${formatDate(b.certifiedOn)}${b.certificationReference ? `, ${b.certificationReference}` : ""}`
              : b.claimedOn
                ? `${status.label} since ${formatDate(b.claimedOn)}`
                : `${b.lineCount} ${b.lineCount === 1 ? "line" : "lines"}`
          }
        />
        <StatTile
          tone="blue"
          label="Up to date"
          value={formatMoneyShort(certified ? b.certifiedAmount! : b.claimedAmount)}
          sub={certified ? `Claimed ${formatMoneyShort(b.claimedAmount)}` : "Claimed"}
        />
        <StatTile
          tone="mint"
          label="This bill"
          value={formatMoneyShort(thisBill)}
          valueTone={decimal.cmp(thisBill, "0") < 0 ? "bad" : undefined}
          sub={`Up to previous ${formatMoneyShort(b.previousAmount)}`}
        />
        <StatTile
          tone="peach"
          label="Deductions"
          value={formatMoneyShort(decimal.add(b.retention, b.advanceRecovery))}
          sub={`${L("retention")} ${formatMoneyShort(b.retention)}${decimal.cmp(b.retentionReleased, "0") > 0 ? ` (${formatMoneyShort(b.retentionReleased)} received back)` : ""}${decimal.cmp(b.advanceRecovery, "0") ? `, advance ${formatMoneyShort(b.advanceRecovery)}` : ""}`}
        />
        <StatTile
          tone="lavender"
          label="Net payable"
          value={formatMoneyShort(b.netPayable)}
          sub={
            credit
              ? toDeduct
                ? `${formatMoneyShort(toDeduct)} to deduct from the next bill`
                : "Deducted from later bills"
              : certified
              ? unpaid
                ? `${formatMoneyShort(due)}${issued ? " with tax" : ""} due ${formatDate(dueOn)}`
                : "Received in full"
              : `Due ${terms.creditDays} days after certification`
          }
          valueTone={unpaid && dueOn !== null && dueOn < todayIso() ? "bad" : undefined}
        />
      </div>

      {certifying && (
        <Card>
          <CardHeader
            title="Record the certification"
            subtitle={`Enter what the ${inSentence(L("customer"))} certified up to date per line; it starts at the claim. Below the claim needs a reason, and the rest is claimed again on the next bill.`}
          />
          <CardBody className="flex flex-wrap items-end gap-4 pt-1">
            <Field label="Certified on">
              <Input type="date" aria-label="Certified on" value={certifiedOn} min={b.billDate} max={todayIso()} onChange={(e) => setCertifiedOn(e.target.value)} />
            </Field>
            <Field label="Certificate reference">
              <Input aria-label="Certificate reference" className="w-64" value={reference} maxLength={120} onChange={(e) => setReference(e.target.value)} />
            </Field>
            <div className="ml-auto flex items-center gap-3 pb-0.5">
              {certProblem && <p className="max-w-md text-sm text-bad">{certProblem}</p>}
              <Button variant="ghost" onClick={() => (setCertifying(false), setCert({}))}>
                Cancel
              </Button>
              <Button variant="primary" disabled={!!certProblem} loading={certify.isPending} onClick={() => certify.mutate()}>
                <BadgeCheck className="size-4" /> Save certification
              </Button>
            </div>
          </CardBody>
        </Card>
      )}

      <Card>
        <CardHeader title="Lines" subtitle="Quantities up to date. This bill is up to date minus up to previous." />
        <CardBody className="pt-2">
          <div className="overflow-x-auto rounded-xl border border-line">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-left text-[0.8125rem] text-muted">
                <tr>
                  <th className="px-4 py-2.5 font-medium">{L("boq_item")}</th>
                  <th className="px-4 py-2.5 font-medium">{L("location")}</th>
                  <th className="px-3 py-2.5 text-right font-medium">Measured</th>
                  <th className="px-3 py-2.5 text-right font-medium">Up to previous</th>
                  <th className="px-3 py-2.5 text-right font-medium">Claimed</th>
                  <th className="px-3 py-2.5 text-right font-medium">This bill</th>
                  {showCert && <th className="px-3 py-2.5 text-right font-medium">Certified</th>}
                  {showCert && <th className="px-4 py-2.5 font-medium">Short by</th>}
                  <th className="px-4 py-2.5 text-right font-medium">Amount</th>
                </tr>
              </thead>
              <tbody>
                {b.lines.map((l) => {
                  const claim = claimOf(l);
                  const c = certOf(l);
                  const certQty = certifying ? c.quantity : l.certifiedQuantity;
                  const upToDate = certQty ?? claim;
                  const thisQty = isQty(upToDate) ? decimal.sub(ungroup(upToDate), l.previousQuantity) : null;
                  const short = certifying ? isQty(c.quantity) && decimal.cmp(ungroup(c.quantity), l.claimedQuantity) < 0 : l.uncertifiedQuantity !== null && decimal.cmp(l.uncertifiedQuantity, "0") > 0;
                  const label = `${l.itemCode} at ${placeOf(l)}`;
                  return (
                    <tr key={l.id} className={cn("border-t border-line", short && "bg-amber-50/50")} aria-label={label}>
                      <td className={cn("px-4 py-2.5", certifying ? "min-w-48" : "min-w-60")}>
                        <span className="font-medium">{l.itemCode}</span> <span className="text-muted">{l.itemName}</span>
                      </td>
                      <td className="whitespace-nowrap px-4 py-2.5 text-muted">
                        {placeOf(l)}
                        {l.layer ? ` · ${L(l.layer)}` : ""}
                      </td>
                      <td className="tabular whitespace-nowrap px-3 py-2.5 text-right">
                        {formatQty(l.measuredQuantity, 3)} <span className="text-xs text-muted">{l.unit}</span>
                      </td>
                      <td className="tabular whitespace-nowrap px-3 py-2.5 text-right text-muted">{formatQty(l.previousQuantity, 3)}</td>
                      <td className="tabular whitespace-nowrap px-3 py-2 text-right">
                        {draft && canEdit ? (
                          <Input
                            aria-label={`Claimed ${label}`}
                            inputMode="decimal"
                            className={cn("ml-auto h-9 w-28 text-right tabular", claims[l.id] !== undefined && !isQty(claim) && "border-bad")}
                            value={claim}
                            onChange={(e) =>
                              setClaims((x) => ({
                                ...x,
                                [l.id]: e.target.value,
                              }))
                            }
                          />
                        ) : (
                          formatQty(l.claimedQuantity, 3)
                        )}
                      </td>
                      <td className={cn("tabular whitespace-nowrap px-3 py-2.5 text-right font-medium", thisQty !== null && decimal.cmp(thisQty, "0") < 0 && "text-bad")}>
                        {thisQty === null ? "-" : formatQty(thisQty, 3)}
                      </td>
                      {showCert && (
                        <td className="tabular whitespace-nowrap px-3 py-2 text-right">
                          {certifying ? (
                            <Input
                              aria-label={`Certified ${label}`}
                              inputMode="decimal"
                              className="ml-auto h-9 w-28 text-right tabular"
                              value={c.quantity}
                              onChange={(e) => setCertLine(l, { quantity: e.target.value })}
                            />
                          ) : l.certifiedQuantity === null ? (
                            <span className="text-muted">-</span>
                          ) : (
                            formatQty(l.certifiedQuantity, 3)
                          )}
                        </td>
                      )}
                      {showCert && (
                        <td className="px-4 py-2">
                          {certifying ? (
                            short && (
                              <div className="flex min-w-64 flex-col gap-1.5">
                                <Select aria-label={`Reason ${label}`} className="h-9" value={c.reason} onChange={(e) => setCertLine(l, { reason: e.target.value })}>
                                  <option value="">Why less was certified</option>
                                  {reasons.map((r) => (
                                    <option key={r.key} value={r.key}>
                                      {r.label}
                                    </option>
                                  ))}
                                </Select>
                                <Input
                                  aria-label={`Comment ${label}`}
                                  className="h-9"
                                  placeholder={reasons.find((r) => r.key === c.reason)?.needsComment ? "Comment (required)" : "Comment (optional)"}
                                  value={c.comment}
                                  maxLength={500}
                                  onChange={(e) => setCertLine(l, { comment: e.target.value })}
                                />
                              </div>
                            )
                          ) : short ? (
                            <div>
                              <p className="tabular font-medium text-warn">{formatQty(l.uncertifiedQuantity, 3)}</p>
                              <p className="text-[0.8125rem] text-muted">
                                {l.reasonLabel}
                                {l.comment ? `: ${l.comment}` : ""}
                              </p>
                            </div>
                          ) : (
                            <span className="text-muted">-</span>
                          )}
                        </td>
                      )}
                      <td className="tabular whitespace-nowrap px-4 py-2.5 text-right">{money(l.certifiedAmount ?? l.claimedAmount)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </CardBody>
      </Card>

      <InvoiceCard projectId={projectId} bill={b} />

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <Card>
          <CardHeader title={`${L("payment_terms")} of this bill`} subtitle="Copied from the contract when the bill was made." />
          <CardBody className="space-y-3 pt-1 text-sm">
            <p>{termsText(terms)}</p>
            {certified && b.dueDate && (
              <p className="text-muted">
                Due on {formatDate(b.dueDate)}: certification plus {terms.creditDays} credit days.
              </p>
            )}
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Payments" subtitle={credit ? `You owe the ${inSentence(L("customer"))} ${money(decimal.neg(b.netPayable))} on this bill. It is deducted from the next bills.` : certified ? `${money(issued?.received ?? b.received)} received of ${money(issued?.payable ?? b.netPayable)} payable${issued ? " including tax" : ""}.` : "Payments settle the bill once it is certified."} />
          <CardBody className="pt-1">
            {paid.length === 0 ? (
              <p className="text-sm text-muted">{credit ? "Nothing deducted yet." : "Nothing received against this bill yet."}</p>
            ) : (
              <ul className="divide-y divide-line text-sm">
                {paid.map((r) => (
                  <li key={r.id} className="flex items-center justify-between gap-3 py-2.5">
                    <span>
                      {formatDate(r.receivedOn)}
                      {r.reference && <span className="ml-2 text-muted">{r.reference}</span>}
                      {(r.reversalOf || r.setOffBillId) && <span className="block text-[0.8125rem] text-muted">{r.note}</span>}
                    </span>
                    <span className="flex items-center gap-3">
                      <span className={cn("tabular font-medium", r.reversed && "text-muted line-through")}>{money(r.amount)}</span>
                      <ReverseReceipt projectId={projectId} entry={r} />
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {certified && (
              <Badge tone={unpaid || toDeduct ? "warn" : "ok"} className="mt-3">
                {credit ? (toDeduct ? `${money(toDeduct)} still to deduct` : "Deducted in full") : unpaid ? `${money(due)} outstanding` : "Received in full"}
              </Badge>
            )}
          </CardBody>
        </Card>
      </div>

      <ApprovalHistory requests={history} canSeeAmount />

      {receipt && <ReceiptModal projectId={projectId} bill={b} invoice={payOnInvoice ? issued : undefined} onClose={() => setReceipt(false)} />}
    </Page>
  );
}
