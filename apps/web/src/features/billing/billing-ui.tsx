import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { decimal, formatChainage, measurementRowQuantity, paymentTerms as paymentTermsSchema } from "@pmis/shared";
import { Plus, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { Modal, useToast } from "@/components/overlay";
import { Button, Field, Input, Select } from "@/components/ui";
import { textareaClass } from "@/features/approvals/approval-ui";
import { usePhoneWidth } from "@/lib/use-phone-width";
import { api } from "@/lib/api";
import { formatDate, formatMoney, formatQty, todayIso } from "@/lib/format";
import { inSentence, useLabels } from "@/lib/labels";
import type { AllocationRow, BillStatus, BillSummary, Measurement, MeasurementRow, PaymentTerms } from "@/lib/types";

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

interface RowDraft extends MeasurementRow {
  id: number;
  mode: "dims" | "qty";
}
let rowId = 0;
const toDraft = (r: MeasurementRow): RowDraft => ({
  ...r,
  id: rowId++,
  mode: r.quantity !== undefined && [r.nos, r.length, r.breadth, r.height].every((d) => d === undefined) ? "qty" : "dims",
});
const cleanRow = (r: RowDraft): MeasurementRow => {
  const t = (v?: string) => (v === undefined || v.trim() === "" ? undefined : v.trim());
  const base = { description: t(r.description) };
  return r.mode === "qty"
    ? { ...base, quantity: t(r.quantity) }
    : {
        ...base,
        nos: t(r.nos),
        length: t(r.length),
        breadth: t(r.breadth),
        height: t(r.height),
      };
};
const rowQty = (r: RowDraft): string | null => {
  try {
    const clean = cleanRow(r);
    if (r.mode === "dims" && [clean.nos, clean.length, clean.breadth, clean.height].every((d) => d === undefined)) return null;
    if (r.mode === "qty" && clean.quantity === undefined) return null;
    return measurementRowQuantity(clean);
  } catch {
    return null;
  }
};

/**
 * Records or edits a measurement book entry: where, when, and rows of dimensions (multiplied) or quantities. A
 * deduction is a row with negative nos; a negative total is a correction and needs a note.
 */
/** The dimension columns of a measurement row, with their headings. */
const DIMENSIONS = [
  ["nos", "Nos"],
  ["length", "Length"],
  ["breadth", "Breadth"],
  ["height", "Height"],
] as const;

export function MeasurementModal({ projectId, existing, onClose, onSaved }: { projectId: string; existing?: Measurement; onClose: () => void; onSaved?: (m: Measurement) => void }) {
  const L = useLabels();
  const qc = useQueryClient();
  const toast = useToast();
  const allocations = useQuery({
    queryKey: ["allocations", projectId],
    queryFn: () => api.get<AllocationRow[]>(`/projects/${projectId}/allocations`),
  });
  const [allocationId, setAllocationId] = useState(existing?.allocationId ?? "");
  const [measuredOn, setMeasuredOn] = useState(existing?.measuredOn ?? todayIso());
  const [rows, setRows] = useState<RowDraft[]>(() => (existing?.rows.length ? existing.rows.map(toDraft) : [{ id: rowId++, mode: "dims" }]));
  const [note, setNote] = useState(existing?.note ?? "");
  const allocation = allocations.data?.find((a) => a.id === allocationId);
  const total = useMemo(() => {
    const q = rows.map(rowQty);
    return q.some((v) => v === null) ? null : decimal.sum(q as string[]);
  }, [rows]);
  const correction = total !== null && decimal.cmp(total, "0") < 0;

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
  const valid = allocationId && measuredOn && total !== null && decimal.cmp(total, "0") !== 0 && (!correction || note.trim().length >= 3);
  const unit = allocation?.unit ?? existing?.unit ?? "";
  const phone = usePhoneWidth();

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
          <Field label={`${L("boq_item")} at ${inSentence(L("location"))}`}>
            <Select aria-label="Where" value={allocationId} onChange={(e) => setAllocationId(e.target.value)}>
              <option value="">Choose the work measured</option>
              {(allocations.data ?? []).map((a) => (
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

        <div>
          <p className="mb-2 text-sm font-medium">Rows</p>
          {phone ? (
            // On a phone each row is a card: the seven columns of the table do not fit across.
            <div className="rounded-xl border border-line">
              <ul>
                {rows.map((r, i) => {
                  const q = rowQty(r);
                  return (
                    <li key={r.id} aria-label={`Row ${i + 1}`} className="space-y-2 border-b border-line p-3">
                      <div className="flex items-center gap-2">
                        <Input
                          aria-label={`Row ${i + 1} description`}
                          placeholder={i === 0 ? "For example: Wall A" : ""}
                          value={r.description ?? ""}
                          maxLength={200}
                          onChange={(e) => set(r.id, { description: e.target.value })}
                        />
                        <Select aria-label={`Row ${i + 1} entry`} className="w-36 shrink-0" value={r.mode} onChange={(e) => set(r.id, { mode: e.target.value as RowDraft["mode"] })}>
                          <option value="dims">Dimensions</option>
                          <option value="qty">Quantity</option>
                        </Select>
                        {rows.length > 1 && (
                          <Button size="sm" variant="ghost" className="shrink-0 px-2" aria-label={`Remove row ${i + 1}`} onClick={() => setRows((rs) => rs.filter((x) => x.id !== r.id))}>
                            <Trash2 className="size-4" />
                          </Button>
                        )}
                      </div>
                      {r.mode === "dims" ? (
                        <div className="grid grid-cols-4 gap-2">
                          {DIMENSIONS.map(([k, label]) => (
                            <label key={k} className="block text-[0.75rem] text-muted">
                              {label}
                              <Input
                                aria-label={`Row ${i + 1} ${k}`}
                                inputMode="decimal"
                                className="mt-1 w-full px-2 text-right tabular"
                                value={r[k] ?? ""}
                                placeholder={k === "nos" ? "1" : undefined}
                                onChange={(e) => set(r.id, { [k]: e.target.value })}
                              />
                            </label>
                          ))}
                        </div>
                      ) : (
                        <Input aria-label={`Row ${i + 1} quantity`} inputMode="decimal" className="text-right tabular" value={r.quantity ?? ""} onChange={(e) => set(r.id, { quantity: e.target.value })} />
                      )}
                      {r.mode === "dims" && (
                        <p className="flex justify-between text-sm">
                          <span className="text-muted">Quantity</span>
                          <span className={`tabular ${q !== null && decimal.cmp(q, "0") < 0 ? "text-bad" : ""}`}>{q === null ? "-" : formatQty(q, 4)}</span>
                        </p>
                      )}
                    </li>
                  );
                })}
              </ul>
              <div className="flex items-center justify-between gap-3 bg-slate-50/60 px-3 py-2.5">
                <Button size="sm" onClick={() => setRows((rs) => [...rs, { id: rowId++, mode: "dims" }])}>
                  <Plus className="size-4" /> Add a row
                </Button>
                <p className="text-sm font-semibold" aria-label="Total quantity">
                  <span className={`tabular ${correction ? "text-bad" : ""}`}>{total === null ? "-" : formatQty(total, 4)}</span> <span className="text-xs font-normal text-muted">{unit}</span>
                </p>
              </div>
            </div>
          ) : (
          <div className="overflow-x-auto rounded-xl border border-line">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-left text-[0.8125rem] text-muted">
                <tr>
                  <th className="px-3 py-2 font-medium">Description</th>
                  <th className="px-3 py-2 font-medium">Entry</th>
                  <th className="px-3 py-2 text-right font-medium">Nos</th>
                  <th className="px-3 py-2 text-right font-medium">Length</th>
                  <th className="px-3 py-2 text-right font-medium">Breadth</th>
                  <th className="px-3 py-2 text-right font-medium">Height</th>
                  <th className="px-3 py-2 text-right font-medium">Quantity</th>
                  <th className="w-0 px-2 py-2" />
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => {
                  const q = rowQty(r);
                  const dim = (k: "nos" | "length" | "breadth" | "height") => (
                    <td className="px-2 py-1.5">
                      <Input
                        aria-label={`Row ${i + 1} ${k}`}
                        inputMode="decimal"
                        className="w-20 text-right tabular"
                        value={r[k] ?? ""}
                        // An empty number counts as one; the placeholder says so where it is typed.
                        placeholder={k === "nos" && r.mode === "dims" ? "1" : undefined}
                        disabled={r.mode === "qty"}
                        onChange={(e) => set(r.id, { [k]: e.target.value })}
                      />
                    </td>
                  );
                  return (
                    <tr key={r.id} className="border-t border-line">
                      <td className="px-2 py-1.5">
                        <Input
                          aria-label={`Row ${i + 1} description`}
                          placeholder={i === 0 ? "For example: Wall A" : ""}
                          value={r.description ?? ""}
                          maxLength={200}
                          onChange={(e) => set(r.id, { description: e.target.value })}
                        />
                      </td>
                      <td className="px-2 py-1.5">
                        <Select
                          aria-label={`Row ${i + 1} entry`}
                          className="w-36"
                          value={r.mode}
                          onChange={(e) =>
                            set(r.id, {
                              mode: e.target.value as RowDraft["mode"],
                            })
                          }
                        >
                          <option value="dims">Dimensions</option>
                          <option value="qty">Quantity</option>
                        </Select>
                      </td>
                      {dim("nos")}
                      {dim("length")}
                      {dim("breadth")}
                      {dim("height")}
                      <td className="px-2 py-1.5 text-right">
                        {r.mode === "qty" ? (
                          <Input
                            aria-label={`Row ${i + 1} quantity`}
                            inputMode="decimal"
                            className="ml-auto w-24 text-right tabular"
                            value={r.quantity ?? ""}
                            onChange={(e) => set(r.id, { quantity: e.target.value })}
                          />
                        ) : (
                          <span className={`tabular ${q !== null && decimal.cmp(q, "0") < 0 ? "text-bad" : ""}`}>{q === null ? "-" : formatQty(q, 4)}</span>
                        )}
                      </td>
                      <td className="px-2 py-1.5">
                        {rows.length > 1 && (
                          <Button size="sm" variant="ghost" aria-label={`Remove row ${i + 1}`} onClick={() => setRows((rs) => rs.filter((x) => x.id !== r.id))}>
                            <Trash2 className="size-4" />
                          </Button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="border-t border-line bg-slate-50/60">
                  <td colSpan={6} className="px-3 py-2.5">
                    <Button size="sm" onClick={() => setRows((rs) => [...rs, { id: rowId++, mode: "dims" }])}>
                      <Plus className="size-4" /> Add a row
                    </Button>
                  </td>
                  <td className="px-3 py-2.5 text-right font-semibold" aria-label="Total quantity">
                    <span className={`tabular ${correction ? "text-bad" : ""}`}>{total === null ? "-" : formatQty(total, 4)}</span> <span className="text-xs font-normal text-muted">{unit}</span>
                  </td>
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
          )}
          <p className="mt-2 text-[0.8125rem] text-muted">Nos is how many identical pieces (empty counts as 1); dimensions left empty are not counted. Choose Quantity under Entry to type a total instead. A deduction, such as an opening, is a row with negative nos.</p>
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

/** Records money received against a certified bill, or (without a bill) a mobilisation advance. */
export function ReceiptModal({ projectId, bill, onClose }: { projectId: string; bill?: BillSummary; onClose: () => void }) {
  const L = useLabels();
  const qc = useQueryClient();
  const toast = useToast();
  const billName = useBillName();
  const [amount, setAmount] = useState(bill ? bill.outstanding : "");
  const [receivedOn, setReceivedOn] = useState(todayIso());
  const [reference, setReference] = useState("");
  const [note, setNote] = useState(bill ? "" : "Mobilisation advance");
  const save = useMutation({
    mutationFn: () =>
      api.post(`/projects/${projectId}/receipts`, {
        billId: bill?.id,
        amount: amount.trim(),
        receivedOn,
        reference: reference.trim() || undefined,
        note: note.trim() || undefined,
      }),
    onSuccess: async () => {
      toast("ok", `${L("receipt")} recorded`);
      await Promise.all(["bills", "bill", "receipts", "portfolio", "cash-flow"].map((k) => qc.invalidateQueries({ queryKey: [k] })));
      onClose();
    },
    onError: (e) => toast("error", e.message),
  });
  return (
    <Modal
      open
      onClose={onClose}
      title={bill ? `${L("receipt")} for ${inSentence(billName(bill))}` : `${L("receipt")} without a bill`}
      subtitle={
        bill ? `${formatMoney(bill.outstanding)} outstanding of ${formatMoney(bill.netPayable)} payable, due ${formatDate(bill.dueDate)}.` : "Such as a mobilisation advance. Say what it is for."
      }
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" disabled={!amount.trim() || (!bill && note.trim().length < 3)} loading={save.isPending} onClick={() => save.mutate()}>
            Record receipt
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
        <Field label="Note" hint={bill ? "Optional." : "Required."}>
          <Input aria-label="Receipt note" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </div>
    </Modal>
  );
}
