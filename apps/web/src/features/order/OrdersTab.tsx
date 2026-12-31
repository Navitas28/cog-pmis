import { decimal } from "@pmis/shared";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, PackageCheck, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { ConfirmButton } from "@/components/overlay";
import { Badge, Button, Card, CardBody, CardHeader, ErrorNote, Field, Input, PageLoading, ProgressBar, Select } from "@/components/ui";
import { useAccess } from "@/features/auth/session";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { formatDate, todayIso } from "@/lib/format";
import { inSentence, useLabels } from "@/lib/labels";
import type { BoqRow } from "@/lib/types";
import { BoqSelect, DataTable, DetailModal, Facts, FormModal, NoteField, qty, RemoveButton, Row, rupees, StatusBadge, SubmitButton, tdRight, useAction, useBoqItems, useVendors, vendorOptionLabel } from "./order-ui";
import type { ProgressEntry, PurchaseRequest, VendorOrder } from "./types";

interface LineDraft {
  key: number;
  requestLineId: string;
  boqItemId: string;
  costCode: string;
  description: string;
  unit: string;
  quantity: string;
  rate: string;
  gstPercent: string;
}
let keyNo = 0;
const blank = (): LineDraft => ({ key: keyNo++, requestLineId: "", boqItemId: "", costCode: "", description: "", unit: "", quantity: "", rate: "", gstPercent: "18" });

function OrderForm({ projectId, existing, onClose }: { projectId: string; existing?: VendorOrder; onClose: () => void }) {
  const L = useLabels();
  const vendors = useVendors(existing?.partyId);
  const boq = useBoqItems(projectId);
  const requests = useQuery({ queryKey: ["purchase-requests", projectId], queryFn: () => api.get<PurchaseRequest[]>(`/projects/${projectId}/purchase-requests`) });
  const [partyId, setPartyId] = useState(existing?.partyId ?? "");
  const [requestId, setRequestId] = useState(existing?.requestId ?? "");
  const [issueDate, setIssueDate] = useState(existing?.issueDate ?? todayIso());
  const [dueDate, setDueDate] = useState(existing?.dueDate ?? "");
  const [creditDays, setCreditDays] = useState(String(existing?.creditDays ?? 30));
  const [billingEntity, setBillingEntity] = useState(existing?.billingEntity ?? "");
  const [shipping, setShipping] = useState(existing?.shippingAddress ?? "");
  const [contact, setContact] = useState(existing?.contactName ?? "");
  const [note, setNote] = useState(existing?.note ?? "");
  const [lines, setLines] = useState<LineDraft[]>(
    existing?.lines?.map((l) => ({ key: keyNo++, requestLineId: l.requestLineId ?? "", boqItemId: l.boqItemId ?? "", costCode: l.costCode ?? "", description: l.description, unit: l.unit ?? "", quantity: l.quantity, rate: l.rate ?? "", gstPercent: l.gstPercent ?? "0" })) ?? [blank()],
  );
  const set = (key: number, patch: Partial<LineDraft>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const items: BoqRow[] = boq.data ?? [];

  /** Choosing a request fills the lines with what is still to be ordered on it. */
  const fromRequest = async (id: string) => {
    setRequestId(id);
    if (!id) return;
    const r = await api.get<PurchaseRequest>(`/projects/${projectId}/purchase-requests/${id}`);
    const open = (r.lines ?? []).filter((l) => decimal.cmp(l.remaining, "0") > 0);
    if (open.length)
      setLines(open.map((l) => ({ key: keyNo++, requestLineId: l.id, boqItemId: l.boqItemId ?? "", costCode: l.costCode ?? "", description: l.description, unit: l.unit ?? "", quantity: l.remaining, rate: items.find((i) => i.id === l.boqItemId)?.budgetRate ?? "", gstPercent: "18" })));
  };

  return (
    <FormModal
      title={existing ? `Edit ${existing.code}` : `New ${inSentence(L("vendor_order"))}`}
      subtitle={`An order placed with a ${inSentence(L("vendor"))}. Staff record it; the ${inSentence(L("vendor"))} does not sign in.`}
      size="xl"
      onClose={onClose}
      save={() => {
        const body = {
          partyId,
          issueDate,
          dueDate: dueDate || undefined,
          purchaseRequestId: requestId || undefined,
          creditDays: Number(creditDays),
          billingEntity,
          shippingAddress: shipping,
          contactName: contact,
          note,
          lines: lines.map((l) => ({
            requestLineId: l.requestLineId || undefined,
            boqItemId: l.boqItemId || undefined,
            costCode: l.costCode || undefined,
            description: l.description,
            unit: l.unit || undefined,
            quantity: l.quantity,
            rate: l.rate,
            gstPercent: l.gstPercent,
          })),
        };
        return existing ? api.put(`/projects/${projectId}/vendor-orders/${existing.id}`, body) : api.post(`/projects/${projectId}/vendor-orders`, body);
      }}
    >
      <div className="grid grid-cols-3 gap-4">
        <Field label={L("vendor")}>
          <Select value={partyId} onChange={(e) => setPartyId(e.target.value)} required>
            <option value="">Choose {inSentence(L("vendor"))}</option>
            {(vendors.data ?? []).map((v) => (
              <option key={v.id} value={v.id}>
                {vendorOptionLabel(v)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={`Against ${inSentence(L("purchase_request"))}`}>
          <Select value={requestId} onChange={(e) => void fromRequest(e.target.value)}>
            <option value="">None</option>
            {(requests.data ?? []).filter((r) => r.status === "approved").map((r) => (
              <option key={r.id} value={r.id}>
                {r.code} {r.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Issue date">
          <Input type="date" value={issueDate} onChange={(e) => setIssueDate(e.target.value)} required />
        </Field>
        <Field label="Delivery due">
          <Input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
        </Field>
        <Field label="Credit days">
          <Input inputMode="numeric" value={creditDays} onChange={(e) => setCreditDays(e.target.value)} />
        </Field>
        <Field label="Contact person">
          <Input value={contact} onChange={(e) => setContact(e.target.value)} maxLength={120} />
        </Field>
        <Field label="Billing entity">
          <Input value={billingEntity} onChange={(e) => setBillingEntity(e.target.value)} maxLength={160} />
        </Field>
        <Field label="Shipping address" className="col-span-2">
          <Input value={shipping} onChange={(e) => setShipping(e.target.value)} maxLength={300} />
        </Field>
      </div>
      <div className="space-y-2">
        <p className="text-sm font-medium">Lines</p>
        {lines.map((l) => (
          <div key={l.key} className="grid grid-cols-[1.3fr_0.8fr_1.4fr_4rem_5.5rem_5.5rem_4.5rem_2rem] items-center gap-2">
            <BoqSelect
              items={items}
              value={l.boqItemId}
              optional
              onChange={(v) => {
                const item = items.find((i) => i.id === v);
                set(l.key, { boqItemId: v, ...(item && !l.description ? { description: item.name, unit: item.unit ?? "" } : {}) });
              }}
            />
            <Input placeholder="Cost code" value={l.costCode} onChange={(e) => set(l.key, { costCode: e.target.value })} aria-label="Cost code" />
            <Input placeholder="Description" value={l.description} onChange={(e) => set(l.key, { description: e.target.value })} required aria-label="Description" />
            <Input placeholder={L("measure_unit")} value={l.unit} onChange={(e) => set(l.key, { unit: e.target.value })} aria-label={L("measure_unit")} />
            <Input placeholder="Qty" inputMode="decimal" value={l.quantity} onChange={(e) => set(l.key, { quantity: e.target.value })} required aria-label="Quantity" />
            <Input placeholder="Rate" inputMode="decimal" value={l.rate} onChange={(e) => set(l.key, { rate: e.target.value })} required aria-label="Rate" />
            <Input placeholder="Tax %" inputMode="decimal" value={l.gstPercent} onChange={(e) => set(l.key, { gstPercent: e.target.value })} aria-label="Tax percent" />
            <button type="button" aria-label="Remove line" className="text-muted hover:text-bad" disabled={lines.length === 1} onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}>
              <Trash2 className="size-4" />
            </button>
          </div>
        ))}
        <Button type="button" size="sm" onClick={() => setLines((ls) => [...ls, blank()])}>
          <Plus className="size-4" /> Add line
        </Button>
      </div>
      <NoteField value={note} onChange={setNote} />
    </FormModal>
  );
}

/** Goods received or work executed at one order line (domain model 14). Entries are added, never overwritten. */
function ProgressForm({ projectId, order, onClose }: { projectId: string; order: VendorOrder; onClose: () => void }) {
  const [lineId, setLineId] = useState(order.lines?.[0]?.id ?? "");
  const [kind, setKind] = useState<"received" | "executed">("received");
  const [quantity, setQuantity] = useState("");
  const [recordedOn, setRecordedOn] = useState(todayIso());
  const [note, setNote] = useState("");
  return (
    <FormModal title={`Record on ${order.code}`} subtitle="Goods received or work executed. Each entry is kept." size="md" onClose={onClose} save={() => api.post(`/projects/${projectId}/vendor-orders/${order.id}/progress`, { lineId, kind, quantity, recordedOn, note })}>
      <Field label="Line">
        <Select value={lineId} onChange={(e) => setLineId(e.target.value)}>
          {(order.lines ?? []).map((l) => (
            <option key={l.id} value={l.id}>
              {l.description}
            </option>
          ))}
        </Select>
      </Field>
      <div className="grid grid-cols-3 gap-4">
        <Field label="What happened">
          <Select value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
            <option value="received">Goods received</option>
            <option value="executed">Work executed</option>
          </Select>
        </Field>
        <Field label="Quantity">
          <Input inputMode="decimal" value={quantity} onChange={(e) => setQuantity(e.target.value)} required />
        </Field>
        <Field label="On">
          <Input type="date" value={recordedOn} max={todayIso()} onChange={(e) => setRecordedOn(e.target.value)} required />
        </Field>
      </div>
      <NoteField value={note} onChange={setNote} />
    </FormModal>
  );
}

export function VendorOrdersTab({ projectId, openId, setOpenId }: { projectId: string; openId: string | null; setOpenId: (id: string | null) => void }) {
  const L = useLabels();
  const { can } = useAccess();
  const list = useQuery({ queryKey: ["vendor-orders", projectId], queryFn: () => api.get<VendorOrder[]>(`/projects/${projectId}/vendor-orders`) });
  const [form, setForm] = useState<VendorOrder | "new" | null>(null);
  if (list.isLoading) return <PageLoading />;
  if (list.error) return <ErrorNote error={list.error} />;
  const rows = list.data!;
  return (
    <Card>
      <CardHeader
        title={L("vendor_order", "many")}
        subtitle={`${L("vendor_order", "many")} placed with ${inSentence(L("vendor", "many"))}, approved before they are sent. ${L("vendor_invoice", "many")} and ${inSentence(L("vendor_payment", "many"))} are made against them.`}
        actions={
          can("vendor_orders", "create") && (
            <Button variant="primary" onClick={() => setForm("new")}>
              <Plus className="size-4" /> New {inSentence(L("vendor_order"))}
            </Button>
          )
        }
      />
      <CardBody className="pt-2">
        <DataTable
          head={[{ label: L("vendor_order") }, { label: L("vendor") }, { label: "Issued" }, { label: "Due" }, { label: "Total", right: true }, { label: "Invoiced", right: true }, { label: "Paid", right: true }, { label: L("progress") }, { label: "Status" }]}
          empty={rows.length === 0 ? { title: `No ${inSentence(L("vendor_order", "many"))} yet`, body: `Place one against an approved ${inSentence(L("purchase_request"))} or directly.` } : null}
        >
          {rows.map((o) => (
            <Row key={o.id} onClick={() => setOpenId(o.id)}>
              <td className="px-4 py-3 font-medium text-brand-600">{o.code}</td>
              <td className="px-4 py-3">{o.vendorName}</td>
              <td className="px-4 py-3 text-muted">{formatDate(o.issueDate)}</td>
              <td className={cn("px-4 py-3", o.delayDays > 0 ? "font-medium text-bad" : "text-muted")}>
                {formatDate(o.dueDate)}
                {o.delayDays > 0 && <p className="text-[0.8125rem] font-normal">{o.delayDays} days late</p>}
              </td>
              <td className={tdRight}>{rupees(o.total)}</td>
              <td className={tdRight}>{rupees(o.invoiced)}</td>
              <td className={tdRight}>{rupees(o.paid)}</td>
              <td className="w-32 px-4 py-3">
                <ProgressBar value={o.progress} />
              </td>
              <td className="px-4 py-3">
                <StatusBadge status={o.status} />
              </td>
            </Row>
          ))}
        </DataTable>
      </CardBody>
      {openId && rows.some((r) => r.id === openId) && <OrderDetail projectId={projectId} id={openId} onClose={() => setOpenId(null)} onEdit={setForm} />}
      {form === "new" && <OrderForm projectId={projectId} onClose={() => setForm(null)} />}
      {form && form !== "new" && <OrderEditLoader projectId={projectId} id={form.id} onClose={() => setForm(null)} />}
    </Card>
  );
}

function OrderEditLoader({ projectId, id, onClose }: { projectId: string; id: string; onClose: () => void }) {
  const d = useQuery({ queryKey: ["vendor-order", projectId, id], queryFn: () => api.get<VendorOrder>(`/projects/${projectId}/vendor-orders/${id}`) });
  return d.data ? <OrderForm projectId={projectId} existing={d.data} onClose={onClose} /> : null;
}

function OrderDetail({ projectId, id, onClose, onEdit }: { projectId: string; id: string; onClose: () => void; onEdit: (o: VendorOrder) => void }) {
  const L = useLabels();
  const { can } = useAccess();
  const d = useQuery({ queryKey: ["vendor-order", projectId, id], queryFn: () => api.get<VendorOrder>(`/projects/${projectId}/vendor-orders/${id}`) });
  const history = useQuery({ queryKey: ["vendor-order-progress", projectId, id], queryFn: () => api.get<ProgressEntry[]>(`/projects/${projectId}/vendor-orders/${id}/progress`) });
  const act = useAction();
  const [recording, setRecording] = useState(false);
  if (!d.data) return null;
  const o = d.data;
  const post = (action: string) => act.mutate(() => api.post(`/projects/${projectId}/vendor-orders/${id}/${action}`, {}));
  const flagged = (o.lines ?? []).some((l) => l.overBudgetRate || l.overBudgetQuantity);
  return (
    <DetailModal
      title={o.code}
      subtitle={o.vendorName}
      status={o.status}
      recordType="vendor_order"
      recordId={id}
      projectId={projectId}
      onClose={onClose}
      actions={
        <>
          {o.status === "draft" && can("vendor_orders", "delete") && <RemoveButton projectId={projectId} path="vendor-orders" id={id} onDone={onClose} />}
          {o.status === "draft" && can("vendor_orders", "edit") && <Button onClick={() => onEdit(o)}>Edit</Button>}
          {o.status === "draft" && can("vendor_orders", "create") && <SubmitButton projectId={projectId} path="vendor-orders" id={id} />}
          {(o.status === "approved" || o.status === "sent") && can("vendor_orders", "edit") && (
            <Button variant="ghost" loading={act.isPending} onClick={() => post("revise")}>
              Revise
            </Button>
          )}
          {(o.status === "draft" || o.status === "approved" || o.status === "sent") && can("vendor_orders", "delete") && o.status !== "draft" && (
            <ConfirmButton loading={act.isPending} onConfirm={() => post("cancel")}>
              Cancel {inSentence(L("vendor_order"))}
            </ConfirmButton>
          )}
          {o.status === "sent" && can("vendor_orders", "edit") && (
            <>
              <Button onClick={() => setRecording(true)}>
                <PackageCheck className="size-4" /> Record receipt or work
              </Button>
              <Button loading={act.isPending} onClick={() => post("close")}>
                Close {inSentence(L("vendor_order"))}
              </Button>
            </>
          )}
          {o.status === "approved" && can("vendor_orders", "edit") && (
            <Button variant="primary" loading={act.isPending} onClick={() => post("send")}>
              Mark as sent to {inSentence(L("vendor"))}
            </Button>
          )}
        </>
      }
    >
      <Facts
        rows={[
          ["Issued", formatDate(o.issueDate)],
          ["Delivery due", formatDate(o.dueDate)],
          ["Credit days", String(o.creditDays)],
          [L("purchase_request"), o.requestCode],
          ["Contact", o.contactName],
          ["Billing entity", o.billingEntity],
          ["Shipping", o.shippingAddress],
          ["Amount", rupees(o.amount)],
          ["Tax", rupees(o.gst)],
          ["Total", rupees(o.total)],
          ["Invoiced", rupees(o.invoiced)],
          ["Paid", rupees(o.paid)],
        ]}
      />
      {flagged && (
        <p role="status" className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <AlertTriangle className="size-4 shrink-0" /> Some lines are above the {inSentence(L("boq_item"))}'s budget rate or total budget quantity. The approver sees this; it does not block the {inSentence(L("vendor_order"))}.
        </p>
      )}
      <DataTable head={[{ label: "Line" }, { label: "Quantity", right: true }, { label: "Rate", right: true }, { label: "Tax %", right: true }, { label: "Total", right: true }, { label: "Received", right: true }, { label: "Executed", right: true }, { label: "Invoiced", right: true }]}>
        {(o.lines ?? []).map((l) => (
          <Row key={l.id}>
            <td className="px-4 py-3">
              {l.description}
              {(l.overBudgetRate || l.overBudgetQuantity) && (
                <Badge tone="warn" className="ml-2">
                  {l.overBudgetRate ? "Rate over budget" : "Quantity over budget"}
                </Badge>
              )}
              <p className="text-[0.8125rem] text-muted">{l.itemCode ? `${l.itemCode} ${l.itemName}` : l.costCode}</p>
            </td>
            <td className={tdRight}>
              {qty(l.quantity)} {l.unit}
            </td>
            <td className={tdRight}>{rupees(l.rate)}</td>
            <td className={tdRight}>{l.gstPercent ?? "-"}</td>
            <td className={tdRight}>{rupees(l.total)}</td>
            <td className={tdRight}>{qty(l.receivedQty)}</td>
            <td className={tdRight}>{qty(l.executed)}</td>
            <td className={tdRight}>{qty(l.invoicedQty)}</td>
          </Row>
        ))}
      </DataTable>
      {(history.data ?? []).length > 0 && (
        <div>
          <p className="mb-2 text-sm font-medium">Received and executed</p>
          <DataTable head={[{ label: "Date" }, { label: "Line" }, { label: "What" }, { label: "Quantity", right: true }, { label: "By" }]}>
            {history.data!.map((h) => (
              <Row key={h.id}>
                <td className="px-4 py-3 text-muted">{formatDate(h.recordedOn)}</td>
                <td className="px-4 py-3">{h.lineDescription}</td>
                <td className="px-4 py-3">{h.kind === "received" ? "Goods received" : "Work executed"}</td>
                <td className={tdRight}>{qty(h.quantity)}</td>
                <td className="px-4 py-3 text-muted">{h.recordedBy ?? "-"}</td>
              </Row>
            ))}
          </DataTable>
        </div>
      )}
      {recording && <ProgressForm projectId={projectId} order={o} onClose={() => setRecording(false)} />}
    </DetailModal>
  );
}
