import { decimal, stepsForAmount, VARIATION_REASONS, type VariationLineInput } from "@pmis/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Send } from "lucide-react";
import { type FormEvent, useState } from "react";
import { Modal, useToast } from "@/components/overlay";
import { Button, Field, Input, Select } from "@/components/ui";
import { textareaClass, useApproverText } from "@/features/approvals/approval-ui";
import { api } from "@/lib/api";
import { formatMoney, formatMoneyShort, formatQty } from "@/lib/format";
import { inSentence, useLabels } from "@/lib/labels";
import type { ApprovalRequestRow, ApprovalWorkflowRow, BoqRow, VariationDetail, VariationLine, VariationSummaryRow } from "@/lib/types";

export const VARIATION_STATUS: Record<VariationSummaryRow["status"], { label: string; tone: "neutral" | "brand" | "ok" | "warn" | "bad" }> = {
  draft: { label: "Draft", tone: "neutral" },
  submitted: { label: "Waiting for approval", tone: "brand" },
  approved: { label: "Approved", tone: "ok" },
  partly_approved: { label: "Partly approved", tone: "warn" },
  rejected: { label: "Rejected", tone: "bad" },
};

export const LINE_KIND: Record<VariationLine["kind"], string> = {
  quantity: "Quantity change",
  rate: "Rate change",
  new_item: "New item",
  cancel: "Cancel item",
};

export const reasonLabel = (key: string) => VARIATION_REASONS.find((r) => r.key === key)?.label ?? key;

/** A signed money amount: "+₹20,000" or "-₹9,200". */
export const signedMoney = (v: string | number | null) => (v === null ? "-" : `${Number(v) > 0 ? "+" : ""}${formatMoney(v)}`);
export const signedMoneyShort = (v: string | number) => `${Number(v) > 0 ? "+" : ""}${formatMoneyShort(v)}`;
const signedQty = (v: string | number) => `${Number(v) > 0 ? "+" : ""}${formatQty(v, 4)}`;

/** What a line changes, in words: "120 to 140 m3", "₹1,000 to ₹1,100 from 1 Nov 2026". Rates the role does not see arrive as null (ADR 0019) and are left out. */
export function lineChangeText(l: VariationLine, approved = false) {
  const q = approved ? (l.approvedQuantity ?? l.proposedQuantity) : l.proposedQuantity;
  const r = approved ? (l.approvedRate ?? l.proposedRate) : l.proposedRate;
  const unit = l.unit ? ` ${l.unit}` : "";
  switch (l.kind) {
    case "quantity":
      return `${signedQty(q ?? 0)}${unit}`;
    case "rate":
      return r === null ? "New rate" : `${formatMoney(r)} per ${l.unit ?? "unit"}`;
    case "new_item":
      return r === null ? `${formatQty(q, 4)}${unit}` : `${formatQty(q, 4)}${unit} at ${formatMoney(r)}`;
    case "cancel":
      return "Cancelled";
  }
}

export type LineKind = VariationLine["kind"];
export interface LineDraft {
  kind: LineKind;
  boqItemId: string;
  /** New quantity (quantity change) or the quantity (new item). */
  quantity: string;
  rate: string;
  effectiveDate: string;
  parentItemId: string;
  code: string;
  name: string;
  unit: string;
  note: string;
}

const todayIso = () => new Date().toISOString().slice(0, 10);
export const emptyLine = (kind: LineKind, over: Partial<LineDraft> = {}): LineDraft => ({
  kind,
  boqItemId: "",
  quantity: "",
  rate: "",
  effectiveDate: todayIso(),
  parentItemId: "",
  code: "",
  name: "",
  unit: "",
  note: "",
  ...over,
});

/** A number typed by the user, kept as exact decimal text (the API checks the number of decimals). */
const NUMBER = /^\d+(\.\d+)?$/;
const isNumber = (v: string) => NUMBER.test(v.trim());

/** The API payload for a line, or the reason it is not complete yet. */
export function linePayload(d: LineDraft, items: BoqRow[]): VariationLineInput | string {
  const note = d.note.trim() || undefined;
  if (d.kind === "new_item") {
    if (!d.name.trim() || !d.unit.trim() || !isNumber(d.quantity) || !isNumber(d.rate)) return "Give the new item a description, unit, quantity and rate";
    return { kind: "new_item", parentItemId: d.parentItemId || null, code: d.code.trim() || undefined, name: d.name.trim(), unit: d.unit.trim(), quantity: d.quantity.trim(), rate: d.rate.trim(), note };
  }
  const item = items.find((i) => i.id === d.boqItemId);
  if (!item) return "Choose an item";
  if (d.kind === "cancel") return { kind: "cancel", boqItemId: item.id, note };
  if (d.kind === "rate") {
    if (!isNumber(d.rate)) return "Enter the new rate";
    return { kind: "rate", boqItemId: item.id, rate: d.rate.trim(), effectiveDate: d.effectiveDate, note };
  }
  if (!isNumber(d.quantity)) return "Enter the new quantity";
  const change = decimal.sub(d.quantity.trim(), item.quantity ?? "0");
  if (decimal.cmp(change, "0") === 0) return "The new quantity is the same as the current one";
  return { kind: "quantity", boqItemId: item.id, quantityChange: change, note };
}

/** Fields of one variation line. Items that can change are confirmed leaf items; new items go under a group. */
export function LineFields({ value, onChange, items }: { value: LineDraft; onChange: (d: LineDraft) => void; items: BoqRow[] }) {
  const L = useLabels();
  const set = (k: keyof LineDraft) => (e: { target: { value: string } }) => onChange({ ...value, [k]: e.target.value });
  const confirmed = items.filter((i) => i.isLeaf && i.status === "confirmed");
  const groups = items.filter((i) => !i.isLeaf);
  const item = items.find((i) => i.id === value.boqItemId);
  return (
    <div className="grid grid-cols-2 gap-4">
      <div className="col-span-2">
        <Field label="Change">
          <Select aria-label="Change" value={value.kind} onChange={(e) => onChange(emptyLine(e.target.value as LineKind, { boqItemId: value.boqItemId }))}>
            {(Object.keys(LINE_KIND) as LineKind[]).map((k) => (
              <option key={k} value={k}>
                {LINE_KIND[k]}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      {value.kind === "new_item" ? (
        <>
          <Field label="Group" hint={`Optional. Where the new item goes in the ${L("boq")}.`}>
            <Select aria-label="Group" value={value.parentItemId} onChange={set("parentItemId")}>
              <option value="">Top level</option>
              {groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.code} {g.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Code" hint="Leave empty for the next number">
            <Input value={value.code} onChange={set("code")} />
          </Field>
          <div className="col-span-2">
            <Field label="Description">
              <Input value={value.name} onChange={set("name")} />
            </Field>
          </div>
          <Field label="Unit">
            <Input value={value.unit} onChange={set("unit")} placeholder="m3" />
          </Field>
          <Field label="Quantity">
            <Input type="number" min="0" step="any" value={value.quantity} onChange={set("quantity")} />
          </Field>
          <Field label="Rate">
            <Input type="number" min="0" step="any" value={value.rate} onChange={set("rate")} />
          </Field>
        </>
      ) : (
        <>
          <div className="col-span-2">
            <Field label={L("boq_item")}>
              <Select aria-label={L("boq_item")} value={value.boqItemId} onChange={set("boqItemId")}>
                <option value="">Choose a confirmed item</option>
                {confirmed.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.code} {i.name}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          {value.kind === "quantity" && (
            <Field label="New quantity" hint={item ? `Now ${formatQty(item.quantity, 4)} ${item.unit ?? ""}` : undefined}>
              <Input type="number" min="0" step="any" value={value.quantity} onChange={set("quantity")} />
            </Field>
          )}
          {value.kind === "rate" && (
            <>
              <Field label="New rate" hint={item?.rate ? `Now ${formatMoney(item.rate)}` : undefined}>
                <Input type="number" min="0" step="any" value={value.rate} onChange={set("rate")} />
              </Field>
              <Field label="Effective from" hint="Work from this day is valued at the new rate">
                <Input type="date" value={value.effectiveDate} onChange={set("effectiveDate")} />
              </Field>
            </>
          )}
          {value.kind === "cancel" && item && (
            <p className="col-span-2 rounded-lg bg-slate-50 px-4 py-3 text-sm text-muted">
              {item.code} leaves the contract once approved: its quantity goes to zero and it shows as Cancelled. It is never deleted.
            </p>
          )}
        </>
      )}
      <div className="col-span-2">
        <Field label="Note" hint="Optional">
          <Input value={value.note} onChange={set("note")} />
        </Field>
      </div>
    </div>
  );
}

/**
 * Raises a draft variation with its first line, from the BOQ (an edit on a confirmed item, a new item, a
 * cancellation) or from the variations list. Opens the variation afterwards.
 */
export function RaiseVariationModal({ projectId, items, initial, onClose }: { projectId: string; items: BoqRow[]; initial: LineDraft; onClose: () => void }) {
  const L = useLabels();
  const qc = useQueryClient();
  const toast = useToast();
  const navigate = useNavigate();
  const [title, setTitle] = useState("");
  const [reason, setReason] = useState<string>(VARIATION_REASONS[0].key);
  const [customerReference, setCustomerReference] = useState("");
  const [line, setLine] = useState<LineDraft>(initial);
  const payload = linePayload(line, items);
  const create = useMutation({
    mutationFn: () => api.post<VariationDetail>(`/projects/${projectId}/variations`, { title: title.trim(), reason, customerReference: customerReference.trim() || null, lines: [payload] }),
    onSuccess: async (v) => {
      toast("ok", `Draft ${inSentence(L("variation"))} ${v.code} raised`);
      await qc.invalidateQueries({ queryKey: ["variations", projectId] });
      onClose();
      await navigate({ to: "/projects/$projectId/variations/$variationId", params: { projectId, variationId: v.id } });
    },
    onError: (e) => toast("error", e.message),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (title.trim() && typeof payload !== "string") create.mutate();
  };
  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={`Raise ${inSentence(L("variation"))}`}
      subtitle={`Confirmed ${inSentence(L("boq_item", "many"))} change only through a ${inSentence(L("variation"))}. It starts as a draft; add more lines, then submit it for ${inSentence(L("approval"))}.`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={create.isPending} disabled={!title.trim() || typeof payload === "string"} title={typeof payload === "string" ? payload : undefined} onClick={submit}>
            Raise draft
          </Button>
        </>
      }
    >
      <form onSubmit={submit} className="space-y-6">
        <div className="grid grid-cols-2 gap-4">
          <div className="col-span-2">
            <Field label="Title">
              <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Extra plaster to lift lobbies" autoFocus />
            </Field>
          </div>
          <Field label="Reason">
            <Select aria-label="Reason" value={reason} onChange={(e) => setReason(e.target.value)}>
              {VARIATION_REASONS.map((r) => (
                <option key={r.key} value={r.key}>
                  {r.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={`${L("customer")} reference`} hint="Optional. Instruction letter or drawing revision.">
            <Input value={customerReference} onChange={(e) => setCustomerReference(e.target.value)} />
          </Field>
        </div>
        <div className="border-t border-line pt-5">
          <p className="mb-4 text-sm font-medium">First line</p>
          <LineFields value={line} onChange={setLine} items={items} />
        </div>
      </form>
    </Modal>
  );
}

/** Adds a line to a draft variation. */
export function AddLineModal({ projectId, variationId, items, onClose }: { projectId: string; variationId: string; items: BoqRow[]; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [line, setLine] = useState<LineDraft>(emptyLine("quantity"));
  const payload = linePayload(line, items);
  const add = useMutation({
    mutationFn: () => api.post<VariationDetail>(`/projects/${projectId}/variations/${variationId}/lines`, payload),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["variation", variationId] });
      onClose();
    },
    onError: (e) => toast("error", e.message),
  });
  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title="Add line"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={add.isPending} disabled={typeof payload === "string"} title={typeof payload === "string" ? payload : undefined} onClick={() => add.mutate()}>
            Add line
          </Button>
        </>
      }
    >
      <LineFields value={line} onChange={setLine} items={items} />
    </Modal>
  );
}

/** Submits a draft variation. Shows who will decide, from the company's workflow and the size of the change. */
export function SubmitVariationModal({ projectId, variation, canSeeAmount, onClose }: { projectId: string; variation: VariationDetail; canSeeAmount: boolean; onClose: () => void }) {
  const L = useLabels();
  const qc = useQueryClient();
  const toast = useToast();
  const approverText = useApproverText();
  const [note, setNote] = useState("");
  const workflows = useQuery({ queryKey: ["approval-workflows"], queryFn: () => api.get<ApprovalWorkflowRow[]>("/approval-workflows") });
  // The API picks the steps from the gross size of the change; the same exact sum here.
  const gross = decimal.sum(variation.lines.map((l) => decimal.abs(l.value ?? "0")));
  const steps = stepsForAmount(workflows.data?.find((w) => w.recordType === "variation")?.steps ?? [], gross);
  const submit = useMutation({
    mutationFn: () => api.post<ApprovalRequestRow>(`/projects/${projectId}/variations/${variation.id}/submit`, { note: note.trim() || undefined }),
    onSuccess: async () => {
      toast("ok", `Submitted for ${inSentence(L("approval"))}`);
      await Promise.all(["variation", "variations", "approvals", "tasks", "boq"].map((k) => qc.invalidateQueries({ queryKey: [k] })));
      onClose();
    },
    onError: (e) => toast("error", e.message),
  });
  return (
    <Modal
      open
      onClose={onClose}
      title={`Submit ${variation.code} for ${inSentence(L("approval"))}`}
      subtitle={`${variation.lines.length} ${variation.lines.length === 1 ? "line" : "lines"}${canSeeAmount ? ` changing ${formatMoneyShort(gross)} of contract value` : ""}. Nothing changes on the contract until it is approved; work may start on its lines, flagged as ahead of approval.`}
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

/** An approver records what the customer agreed for one line: a different quantity or rate, or the line rejected. */
export function ApprovedValuesModal({ projectId, variationId, line, onClose }: { projectId: string; variationId: string; line: VariationLine; onClose: () => void }) {
  const L = useLabels();
  const qc = useQueryClient();
  const toast = useToast();
  const [rejected, setRejected] = useState(line.status === "rejected");
  const [quantity, setQuantity] = useState(line.approvedQuantity ?? line.proposedQuantity ?? "");
  const [rate, setRate] = useState(line.approvedRate ?? line.proposedRate ?? "");
  const hasQty = line.kind === "quantity" || line.kind === "new_item";
  const hasRate = line.kind === "rate" || line.kind === "new_item";
  const save = useMutation({
    mutationFn: () =>
      api.patch(`/projects/${projectId}/variations/${variationId}/lines/${line.id}/decision`, {
        rejected,
        ...(hasQty && !rejected ? { approvedQuantity: quantity.trim() } : {}),
        ...(hasRate && !rejected ? { approvedRate: rate.trim() } : {}),
      }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["variation", variationId] });
      onClose();
    },
    onError: (e) => toast("error", e.message),
  });
  return (
    <Modal
      open
      onClose={onClose}
      title={`Approved values for ${line.itemCode ?? "line"}`}
      subtitle={`When the ${inSentence(L("customer"))} agreed to something other than proposed. The proposed values are kept on the line.`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>
            Save
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="size-4 accent-brand-600" checked={rejected} onChange={(e) => setRejected(e.target.checked)} />
          Reject this line; approve the others
        </label>
        {!rejected && (
          <div className="grid grid-cols-2 gap-4">
            {hasQty && (
              <Field label={line.kind === "quantity" ? "Approved change" : "Approved quantity"} hint={`Proposed ${formatQty(line.proposedQuantity, 4)}`}>
                <Input type="number" step="any" value={quantity} onChange={(e) => setQuantity(e.target.value)} />
              </Field>
            )}
            {hasRate && (
              <Field label="Approved rate" hint={line.proposedRate === null ? undefined : `Proposed ${formatMoney(line.proposedRate)}`}>
                <Input type="number" min="0" step="any" value={rate} onChange={(e) => setRate(e.target.value)} />
              </Field>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}
