import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { decimal } from "@pmis/shared";
import { Link, useNavigate } from "@tanstack/react-router";
import { FileText, Pencil, Plus, ReceiptIndianRupee } from "lucide-react";
import { useState } from "react";
import { Page } from "@/components/Page";
import { Modal, useToast } from "@/components/overlay";
import { Badge, Button, Card, CardBody, CardHeader, EmptyState, ErrorNote, Field, HiddenForRole, Input, PageLoading, StatTile } from "@/components/ui";
import { useAccess } from "@/features/auth/session";
import { DataGapBanner, useGapBlocked } from "@/features/gaps";
import { useProjectId } from "@/features/project/useProject";
import type { ClientInvoice } from "@/features/order/types";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { formatDate, formatMoneyShort, todayIso } from "@/lib/format";
import { inSentence, useLabels } from "@/lib/labels";
import type { BillDetail, BillSummary, PaymentTerms, Receipt } from "@/lib/types";
import { BILL_STATUS, money, ReceiptModal, RetentionModal, ReverseReceipt, TermsModal, termsText, useBillName } from "./billing-ui";

/** Running bills of the customer contract, its payment terms and the money received (domain model 13, ADR 0013). */
export function BillsPage() {
  const projectId = useProjectId();
  const L = useLabels();
  const billName = useBillName();
  const { can, sees } = useAccess();
  const canEdit = can("bills", "edit");
  const canCreate = can("bills", "create");
  // A bill is money through and through: without contract amounts the screen says so (ADR 0019).
  const seesMoney = sees("contract_money");
  const bills = useQuery({
    queryKey: ["bills", projectId],
    queryFn: () => api.get<BillSummary[]>(`/projects/${projectId}/bills`),
    enabled: seesMoney,
  });
  const terms = useQuery({
    queryKey: ["payment-terms", projectId],
    queryFn: () => api.get<{ contractId: string | null; terms: PaymentTerms | null }>(`/projects/${projectId}/payment-terms`),
    enabled: seesMoney,
  });
  const receipts = useQuery({
    queryKey: ["receipts", projectId],
    queryFn: () => api.get<Receipt[]>(`/projects/${projectId}/receipts`),
    enabled: seesMoney,
  });
  // An issued invoice adds tax to what a bill is owed, so its row is not "Paid" until that is in too.
  const invoices = useQuery({
    queryKey: ["client-invoices", projectId],
    queryFn: () => api.get<ClientInvoice[]>(`/projects/${projectId}/client-invoices`),
    enabled: seesMoney && can("client_invoices", "view"),
  });
  const [creating, setCreating] = useState(false);
  const [editingTerms, setEditingTerms] = useState(false);
  const [advance, setAdvance] = useState(false);
  const [releasing, setReleasing] = useState(false);
  const createBlock = useGapBlocked("bill_create");

  if (!seesMoney) {
    return (
      <Page title={L("running_bill", "many")}>
        <HiddenForRole
          title={`${L("running_bill", "many")} are amounts your role does not see`}
          body={`Record ${inSentence(L("measurement", "many"))} in the ${inSentence(L("measurement_book"))}; bills are made from the approved ones.`}
        />
      </Page>
    );
  }
  if (bills.isLoading || terms.isLoading) return <PageLoading />;
  if (bills.error || terms.error) return <ErrorNote error={bills.error ?? terms.error} />;
  const list = bills.data!;
  const latest = list[0];
  const latestSent = list.find((b) => b.status === "claimed" || b.status === "certified");
  const latestCertified = list.find((b) => b.status === "certified");
  const certified = list.filter((b) => b.status === "certified");
  const receivable = decimal.sum(certified.map((b) => b.outstanding));
  const retentionBack = decimal.sum(certified.map((b) => b.retentionReleased));
  const retention = decimal.sub(decimal.sum(certified.map((b) => b.retention)), retentionBack);
  const received = decimal.sum((receipts.data ?? []).map((r) => r.amount));
  const liveReceipts = (receipts.data ?? []).filter((r) => !r.reversed && !r.reversalOf && !r.setOffBillId).length;
  const open = latest && latest.status !== "certified";
  const today = todayIso();
  const billsById = new Map(list.map((b) => [b.id, b]));

  return (
    <Page
      title={L("running_bill", "many")}
      subtitle={`Cumulative bills from approved ${inSentence(L("measurement", "many"))}: up to the previous bill, this bill and up to date, claimed and certified.`}
      actions={
        canCreate &&
        terms.data?.contractId && (
          <span className="inline-flex" title={open ? `${billName(latest)} is not certified yet` : (createBlock.reason ?? undefined)}>
            <Button variant="primary" disabled={!!open || createBlock.blocked} onClick={() => setCreating(true)}>
              <Plus className="size-4" /> New bill
            </Button>
          </span>
        )
      }
    >
      <DataGapBanner area="bills" />
      <div className="grid grid-cols-2 gap-5 xl:grid-cols-5">
        <StatTile tone="lavender" label="Claimed to date" value={formatMoneyShort(latestSent?.claimedAmount ?? 0)} sub={latestSent ? `On ${inSentence(billName(latestSent))}` : "Nothing sent yet"} />
        <StatTile
          tone="blue"
          label="Certified to date"
          value={formatMoneyShort(latestCertified?.certifiedAmount ?? 0)}
          sub={latestCertified ? `On ${inSentence(billName(latestCertified))}` : "Nothing certified yet"}
        />
        <StatTile
          tone="mint"
          label="Received"
          value={formatMoneyShort(received)}
          sub={`${liveReceipts} ${inSentence(L("receipt", liveReceipts === 1 ? "one" : "many"))}`}
        />
        <StatTile
          tone="peach"
          label={`Due from the ${inSentence(L("customer"))}`}
          value={formatMoneyShort(receivable)}
          valueTone={decimal.cmp(receivable, "0") > 0 ? "warn" : undefined}
          sub="Certified, not received"
        />
        <StatTile tone="lavender" label={`${L("retention")} held`} value={formatMoneyShort(retention)} sub={decimal.cmp(retentionBack, "0") > 0 ? `${formatMoneyShort(retentionBack)} received back` : "Released per the terms"} />
      </div>

      <Card>
        <CardHeader
          title={L("payment_terms")}
          subtitle="Copied to each bill when it is made; a change applies to bills made after it."
          actions={
            canEdit &&
            terms.data?.terms && (
              <Button size="sm" onClick={() => setEditingTerms(true)}>
                <Pencil className="size-4" /> Edit terms
              </Button>
            )
          }
        />
        <CardBody className="pt-1 text-sm">{terms.data?.terms ? termsText(terms.data.terms) : `No ${inSentence(L("customer"))} contract yet. Import the ${L("boq")} first.`}</CardBody>
      </Card>

      <Card>
        <CardHeader title="Bills" subtitle="Newest first. The next bill starts once the previous one is certified." />
        <CardBody className="pt-2">
          {list.length === 0 ? (
            <EmptyState
              icon={FileText}
              title="No bills yet"
              body={`Approve ${inSentence(L("measurement", "many"))} in the ${inSentence(L("measurement_book"))}, then make the first bill from them.`}
            />
          ) : (
            <div className="overflow-x-auto rounded-xl border border-line">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-left text-[0.8125rem] text-muted">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">{L("running_bill")}</th>
                    <th className="px-4 py-2.5 font-medium">Dated</th>
                    <th className="px-4 py-2.5 text-right font-medium">This bill, claimed</th>
                    <th className="px-4 py-2.5 text-right font-medium">This bill, certified</th>
                    <th className="px-4 py-2.5 text-right font-medium">Net payable</th>
                    <th className="px-4 py-2.5 text-right font-medium">Received</th>
                    <th className="px-4 py-2.5 font-medium">Due</th>
                    <th className="px-4 py-2.5 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {list.map((b) => {
                    const invoice = invoices.data?.find((i) => i.billId === b.id && i.status === "issued");
                    const unpaid = decimal.cmp(invoice?.outstanding ?? b.outstanding, "0") > 0;
                    const dueOn = invoice?.dueDate ?? b.dueDate;
                    const overdue = b.status === "certified" && dueOn !== null && dueOn < today && unpaid;
                    return (
                      <tr key={b.id} className="border-t border-line hover:bg-slate-50/60">
                        <td className="whitespace-nowrap px-4 py-3 font-medium">
                          <Link to="/projects/$projectId/bills/$billId" params={{ projectId, billId: b.id }} className="text-brand-600 hover:underline">
                            {billName(b)}
                          </Link>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-muted">
                          {formatDate(b.billDate)}
                          <p className="text-[0.8125rem]">Measured to {formatDate(b.measuredUpTo)}</p>
                        </td>
                        <td className="tabular whitespace-nowrap px-4 py-3 text-right">{money(b.thisBillClaimed)}</td>
                        <td className="tabular whitespace-nowrap px-4 py-3 text-right">{money(b.thisBillCertified)}</td>
                        <td className="tabular whitespace-nowrap px-4 py-3 text-right font-medium">
                          {b.status === "certified" ? money(b.netPayable) : <span className="font-normal text-muted">{money(b.netPayable)} claimed</span>}
                          {invoice && <p className="text-[0.8125rem] font-normal text-muted">{money(invoice.payable)} invoiced with tax</p>}
                        </td>
                        <td className="tabular whitespace-nowrap px-4 py-3 text-right">{decimal.cmp(b.received, "0") === 0 ? "-" : money(b.received)}</td>
                        <td className={cn("whitespace-nowrap px-4 py-3", overdue ? "font-medium text-bad" : "text-muted")}>
                          {b.status !== "certified" ? "-" : decimal.cmp(b.netPayable, "0") < 0 ? (decimal.cmp(b.outstanding, "0") < 0 ? "Deduct from next" : "Adjusted") : !unpaid ? "Paid" : formatDate(dueOn)}
                          {overdue && <p className="text-[0.8125rem] font-normal">Overdue</p>}
                        </td>
                        <td className="px-4 py-3">
                          <Badge tone={BILL_STATUS[b.status].tone}>{invoice && b.status === "certified" ? (unpaid ? "Invoiced" : "Paid") : BILL_STATUS[b.status].label}</Badge>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardBody>
      </Card>

      <Card>
        <CardHeader
          title={L("receipt", "many")}
          subtitle={`Money received from the ${inSentence(L("customer"))}, against the bill it settles.`}
          actions={
            canCreate && (
              <div className="flex gap-2">
                {decimal.cmp(retention, "0") > 0 && (
                  <Button size="sm" onClick={() => setReleasing(true)}>
                    <ReceiptIndianRupee className="size-4" /> {L("retention")} received
                  </Button>
                )}
                <Button size="sm" onClick={() => setAdvance(true)}>
                  <ReceiptIndianRupee className="size-4" /> {L("receipt")} without a bill
                </Button>
              </div>
            )
          }
        />
        <CardBody className="pt-2">
          {(receipts.data ?? []).length === 0 ? (
            <p className="py-2 text-sm text-muted">Nothing received yet. Record a receipt from a certified bill.</p>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-line">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-left text-[0.8125rem] text-muted">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">Received on</th>
                    <th className="px-4 py-2.5 font-medium">For</th>
                    <th className="px-4 py-2.5 font-medium">Reference</th>
                    <th className="px-4 py-2.5 text-right font-medium">Amount</th>
                    <th className="px-4 py-2.5" aria-label="Correction" />
                  </tr>
                </thead>
                <tbody>
                  {[...(receipts.data ?? [])].reverse().map((r) => {
                    const of = r.retentionBillId ?? r.billId;
                    const b = of ? billsById.get(of) : undefined;
                    return (
                      <tr key={r.id} className="border-t border-line">
                        <td className="whitespace-nowrap px-4 py-3 text-muted">{formatDate(r.receivedOn)}</td>
                        <td className="px-4 py-3">
                          {b ? (
                            <Link to="/projects/$projectId/bills/$billId" params={{ projectId, billId: b.id }} className="text-brand-600 hover:underline">
                              {r.retentionBillId ? `${L("retention")} of ${inSentence(billName(b))}` : billName(b)}
                            </Link>
                          ) : (
                            (r.note ?? "-")
                          )}
                        </td>
                        <td className="px-4 py-3 text-muted">
                          {r.reference ?? "-"}
                          {(r.reversalOf || r.setOffBillId) && <p className="text-[0.8125rem]">{r.note}</p>}
                        </td>
                        <td className={cn("tabular whitespace-nowrap px-4 py-3 text-right", r.reversed && "text-muted line-through")}>{money(r.amount)}</td>
                        <td className="whitespace-nowrap px-4 py-2 text-right">
                          <ReverseReceipt projectId={projectId} entry={r} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardBody>
      </Card>

      {creating && <NewBillModal projectId={projectId} previous={latest} onClose={() => setCreating(false)} />}
      {editingTerms && terms.data?.terms && <TermsModal projectId={projectId} terms={terms.data.terms} onClose={() => setEditingTerms(false)} />}
      {advance && <ReceiptModal projectId={projectId} onClose={() => setAdvance(false)} />}
      {releasing && <RetentionModal projectId={projectId} held={retention} onClose={() => setReleasing(false)} />}
    </Page>
  );
}

/** Starts the next bill from the approved measurements up to a date. */
function NewBillModal({ projectId, previous, onClose }: { projectId: string; previous?: BillSummary; onClose: () => void }) {
  const L = useLabels();
  const qc = useQueryClient();
  const toast = useToast();
  const navigate = useNavigate();
  const billName = useBillName();
  const [billDate, setBillDate] = useState(todayIso());
  const [measuredUpTo, setMeasuredUpTo] = useState(todayIso());
  const create = useMutation({
    mutationFn: () =>
      api.post<BillDetail>(`/projects/${projectId}/bills`, {
        billDate,
        measuredUpTo,
      }),
    onSuccess: async (b) => {
      toast("ok", `${billName(b)} made as a draft`);
      await qc.invalidateQueries({ queryKey: ["bills", projectId] });
      await navigate({
        to: "/projects/$projectId/bills/$billId",
        params: { projectId, billId: b.id },
      });
    },
    onError: (e) => toast("error", e.message),
  });
  return (
    <Modal
      open
      onClose={onClose}
      title={`New ${inSentence(L("running_bill"))}`}
      subtitle={`Claims every approved ${inSentence(L("measurement"))} up to the date, within each item's approved quantity. ${previous ? `Quantity not certified on ${billName(previous)} is claimed again.` : ""}`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" disabled={!billDate || !measuredUpTo || measuredUpTo > billDate} loading={create.isPending} onClick={() => create.mutate()}>
            Make the bill
          </Button>
        </>
      }
    >
      <div className="grid gap-x-6 gap-y-4 md:grid-cols-2">
        <Field label="Bill date">
          <Input type="date" aria-label="Bill date" value={billDate} max={todayIso()} onChange={(e) => setBillDate(e.target.value)} />
        </Field>
        <Field
          label={`${L("measurement", "many")} up to`}
          hint={measuredUpTo > billDate ? "Cannot be after the bill date" : previous ? `${billName(previous)} was measured to ${formatDate(previous.measuredUpTo)}` : undefined}
        >
          <Input type="date" aria-label="Measured up to" value={measuredUpTo} max={billDate} onChange={(e) => setMeasuredUpTo(e.target.value)} />
        </Field>
      </div>
    </Modal>
  );
}
