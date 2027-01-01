import { useQuery } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { ConfirmButton } from "@/components/overlay";
import { Button, Card, CardBody, CardHeader, ErrorNote, Field, Input, PageLoading, Select } from "@/components/ui";
import { useAccess } from "@/features/auth/session";
import { api } from "@/lib/api";
import { formatDate } from "@/lib/format";
import { inSentence, useLabels } from "@/lib/labels";
import type { BoqRow } from "@/lib/types";
import { BoqSelect, DataTable, DetailModal, Facts, FormModal, NoteField, qty, RemoveButton, Row, rupees, StatusBadge, SubmitButton, tdRight, useAction, useBoqItems, useVendors, vendorOptionLabel } from "./order-ui";
import type { PurchaseRequest, VendorProposal } from "./types";

interface LineDraft {
  key: number;
  boqItemId: string;
  costCode: string;
  description: string;
  unit: string;
  quantity: string;
}
let keyNo = 0;
const blank = (): LineDraft => ({ key: keyNo++, boqItemId: "", costCode: "", description: "", unit: "", quantity: "" });

/** Editable lines of a purchase request: a BOQ item or a cost code, what is needed and how much. */
function RequestForm({ projectId, existing, onClose }: { projectId: string; existing?: PurchaseRequest; onClose: () => void }) {
  const L = useLabels();
  const boq = useBoqItems(projectId);
  const [name, setName] = useState(existing?.name ?? "");
  const [dueDate, setDueDate] = useState(existing?.dueDate ?? "");
  const [note, setNote] = useState(existing?.note ?? "");
  const [lines, setLines] = useState<LineDraft[]>(
    existing?.lines?.map((l) => ({ key: keyNo++, boqItemId: l.boqItemId ?? "", costCode: l.costCode ?? "", description: l.description, unit: l.unit ?? "", quantity: l.quantity })) ?? [blank()],
  );
  const set = (key: number, patch: Partial<LineDraft>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const pick = (key: number, id: string, items: BoqRow[]) => {
    const item = items.find((i) => i.id === id);
    set(key, { boqItemId: id, ...(item ? { description: item.name, unit: item.unit ?? "" } : {}) });
  };
  const items = boq.data ?? [];
  return (
    <FormModal
      title={existing ? `Edit ${existing.code}` : `New ${inSentence(L("purchase_request"))}`}
      subtitle={`What the ${inSentence(L("site_team"))} needs, before it is ordered.`}
      size="xl"
      onClose={onClose}
      save={() => {
        const body = {
          name,
          dueDate: dueDate || undefined,
          note,
          lines: lines.map((l) => ({ boqItemId: l.boqItemId || undefined, costCode: l.costCode || undefined, description: l.description, unit: l.unit || undefined, quantity: l.quantity })),
        };
        return existing ? api.put(`/projects/${projectId}/purchase-requests/${existing.id}`, body) : api.post(`/projects/${projectId}/purchase-requests`, body);
      }}
    >
      <div className="grid grid-cols-2 gap-4">
        <Field label="Name">
          <Input value={name} onChange={(e) => setName(e.target.value)} required maxLength={120} />
        </Field>
        <Field label="Needed by">
          <Input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
        </Field>
      </div>
      <div className="space-y-2">
        <p className="text-sm font-medium">Lines</p>
        {lines.map((l) => (
          <div key={l.key} className="grid grid-cols-[1.4fr_1fr_1.6fr_5rem_6rem_2rem] items-center gap-2">
            <BoqSelect items={items} value={l.boqItemId} onChange={(v) => pick(l.key, v, items)} optional />
            <Input placeholder="Cost code" value={l.costCode} onChange={(e) => set(l.key, { costCode: e.target.value })} aria-label="Cost code" />
            <Input placeholder="Description" value={l.description} onChange={(e) => set(l.key, { description: e.target.value })} required aria-label="Description" />
            <Input placeholder={L("measure_unit")} value={l.unit} onChange={(e) => set(l.key, { unit: e.target.value })} aria-label={L("measure_unit")} />
            <Input placeholder="Quantity" inputMode="decimal" value={l.quantity} onChange={(e) => set(l.key, { quantity: e.target.value })} required aria-label="Quantity" />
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

export function PurchaseRequestsTab({ projectId, openId, setOpenId }: { projectId: string; openId: string | null; setOpenId: (id: string | null) => void }) {
  const L = useLabels();
  const { can } = useAccess();
  const list = useQuery({ queryKey: ["purchase-requests", projectId], queryFn: () => api.get<PurchaseRequest[]>(`/projects/${projectId}/purchase-requests`) });
  const [form, setForm] = useState<PurchaseRequest | "new" | null>(null);
  if (list.isLoading) return <PageLoading />;
  if (list.error) return <ErrorNote error={list.error} />;
  const rows = list.data!;
  return (
    <Card>
      <CardHeader
        title={L("purchase_request", "many")}
        subtitle={`What the ${inSentence(L("site_team"))} needs, approved before anything is ordered. A ${inSentence(L("vendor_order"))} against a ${inSentence(L("purchase_request"))} cannot exceed what was approved.`}
        actions={
          can("purchase_requests", "create") && (
            <Button variant="primary" onClick={() => setForm("new")}>
              <Plus className="size-4" /> New {inSentence(L("purchase_request"))}
            </Button>
          )
        }
      />
      <CardBody className="pt-2">
        <DataTable
          head={[{ label: L("purchase_request") }, { label: "Raised" }, { label: "Needed by" }, { label: "Lines", right: true }, { label: "Estimate", right: true }, { label: "Fulfilment" }, { label: "Status" }]}
          empty={rows.length === 0 ? { title: `No ${inSentence(L("purchase_request", "many"))} yet`, body: `Raise one for what the ${inSentence(L("site_team"))} needs; ${inSentence(L("vendor_order", "many"))} are placed against approved ${inSentence(L("purchase_request", "many"))}.` } : null}
        >
          {rows.map((r) => (
            <Row key={r.id} onClick={() => setOpenId(r.id)}>
              <td className="px-4 py-3 font-medium text-brand-600">
                {r.code} <span className="text-ink">{r.name}</span>
              </td>
              <td className="px-4 py-3 text-muted">
                {formatDate(r.requestDate)}
                {r.requestedBy && <p className="text-[0.8125rem]">{r.requestedBy.name}</p>}
              </td>
              <td className="px-4 py-3 text-muted">{formatDate(r.dueDate)}</td>
              <td className={tdRight}>{r.lineCount}</td>
              <td className={tdRight}>{rupees(r.estimate)}</td>
              <td className="px-4 py-3 text-muted">{r.fulfilment?.replace(/_/g, " ") ?? "-"}</td>
              <td className="px-4 py-3">
                <StatusBadge status={r.status} />
              </td>
            </Row>
          ))}
        </DataTable>
      </CardBody>
      {openId && rows.some((r) => r.id === openId) && <RequestDetail projectId={projectId} id={openId} onClose={() => setOpenId(null)} onEdit={setForm} />}
      {form && <RequestFormLoader projectId={projectId} form={form} onClose={() => setForm(null)} />}
    </Card>
  );
}

/** The edit form needs the request's lines, which the list does not carry. */
function RequestFormLoader({ projectId, form, onClose }: { projectId: string; form: PurchaseRequest | "new"; onClose: () => void }) {
  const detail = useQuery({ queryKey: ["purchase-request", projectId, form === "new" ? null : form.id], queryFn: () => api.get<PurchaseRequest>(`/projects/${projectId}/purchase-requests/${(form as PurchaseRequest).id}`), enabled: form !== "new" });
  if (form === "new") return <RequestForm projectId={projectId} onClose={onClose} />;
  if (!detail.data) return null;
  return <RequestForm projectId={projectId} existing={detail.data} onClose={onClose} />;
}

function RequestDetail({ projectId, id, onClose, onEdit }: { projectId: string; id: string; onClose: () => void; onEdit: (r: PurchaseRequest) => void }) {
  const L = useLabels();
  const { can } = useAccess();
  const d = useQuery({ queryKey: ["purchase-request", projectId, id], queryFn: () => api.get<PurchaseRequest>(`/projects/${projectId}/purchase-requests/${id}`) });
  const cancel = useAction("Cancelled");
  if (!d.data) return null;
  const r = d.data;
  return (
    <DetailModal
      title={`${r.code} ${r.name}`}
      status={r.status}
      recordType="purchase_request"
      recordId={id}
      projectId={projectId}
      onClose={onClose}
      actions={
        <>
          {r.status === "draft" && can("purchase_requests", "delete") && <RemoveButton projectId={projectId} path="purchase-requests" id={id} onDone={onClose} />}
          {r.status === "draft" && can("purchase_requests", "edit") && (
            <Button onClick={() => onEdit(r)}>Edit</Button>
          )}
          {r.status === "approved" && can("purchase_requests", "delete") && (
            <ConfirmButton loading={cancel.isPending} onConfirm={() => cancel.mutate(() => api.post(`/projects/${projectId}/purchase-requests/${id}/cancel`, {}))}>
              Cancel {inSentence(L("purchase_request"))}
            </ConfirmButton>
          )}
          {r.status === "draft" && can("purchase_requests", "create") && <SubmitButton projectId={projectId} path="purchase-requests" id={id} />}
        </>
      }
    >
      <Facts rows={[["Raised", formatDate(r.requestDate)], ["Needed by", formatDate(r.dueDate)], ["Estimate", rupees(r.estimate)], ["Fulfilment", r.fulfilment?.replace(/_/g, " ") ?? null], ["Note", r.note]]} />
      <DataTable head={[{ label: L("boq_item") }, { label: "Description" }, { label: "Quantity", right: true }, { label: "Ordered", right: true }, { label: "Remaining", right: true }]}>
        {(r.lines ?? []).map((l) => (
          <Row key={l.id}>
            <td className="px-4 py-3">{l.itemCode ? `${l.itemCode} ${l.itemName}` : (l.costCode ?? "-")}</td>
            <td className="px-4 py-3">{l.description}</td>
            <td className={tdRight}>
              {qty(l.quantity)} {l.unit}
            </td>
            <td className={tdRight}>{qty(l.orderedQty)}</td>
            <td className={tdRight}>{qty(l.remaining)}</td>
          </Row>
        ))}
      </DataTable>
    </DetailModal>
  );
}

// ---------- Proposals from vendors ----------

function ProposalForm({ projectId, existing, onClose }: { projectId: string; existing?: VendorProposal; onClose: () => void }) {
  const L = useLabels();
  const vendors = useVendors(existing?.partyId);
  const requests = useQuery({ queryKey: ["purchase-requests", projectId], queryFn: () => api.get<PurchaseRequest[]>(`/projects/${projectId}/purchase-requests`) });
  const [partyId, setPartyId] = useState(existing?.partyId ?? "");
  const [requestId, setRequestId] = useState(existing?.requestId ?? "");
  const [title, setTitle] = useState(existing?.title ?? "");
  const [amount, setAmount] = useState(existing?.amount ?? "");
  const [gst, setGst] = useState(existing?.gstPercent ?? "18");
  const [receivedOn, setReceivedOn] = useState(existing?.receivedOn ?? new Date().toISOString().slice(0, 10));
  const [validUntil, setValidUntil] = useState(existing?.validUntil ?? "");
  const [reference, setReference] = useState(existing?.reference ?? "");
  const [note, setNote] = useState(existing?.note ?? "");
  return (
    <FormModal
      title={existing ? `Edit ${existing.code}` : `Record ${inSentence(L("vendor_proposal"))}`}
      subtitle={`An offer the ${inSentence(L("vendor"))} sent. Staff record it here; the ${inSentence(L("vendor"))} does not sign in.`}
      onClose={onClose}
      save={() => {
        const body = { partyId, purchaseRequestId: requestId || undefined, title, amount, gstPercent: gst, receivedOn, validUntil: validUntil || undefined, reference, note };
        return existing ? api.put(`/projects/${projectId}/vendor-proposals/${existing.id}`, body) : api.post(`/projects/${projectId}/vendor-proposals`, body);
      }}
    >
      <div className="grid grid-cols-2 gap-4">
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
          <Select value={requestId} onChange={(e) => setRequestId(e.target.value)}>
            <option value="">None</option>
            {(requests.data ?? []).filter((r) => r.status === "approved").map((r) => (
              <option key={r.id} value={r.id}>
                {r.code} {r.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Title" className="col-span-2">
          <Input value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={160} />
        </Field>
        <Field label="Amount, before tax">
          <Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} required />
        </Field>
        <Field label="Tax %">
          <Input inputMode="decimal" value={gst} onChange={(e) => setGst(e.target.value)} />
        </Field>
        <Field label="Received on">
          <Input type="date" value={receivedOn} onChange={(e) => setReceivedOn(e.target.value)} required />
        </Field>
        <Field label="Valid until">
          <Input type="date" value={validUntil} onChange={(e) => setValidUntil(e.target.value)} />
        </Field>
        <Field label={`${L("vendor")}'s reference`} className="col-span-2">
          <Input value={reference} onChange={(e) => setReference(e.target.value)} maxLength={80} />
        </Field>
      </div>
      <NoteField value={note} onChange={setNote} />
    </FormModal>
  );
}

export function VendorProposalsTab({ projectId, openId, setOpenId }: { projectId: string; openId: string | null; setOpenId: (id: string | null) => void }) {
  const L = useLabels();
  const { can } = useAccess();
  const list = useQuery({ queryKey: ["vendor-proposals", projectId], queryFn: () => api.get<VendorProposal[]>(`/projects/${projectId}/vendor-proposals`) });
  const [form, setForm] = useState<VendorProposal | "new" | null>(null);
  if (list.isLoading) return <PageLoading />;
  if (list.error) return <ErrorNote error={list.error} />;
  const rows = list.data!;
  const open = rows.find((r) => r.id === openId);
  return (
    <Card>
      <CardHeader
        title={L("vendor_proposal", "many")}
        subtitle={`Offers ${inSentence(L("vendor", "many"))} sent, recorded by staff and approved before a ${inSentence(L("vendor_order"))} is placed on them. ${L("vendor", "many")} do not bid here.`}
        actions={
          can("vendor_proposals", "create") && (
            <Button variant="primary" onClick={() => setForm("new")}>
              <Plus className="size-4" /> Record {inSentence(L("vendor_proposal"))}
            </Button>
          )
        }
      />
      <CardBody className="pt-2">
        <DataTable
          head={[{ label: L("vendor_proposal") }, { label: L("vendor") }, { label: L("purchase_request") }, { label: "Received" }, { label: "Valid until" }, { label: "Total", right: true }, { label: "Status" }]}
          empty={rows.length === 0 ? { title: `No ${inSentence(L("vendor_proposal", "many"))} yet` } : null}
        >
          {rows.map((r) => (
            <Row key={r.id} onClick={() => setOpenId(r.id)}>
              <td className="px-4 py-3 font-medium text-brand-600">
                {r.code} <span className="text-ink">{r.title}</span>
              </td>
              <td className="px-4 py-3">{r.vendorName}</td>
              <td className="px-4 py-3 text-muted">{r.requestCode ?? "-"}</td>
              <td className="px-4 py-3 text-muted">{formatDate(r.receivedOn)}</td>
              <td className="px-4 py-3 text-muted">{formatDate(r.validUntil)}</td>
              <td className={tdRight}>{rupees(r.total)}</td>
              <td className="px-4 py-3">
                <StatusBadge status={r.status} />
              </td>
            </Row>
          ))}
        </DataTable>
      </CardBody>
      {open && (
        <DetailModal
          title={`${open.code} ${open.title}`}
          subtitle={open.vendorName}
          status={open.status}
          recordType="vendor_proposal"
          recordId={open.id}
          projectId={projectId}
          onClose={() => setOpenId(null)}
          actions={
            open.status === "draft" && (
              <>
                {can("vendor_proposals", "delete") && <RemoveButton projectId={projectId} path="vendor-proposals" id={open.id} onDone={() => setOpenId(null)} />}
                {can("vendor_proposals", "edit") && <Button onClick={() => setForm(open)}>Edit</Button>}
                {can("vendor_proposals", "create") && <SubmitButton projectId={projectId} path="vendor-proposals" id={open.id} />}
              </>
            )
          }
        >
          <Facts rows={[["Amount", rupees(open.amount)], ["Tax %", open.gstPercent], ["Total", rupees(open.total)], ["Received", formatDate(open.receivedOn)], ["Valid until", formatDate(open.validUntil)], ["Reference", open.reference], [L("purchase_request"), open.requestCode], ["Note", open.note]]} />
        </DetailModal>
      )}
      {form && <ProposalForm projectId={projectId} existing={form === "new" ? undefined : form} onClose={() => setForm(null)} />}
    </Card>
  );
}
