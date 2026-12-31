import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { decimal } from "@pmis/shared";
import { Plus, Send, Trash2 } from "lucide-react";
import { type ReactNode, useState } from "react";
import { ConfirmButton, Modal, useToast } from "@/components/overlay";
import { Badge, Button, EmptyState, Field, Input, Select } from "@/components/ui";
import { ApprovalHistory } from "@/features/approvals/ApprovalHistory";
import { textareaClass } from "@/features/approvals/approval-ui";
import { useAccess } from "@/features/auth/session";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { formatMoney, formatQty } from "@/lib/format";
import { inSentence, useLabels } from "@/lib/labels";
import type { ApprovalRequestRow, BoqRow } from "@/lib/types";

type Tone = "neutral" | "brand" | "ok" | "warn" | "bad";
export const STATUS: Record<string, { label: string; tone: Tone }> = {
  draft: { label: "Draft", tone: "neutral" },
  submitted: { label: "Waiting for approval", tone: "brand" },
  approved: { label: "Approved", tone: "ok" },
  rejected: { label: "Rejected", tone: "bad" },
  cancelled: { label: "Cancelled", tone: "neutral" },
  sent: { label: "Sent", tone: "ok" },
  closed: { label: "Closed", tone: "neutral" },
  paid: { label: "Paid", tone: "ok" },
  accepted: { label: "Accepted", tone: "ok" },
  declined: { label: "Declined", tone: "bad" },
  issued: { label: "Issued", tone: "ok" },
  active: { label: "Active", tone: "ok" },
};
export function StatusBadge({ status }: { status: string }) {
  const L = useLabels();
  const entry = STATUS[status];
  const label = status === "submitted" ? `Waiting for ${inSentence(L("approval"))}` : (entry?.label ?? status);
  return <Badge tone={entry?.tone ?? "neutral"}>{label}</Badge>;
}

/** Money the role may not see arrives as null. */
export const rupees = (v: string | null | undefined) => (v === null || v === undefined ? "-" : formatMoney(v));
export const qty = (v: string | null | undefined) => (v === null || v === undefined ? "-" : formatQty(v));

export const th = "px-4 py-2.5 font-medium";
export const thRight = "px-4 py-2.5 text-right font-medium";
export const tdRight = "tabular whitespace-nowrap px-4 py-3 text-right";

/** A bordered table with the project's header style. */
export function DataTable({ head, children, empty }: { head: { label: string; right?: boolean }[]; children: ReactNode; empty?: { title: string; body?: string } | null }) {
  if (empty) return <EmptyState title={empty.title} body={empty.body} />;
  return (
    <div className="overflow-x-auto rounded-xl border border-line">
      <table className="w-full text-sm">
        <thead className="bg-slate-50 text-left text-[0.8125rem] text-muted">
          <tr>
            {head.map((h) => (
              <th key={h.label} className={h.right ? thRight : th}>
                {h.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

export const Row = ({ onClick, children }: { onClick?: () => void; children: ReactNode }) => (
  <tr className={cn("border-t border-line hover:bg-slate-50/60", onClick && "cursor-pointer")} onClick={onClick}>
    {children}
  </tr>
);

/**
 * The vendors and subcontractors to pick from: those whose GSTIN has no problem (a vendor with no GSTIN is fine).
 * `keepId` is the vendor a record already has, which stays in the list even when it has a problem since, so an
 * open draft still shows its vendor. Company settings, Parties lists everyone.
 */
export function useVendors(keepId?: string | null) {
  return useQuery({
    queryKey: ["parties", "vendors"],
    queryFn: async () => (await api.get<{ id: string; name: string; roles: string[]; gstProblem: string | null; gstLookupState: string | null }[]>("/parties")).filter((p) => p.roles.includes("vendor") || p.roles.includes("subcontractor")),
    select: (parties) => parties.filter((p) => !p.gstProblem || p.id === keepId),
  });
}
/**
 * What a vendor is called in a picker. A vendor whose GST details the background fetch has not got yet (pending, or
 * given up on) can still be picked, so a provider outage does not stop buying; the label says it was not checked.
 */
export const vendorOptionLabel = (v: { name: string; gstLookupState: string | null }) => (v.gstLookupState === "pending" || v.gstLookupState === "failed" ? `${v.name} (GST not checked yet)` : v.name);

export function useBoqItems(projectId: string) {
  return useQuery({ queryKey: ["boq", projectId], queryFn: () => api.get<BoqRow[]>(`/projects/${projectId}/boq`) });
}

/** Refreshes every list an order-stage change can move. */
export function useRefresh() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries();
}

/** Footer buttons of a modal form. */
export function FormButtons({ onCancel, pending, label, disabled }: { onCancel: () => void; pending: boolean; label: string; disabled?: boolean }) {
  return (
    <>
      <Button variant="ghost" onClick={onCancel}>
        Cancel
      </Button>
      <Button variant="primary" type="submit" form="doc-form" loading={pending} disabled={disabled}>
        {label}
      </Button>
    </>
  );
}

/** A create or edit form in a modal: the body posts to `path` (or puts when editing) and refreshes the lists. */
export function FormModal({
  title,
  subtitle,
  size = "lg",
  onClose,
  save,
  label = "Save",
  children,
  disabled,
}: {
  title: string;
  subtitle?: string;
  size?: "md" | "lg" | "xl";
  onClose: () => void;
  save: () => Promise<unknown>;
  label?: string;
  children: ReactNode;
  disabled?: boolean;
}) {
  const toast = useToast();
  const refresh = useRefresh();
  const run = useMutation({
    mutationFn: save,
    onSuccess: async () => {
      await refresh();
      toast("ok", "Saved");
      onClose();
    },
    onError: (e) => toast("error", e.message),
  });
  return (
    <Modal open onClose={onClose} title={title} subtitle={subtitle} size={size} footer={<FormButtons onCancel={onClose} pending={run.isPending} label={label} disabled={disabled} />}>
      <form
        id="doc-form"
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          run.mutate();
        }}
      >
        {children}
      </form>
    </Modal>
  );
}

/** One call to the API that refreshes the lists and reports in a toast. */
export function useAction(done?: string) {
  const toast = useToast();
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (call: () => Promise<unknown>) => call(),
    onSuccess: async () => {
      await refresh();
      if (done) toast("ok", done);
    },
    onError: (e) => toast("error", e.message),
  });
}

/** A modal asking for one or two values (a date and a reference) before an action. */
export function PromptModal({ title, subtitle, dateLabel, textLabel, onClose, onDone, label }: { title: string; subtitle?: string; dateLabel: string; textLabel?: string; onClose: () => void; onDone: (date: string, text: string) => Promise<unknown>; label: string }) {
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [text, setText] = useState("");
  return (
    <FormModal title={title} subtitle={subtitle} size="md" onClose={onClose} label={label} save={() => onDone(date, text)}>
      <Field label={dateLabel}>
        <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
      </Field>
      {textLabel && (
        <Field label={textLabel}>
          <Input value={text} onChange={(e) => setText(e.target.value)} maxLength={80} />
        </Field>
      )}
    </FormModal>
  );
}

/**
 * A record opened in a modal: its facts, lines, actions and approval history (ADR 0011). `recordType` is the approval
 * record type; a record that is not approved has none to show.
 */
export function DetailModal({ title, subtitle, status, recordType, recordId, projectId, onClose, actions, children }: { title: string; subtitle?: string; status: string; recordType?: string; recordId: string; projectId: string; onClose: () => void; actions?: ReactNode; children: ReactNode }) {
  const { sees } = useAccess();
  const history = useQuery({
    queryKey: ["approvals", projectId, recordType, recordId],
    queryFn: () => api.get<ApprovalRequestRow[]>(`/projects/${projectId}/approvals?recordType=${recordType}&recordId=${recordId}`),
    enabled: !!recordType,
  });
  return (
    <Modal open onClose={onClose} title={<span className="flex items-center gap-3">{title} <StatusBadge status={status} /></span>} subtitle={subtitle} size="xl" footer={<div className="flex flex-wrap justify-end gap-2">{actions}</div>}>
      <div className="space-y-6">
        {children}
        {recordType && <ApprovalHistory requests={history.data ?? []} canSeeAmount={sees("cost") || sees("contract_money")} />}
      </div>
    </Modal>
  );
}

/** Facts of a record as a definition grid. */
export function Facts({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-sm md:grid-cols-4">
      {rows
        .filter(([, v]) => v !== null && v !== undefined && v !== "")
        .map(([k, v]) => (
          <div key={k}>
            <dt className="text-[0.8125rem] text-muted">{k}</dt>
            <dd className="mt-0.5 font-medium">{v}</dd>
          </div>
        ))}
    </dl>
  );
}

/** Submit for approval, with an optional note. */
export function SubmitButton({ projectId, path, id, label }: { projectId: string; path: string; id: string; label?: string }) {
  const L = useLabels();
  const act = useAction("Submitted");
  return (
    <Button variant="primary" loading={act.isPending} onClick={() => act.mutate(() => api.post(`/projects/${projectId}/${path}/${id}/submit`, {}))}>
      <Send className="size-4" /> {label ?? `Submit for ${inSentence(L("approval"))}`}
    </Button>
  );
}

/** Cancel or delete buttons for a draft. */
export function RemoveButton({ projectId, path, id, onDone, label = "Delete draft" }: { projectId: string; path: string; id: string; onDone: () => void; label?: string }) {
  const act = useAction("Deleted");
  return (
    <ConfirmButton
      loading={act.isPending}
      confirmLabel="Yes, delete it"
      onConfirm={() =>
        act.mutate(async () => {
          await api.del(`/projects/${projectId}/${path}/${id}`);
          onDone();
        })
      }
    >
      <Trash2 className="size-4" /> {label}
    </ConfirmButton>
  );
}

/** A plain-text note field. */
export function NoteField({ value, onChange, label = "Note" }: { value: string; onChange: (v: string) => void; label?: string }) {
  return (
    <Field label={label}>
      <textarea className={textareaClass} rows={2} value={value} onChange={(e) => onChange(e.target.value)} maxLength={1000} />
    </Field>
  );
}

export const AddRow = ({ onClick, children }: { onClick: () => void; children: ReactNode }) => (
  <Button type="button" size="sm" onClick={onClick}>
    <Plus className="size-4" /> {children}
  </Button>
);

/** The project's BOQ items as options (leaf items only), by code and name. */
export function BoqSelect({ items, value, onChange, optional }: { items: BoqRow[]; value: string; onChange: (v: string) => void; optional?: boolean }) {
  const L = useLabels();
  return (
    <Select value={value} onChange={(e) => onChange(e.target.value)} aria-label={L("boq_item")}>
      <option value="">{optional ? `No ${inSentence(L("boq_item"))}` : `Choose ${inSentence(L("boq_item"))}`}</option>
      {items
        .filter((i) => i.isLeaf)
        .map((i) => (
          <option key={i.id} value={i.id}>
            {i.code} {i.name}
          </option>
        ))}
    </Select>
  );
}

export const sumMoney = (values: (string | null)[]) => decimal.sum(values.map((v) => v ?? "0"));
