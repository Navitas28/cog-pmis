import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { decimal, formatChainage, measurementRowQuantity, paymentTerms as paymentTermsSchema } from "@pmis/shared";
import { Plus, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { Modal, useToast } from "@/components/overlay";
import { Badge, Button, Field, Input, Select } from "@/components/ui";
import { textareaClass } from "@/features/approvals/approval-ui";
import { useAccess } from "@/features/auth/session";
import type { ClientInvoice } from "@/features/order/types";
import { api } from "@/lib/api";
import { formatDate, formatMoney, formatQty, todayIso } from "@/lib/format";
import { inSentence, useLabels } from "@/lib/labels";
import type { AllocationRow, BillStatus, BillSummary, Measurement, MeasurementRow, PaymentTerms, ReadyToMeasure } from "@/lib/types";

export const MEASUREMENT_STATUS: Record<Measurement["status"], { label: string; tone: "neutral" | "brand" | "ok" | "bad" }> = {
  draft: { label: "Draft", tone: "neutral" },
  submitted: { label: "Waiting for check", tone: "brand" },
  approved: { label: "Approved", tone: "ok" },
  rejected: { label: "Rejected", tone: "bad" },
};

export const BILL_STATUS: Record<BillStatus, { label: string; tone: "neutral" | "brand" | "ok" | "warn" }> = {
  draft: { label: "Draft", tone: "neutral" },
  submitted: { label: "Waiting for approval", tone: "brand" },
  claimed: { label: "Waiting for certification", tone: "warn" },
  certified: { label: "Certified", tone: "ok" },
};

/** "RA bill 3", with the project's label for running bills. */
export function useBillName() {
  const L = useLabels();
  return (b: Pick<BillSummary, "number">) => `${L("running_bill")} ${b.number}`;
}

/** Where an allocation is, with its parent so two places with the same name differ: "Tower 2 · Floor 1". */
export const placeOf = (x: { locationName: string; locationParent: string | null }) => (x.locationParent ? `${x.locationParent} · ${x.locationName}` : x.locationName);

/** Signed money for "this bill" columns: a customer correction shows as a minus. */
export const money = (v: string | null | undefined) => (v === null || v === undefined ? "-" : formatMoney(v));

/** Payment terms in one line: "Certified in 14 days, 30 credit days, 5% retention (50% at completion, 50% after 12 months), no advance". */
export function termsText(t: PaymentTerms): string {
  const release = t.retentionRelease.map((r) => `${r.percent}% ${r.event === "completion" ? "at completion" : `after ${t.defectLiabilityMonths} months`}`).join(", ");
  const retention = decimal.cmp(t.retentionPercent, "0") === 0 ? "no retention" : `${t.retentionPercent}% retention (${release})`;
  const advance = decimal.cmp(t.advanceAmount, "0") === 0 ? "no advance" : `advance ${formatMoney(t.advanceAmount)} recovered at ${t.advanceRecoveryPercent}% a bill`;
  return `Certified in ${t.certificationDays} days, ${t.creditDays} credit days, ${retention}, ${advance}`;
}

// ---------- Measurement ----------

interface RowDraft {
  id: number;
  description: string;
  quantity: string;
  /** The saved row, kept so that its dimensions survive an edit that leaves the quantity alone. */
  saved?: MeasurementRow;
}
let rowId = 0;
const newRow = (r: Partial<Omit<RowDraft, "id">> = {}): RowDraft => ({ id: rowId++, description: "", quantity: "", ...r });
/** An entry recorded with dimensions, before they left the form, opens with the quantity they multiply to. */
const toDraft = (r: MeasurementRow): RowDraft => newRow({ description: r.description ?? "", quantity: measurementRowQuantity(r), saved: r });
const cleanRow = (r: RowDraft): MeasurementRow => {
  const description = r.description.trim() || undefined;
  return r.saved && r.quantity === measurementRowQuantity(r.saved) ? { ...r.saved, description } : { description, quantity: r.quantity.trim() };
};
const rowQty = (r: RowDraft): string | null => {
  try {
    return r.quantity.trim() === "" ? null : measurementRowQuantity(cleanRow(r));
  } catch {
    return null;
  }
};

/**
 * Records or edits a measurement book entry: where, when, and rows of quantities. Only places with reported progress
 * are offered, up to what is reported and not measured yet (the API refuses more). A deduction is a negative row; a
 * negative total is a correction and needs a note.
 */
export function MeasurementModal({
  projectId,
  existing,
  from,
  onClose,
  onSaved,
}: {
  projectId: string;
  existing?: Measurement;
  /** Reported work to start from: fills in the place and the quantity, both still editable. */
  from?: ReadyToMeasure;
  onClose: () => void;
  onSaved?: (m: Measurement) => void;
}) {
  const L = useLabels();
  const qc = useQueryClient();
  const toast = useToast();
  const allocations = useQuery({
    queryKey: ["allocations", projectId],
    queryFn: () => api.get<AllocationRow[]>(`/projects/${projectId}/allocations`),
  });
  // The same list as the measurement book, for what is already measured or waiting at each place.
  const booked = useQuery({
    queryKey: ["measurements", projectId],
    queryFn: () => api.get<Measurement[]>(`/projects/${projectId}/measurements`),
  });
  const bookedAt = useMemo(() => {
    const at = new Map<string, string>();
    for (const m of booked.data ?? []) {
      // As the API counts it: a correction gives room only once approved.
      if (m.id === existing?.id || m.status === "rejected" || (m.status !== "approved" && decimal.cmp(m.quantity, "0") < 0)) continue;
      at.set(m.allocationId, decimal.add(at.get(m.allocationId) ?? "0", m.quantity));
    }
    return at;
  }, [booked.data, existing?.id]);
  const [allocationId, setAllocationId] = useState(existing?.allocationId ?? from?.allocationId ?? "");
  const [measuredOn, setMeasuredOn] = useState(existing?.measuredOn ?? todayIso());
  const [rows, setRows] = useState<RowDraft[]>(() => (existing?.rows.length ? existing.rows.map(toDraft) : [newRow(from ? { quantity: from.readyQuantity } : {})]));
  const [note, setNote] = useState(existing?.note ?? "");
  const allocation = allocations.data?.find((a) => a.id === allocationId);
  const total = useMemo(() => {
    const q = rows.map(rowQty);
    return q.some((v) => v === null) ? null : decimal.sum(q as string[]);
  }, [rows]);
  const correction = total !== null && decimal.cmp(total, "0") < 0;
  /** Places with reported work, or with a measurement to correct; the entry's own place always stays in the list. */
  const places = (allocations.data ?? []).filter((a) => a.id === allocationId || decimal.cmp(a.doneQuantity, "0") > 0 || bookedAt.has(a.id));
  const reported = allocation ? decimal.norm(allocation.doneQuantity) : "0";
  const inBook = bookedAt.get(allocationId) ?? "0";
  const left = decimal.sub(reported, inBook);
  const tooMuch = !!allocation && !!booked.data && total !== null && !correction && decimal.cmp(total, left) > 0;

  const save = useMutation({
    mutationFn: () => {
      const body = {
        allocationId,
        measuredOn,
        rows: rows.map(cleanRow),
        note: note.trim() || undefined,
      };
      return existing ? api.put<Measurement>(`/projects/${projectId}/measurements/${existing.id}`, body) : api.post<Measurement>(`/projects/${projectId}/measurements`, body);
    },
    onSuccess: async (m) => {
      toast("ok", existing ? `${m.code} saved` : `${m.code} recorded as a draft`);
      await qc.invalidateQueries({ queryKey: ["measurements", projectId] });
      await qc.invalidateQueries({ queryKey: ["measurement", m.id] });
      onSaved?.(m);
      onClose();
    },
    onError: (e) => toast("error", e.message),
  });
  const set = (id: number, patch: Partial<RowDraft>) => setRows((rs) => rs.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  const valid = allocationId && measuredOn && total !== null && decimal.cmp(total, "0") !== 0 && (!correction || note.trim().length >= 3) && !tooMuch;
  const unit = allocation?.unit ?? existing?.unit ?? "";

  return (
    <Modal
      open
      size="xl"
      onClose={onClose}
      title={existing ? `Edit ${existing.code}` : `Record a ${inSentence(L("measurement"))}`}
      subtitle={`It counts as measured once a checker approves it. Approved ${inSentence(L("measurement", "many"))} never change; record a correction instead.`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" disabled={!valid} loading={save.isPending} onClick={() => save.mutate()}>
            {existing ? "Save" : "Save draft"}
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        <div className="grid gap-4 md:grid-cols-[1fr_12rem]">
          <Field label={`${L("boq_item")} at ${inSentence(L("location"))}`} hint={`Only work with reported ${inSentence(L("progress"))} is listed.`}>
            <Select aria-label="Where" value={allocationId} onChange={(e) => setAllocationId(e.target.value)}>
              <option value="">Choose the work measured</option>
              {places.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.itemCode} {a.itemName} - {a.locationName}
                  {a.layer ? ` (${L(a.layer)})` : ""}
                  {a.fromChainage !== null && a.toChainage !== null && Number(a.toChainage) > Number(a.fromChainage)
                    ? `, ${formatChainage(Number(a.fromChainage))} to ${formatChainage(Number(a.toChainage))}`
                    : ""}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Measured on">
            <Input type="date" aria-label="Measured on" value={measuredOn} max={todayIso()} onChange={(e) => setMeasuredOn(e.target.value)} />
          </Field>
        </div>

        {allocation && booked.data && (
          <p className={`rounded-xl border px-4 py-3 text-sm ${tooMuch ? "border-red-200 bg-red-50 text-red-800" : "border-brand-200 bg-brand-50"}`} role={tooMuch ? "alert" : undefined}>
            {formatQty(reported, 4)} {unit} is reported here and {formatQty(inBook, 4)} is already in the {inSentence(L("measurement_book"))}, so{" "}
            {decimal.cmp(left, "0") > 0 ? `up to ${formatQty(left, 4)} ${unit} can be measured` : "no more can be measured"}.
            {tooMuch && ` Lower the quantity, or record the ${inSentence(L("progress"))} first.`}
          </p>
        )}

        <div>
          <p className="mb-2 text-sm font-medium">Rows</p>
          <div className="rounded-xl border border-line">
            <ul>
              {rows.map((r, i) => (
                <li key={r.id} aria-label={`Row ${i + 1}`} className="flex items-center gap-2 border-b border-line p-3">
                  <Input
                    aria-label={`Row ${i + 1} description`}
                    placeholder={i === 0 ? "Description, for example: Wall A" : "Description"}
                    className="min-w-0 flex-1"
                    value={r.description}
                    maxLength={200}
                    onChange={(e) => set(r.id, { description: e.target.value })}
                  />
                  <Input
                    aria-label={`Row ${i + 1} quantity`}
                    placeholder="Quantity"
                    inputMode="decimal"
                    className="w-28 shrink-0 text-right tabular sm:w-36"
                    value={r.quantity}
                    onChange={(e) => set(r.id, { quantity: e.target.value })}
                  />
                  {rows.length > 1 && (
                    <Button size="sm" variant="ghost" className="shrink-0 px-2" aria-label={`Remove row ${i + 1}`} onClick={() => setRows((rs) => rs.filter((x) => x.id !== r.id))}>
                      <Trash2 className="size-4" />
                    </Button>
                  )}
                </li>
              ))}
            </ul>
            <div className="flex items-center justify-between gap-3 bg-slate-50/60 px-3 py-2.5">
              <Button size="sm" onClick={() => setRows((rs) => [...rs, newRow()])}>
                <Plus className="size-4" /> Add a row
              </Button>
              <p className="text-sm font-semibold" aria-label="Total quantity">
                <span className={`tabular ${correction || tooMuch ? "text-bad" : ""}`}>{total === null ? "-" : formatQty(total, 4)}</span> <span className="text-xs font-normal text-muted">{unit}</span>
              </p>
            </div>
          </div>
          <p className="mt-2 text-[0.8125rem] text-muted">Type the quantity measured in each row. A deduction, such as an opening, is a row with a negative quantity.</p>
        </div>

        <Field label="Note" hint={correction ? "A correction (negative total) needs a note." : "Optional."}>
          <textarea aria-label="Note" value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={1000} className={textareaClass} />
        </Field>
      </div>
    </Modal>
  );
}

// ---------- Payment terms ----------

/** Edits the contract's payment terms. Bills already made keep the terms copied to them. */
export function TermsModal({ projectId, terms, onClose }: { projectId: string; terms: PaymentTerms; onClose: () => void }) {
  const L = useLabels();
  const qc = useQueryClient();
  const toast = useToast();
  const [t, setT] = useState({
    certificationDays: String(terms.certificationDays),
    creditDays: String(terms.creditDays),
    retentionPercent: terms.retentionPercent,
    atCompletion: terms.retentionRelease.find((r) => r.event === "completion")?.percent ?? "0",
    defectLiabilityMonths: String(terms.defectLiabilityMonths),
    advanceAmount: terms.advanceAmount,
    advanceRecoveryPercent: terms.advanceRecoveryPercent,
  });
  const body = (): PaymentTerms => {
    const atCompletion = t.atCompletion.trim() || "0";
    const rest = decimal.sub("100", /^\d{1,3}(\.\d{1,2})?$/.test(atCompletion) ? atCompletion : "0");
    return {
      certificationDays: Number(t.certificationDays),
      creditDays: Number(t.creditDays),
      retentionPercent: t.retentionPercent.trim(),
      retentionRelease: [
        ...(decimal.cmp(atCompletion, "0") > 0 ? [{ percent: atCompletion, event: "completion" as const }] : []),
        ...(decimal.cmp(rest, "0") > 0 ? [{ percent: rest, event: "defect_liability_end" as const }] : []),
      ],
      defectLiabilityMonths: Number(t.defectLiabilityMonths),
      advanceAmount: t.advanceAmount.trim() || "0",
      advanceRecoveryPercent: t.advanceRecoveryPercent.trim() || "0",
    };
  };
  const check = (() => {
    try {
      const r = paymentTermsSchema.safeParse(body());
      return r.success ? null : (r.error.issues[0]?.message ?? "Check the terms");
    } catch {
      return "Check the terms";
    }
  })();
  const save = useMutation({
    mutationFn: () => api.put(`/projects/${projectId}/payment-terms`, body()),
    onSuccess: async () => {
      toast("ok", "Payment terms saved. They apply to bills made from now on.");
      await Promise.all(["payment-terms", "cash-flow", "cash-forecast"].map((k) => qc.invalidateQueries({ queryKey: [k] })));
      onClose();
    },
    onError: (e) => toast("error", e.message),
  });
  const field = (key: keyof typeof t, label: string, unit: string, hint?: string) => (
    <Field label={label} hint={hint}>
      <div className="flex items-center gap-2">
        <Input aria-label={label} inputMode="decimal" className="w-36 text-right tabular" value={t[key]} onChange={(e) => setT({ ...t, [key]: e.target.value })} />
        <span className="text-sm text-muted">{unit}</span>
      </div>
    </Field>
  );
  return (
    <Modal
      open
      onClose={onClose}
      title={L("payment_terms")}
      subtitle="Copied to each bill when it is made, so a change never rewrites a bill already made."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" disabled={!!check} loading={save.isPending} onClick={() => save.mutate()}>
            Save terms
          </Button>
        </>
      }
    >
      <div className="grid gap-x-6 gap-y-4 md:grid-cols-2">
        {field("certificationDays", "Certification days", "days", "Expected from a claim to its certificate")}
        {field("creditDays", "Credit days", "days", "From certification to payment")}
        {field("retentionPercent", L("retention"), "% of each bill")}
        {field("atCompletion", "Released at completion", "% of retention", "The rest after the defect liability period")}
        {field("defectLiabilityMonths", "Defect liability period", "months")}
        {field("advanceAmount", "Mobilisation advance", "₹")}
        {field("advanceRecoveryPercent", "Advance recovery", "% of each bill")}
      </div>
      {check && <p className="mt-4 text-sm text-bad">{check}</p>}
    </Modal>
  );
}

// ---------- Receipts ----------

/**
 * Records money received against a certified bill, or (without a bill) a mobilisation advance. With the bill's issued
 * invoice the payment goes against the invoice, which settles the bill first and the tax after (ADR 0032).
 */
export function ReceiptModal({ projectId, bill, invoice, onClose }: { projectId: string; bill?: BillSummary; invoice?: ClientInvoice; onClose: () => void }) {
  const L = useLabels();
  const qc = useQueryClient();
  const toast = useToast();
  const billName = useBillName();
  const due = invoice?.outstanding ?? bill?.outstanding;
  const [amount, setAmount] = useState(due ?? "");
  const [receivedOn, setReceivedOn] = useState(todayIso());
  const [reference, setReference] = useState("");
  const [note, setNote] = useState(bill ? "" : "Mobilisation advance");
  const save = useMutation({
    mutationFn: () => {
      const money = { amount: amount.trim(), receivedOn, reference: reference.trim() || undefined, note: note.trim() || undefined };
      return invoice ? api.post(`/projects/${projectId}/client-payments`, { invoiceId: invoice.id, ...money }) : api.post(`/projects/${projectId}/receipts`, { billId: bill?.id, ...money });
    },
    onSuccess: async () => {
      toast("ok", bill ? "Payment recorded" : `${L("receipt")} recorded`);
      await qc.invalidateQueries();
      onClose();
    },
    onError: (e) => toast("error", e.message),
  });
  return (
    <Modal
      open
      onClose={onClose}
      title={bill ? `Payment for ${inSentence(billName(bill))}` : `${L("receipt")} without a bill`}
      subtitle={
        bill ? `${formatMoney(due!)} outstanding of ${formatMoney(invoice?.payable ?? bill.netPayable)} payable${invoice ? " including tax" : ""}, due ${formatDate(invoice?.dueDate ?? bill.dueDate)}.` : "Such as a mobilisation advance. Say what it is for."
      }
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" disabled={!amount.trim() || (!bill && note.trim().length < 3)} loading={save.isPending} onClick={() => save.mutate()}>
            {bill ? "Record payment" : "Record receipt"}
          </Button>
        </>
      }
    >
      <div className="grid gap-x-6 gap-y-4 md:grid-cols-2">
        <Field label="Amount received">
          <Input aria-label="Amount received" inputMode="decimal" className="text-right tabular" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </Field>
        <Field label="Received on">
          <Input type="date" aria-label="Received on" value={receivedOn} max={todayIso()} onChange={(e) => setReceivedOn(e.target.value)} />
        </Field>
        <Field label="Reference" hint="Bank reference (UTR) or cheque number">
          <Input aria-label="Reference" value={reference} maxLength={invoice ? 80 : 120} onChange={(e) => setReference(e.target.value)} />
        </Field>
        <Field label="Note" hint={bill ? "Optional." : "Required."}>
          <Input aria-label="Receipt note" value={note} maxLength={invoice ? 300 : 500} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </div>
    </Modal>
  );
}

// ---------- Reversing a wrong payment ----------

/** On a payment: takes it back with a reason. A reversed payment and its reversal only say what they are. */
export function ReverseReceipt({ projectId, entry }: { projectId: string; entry: { id: string; amount: string | null; reversalOf: string | null; reversed: boolean; setOffBillId: string | null } }) {
  const { can } = useAccess();
  const qc = useQueryClient();
  const toast = useToast();
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState("");
  const reverse = useMutation({
    mutationFn: () => api.post(`/projects/${projectId}/receipts/${entry.id}/reverse`, { reason: reason.trim() }),
    onSuccess: async () => {
      toast("ok", "Payment reversed");
      await qc.invalidateQueries();
      setAsking(false);
    },
    onError: (e) => toast("error", e.message),
  });
  if (entry.reversed) return <Badge tone="neutral">Reversed</Badge>;
  // A set-off is not a payment: there is nothing to take back.
  if (entry.reversalOf || entry.setOffBillId || !can("bills", "delete")) return null;
  return (
    <>
      <Button size="sm" variant="ghost" onClick={() => setAsking(true)}>
        Reverse
      </Button>
      {asking && (
        <Modal
          open
          onClose={() => setAsking(false)}
          title="Reverse this payment"
          subtitle={`${entry.amount === null ? "" : `${formatMoney(entry.amount)}. `}For an entry recorded by mistake. It stays on record with its reversal, and what is due goes back up. A payment split between bill and tax is reversed as a whole.`}
          footer={
            <>
              <Button variant="ghost" onClick={() => setAsking(false)}>
                Cancel
              </Button>
              <Button variant="primary" disabled={reason.trim().length < 3} loading={reverse.isPending} onClick={() => reverse.mutate()}>
                Reverse payment
              </Button>
            </>
          }
        >
          <Field label="Reason">
            <Input aria-label="Reason" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />
          </Field>
        </Modal>
      )}
    </>
  );
}

// ---------- Undoing a certification ----------

/** Puts the latest certified bill back to sent, with a reason, to be certified again. */
export function UndoCertification({ projectId, billId }: { projectId: string; billId: string }) {
  const L = useLabels();
  const qc = useQueryClient();
  const toast = useToast();
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState("");
  const undo = useMutation({
    mutationFn: () => api.post(`/projects/${projectId}/bills/${billId}/reopen`, { reason: reason.trim() }),
    onSuccess: async () => {
      toast("ok", "Certification undone");
      await qc.invalidateQueries();
      setAsking(false);
    },
    onError: (e) => toast("error", e.message),
  });
  return (
    <>
      <Button variant="ghost" onClick={() => setAsking(true)}>
        Undo certification
      </Button>
      {asking && (
        <Modal
          open
          onClose={() => setAsking(false)}
          title="Undo the certification"
          subtitle={`For a certification recorded by mistake. The ${inSentence(L("running_bill"))} goes back to sent, to be certified again. Its invoice must be removed and its payments reversed first.`}
          footer={
            <>
              <Button variant="ghost" onClick={() => setAsking(false)}>
                Cancel
              </Button>
              <Button variant="primary" disabled={reason.trim().length < 3} loading={undo.isPending} onClick={() => undo.mutate()}>
                Undo certification
              </Button>
            </>
          }
        >
          <Field label="Reason">
            <Input aria-label="Reason" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />
          </Field>
        </Modal>
      )}
    </>
  );
}

// ---------- Retention received back ----------

/** Records retention paid back by the customer: one amount, spread over the bills it was held on. */
export function RetentionModal({ projectId, held, onClose }: { projectId: string; held: string; onClose: () => void }) {
  const L = useLabels();
  const qc = useQueryClient();
  const toast = useToast();
  const [amount, setAmount] = useState(held);
  const [receivedOn, setReceivedOn] = useState(todayIso());
  const [reference, setReference] = useState("");
  const save = useMutation({
    mutationFn: () => api.post(`/projects/${projectId}/retention-releases`, { amount: amount.trim(), receivedOn, reference: reference.trim() || undefined }),
    onSuccess: async () => {
      toast("ok", `${L("retention")} recorded`);
      await qc.invalidateQueries();
      onClose();
    },
    onError: (e) => toast("error", e.message),
  });
  return (
    <Modal
      open
      onClose={onClose}
      title={`${L("retention")} received`}
      subtitle={`${formatMoney(held)} is held. Enter what the ${inSentence(L("customer"))} paid back; it counts against the completion part first, oldest ${inSentence(L("running_bill"))} first.`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" disabled={!amount.trim() || !receivedOn} loading={save.isPending} onClick={() => save.mutate()}>
            Record
          </Button>
        </>
      }
    >
      <div className="grid gap-x-6 gap-y-4 md:grid-cols-2">
        <Field label="Amount received">
          <Input aria-label="Amount received" inputMode="decimal" className="text-right tabular" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </Field>
        <Field label="Received on">
          <Input type="date" aria-label="Received on" value={receivedOn} max={todayIso()} onChange={(e) => setReceivedOn(e.target.value)} />
        </Field>
        <Field label="Reference" hint="Bank reference (UTR) or cheque number">
          <Input aria-label="Reference" value={reference} maxLength={120} onChange={(e) => setReference(e.target.value)} />
        </Field>
      </div>
    </Modal>
  );
}
