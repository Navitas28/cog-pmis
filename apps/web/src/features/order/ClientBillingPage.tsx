import { useQuery } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { Page } from "@/components/Page";
import { Badge, Button, Card, CardBody, CardHeader, ErrorNote, Field, HiddenForRole, Input, PageLoading, Segmented, Select } from "@/components/ui";
import { useAccess } from "@/features/auth/session";
import { useProjectId } from "@/features/project/useProject";
import { api } from "@/lib/api";
import { formatDate, todayIso } from "@/lib/format";
import { inSentence, useLabels } from "@/lib/labels";
import { BoqSelect, DataTable, DetailModal, Facts, FormModal, NoteField, PromptModal, qty, RemoveButton, Row, rupees, StatusBadge, SubmitButton, tdRight, useAction, useBoqItems } from "./order-ui";
import type { ClientInvoice, ClientOrder, ClientPayment, ClientProposal, InvoiceableBill } from "./types";

export const CLIENT_TABS = ["proposals", "orders", "invoices", "payments"] as const;
export type ClientTab = (typeof CLIENT_TABS)[number];
export interface ClientSearch {
  tab?: ClientTab;
  open?: string;
  thread?: string;
}
export const validateClientSearch = (s: Record<string, unknown>): ClientSearch => ({
  tab: CLIENT_TABS.find((t) => t === s.tab),
  open: typeof s.open === "string" ? s.open : undefined,
  thread: typeof s.thread === "string" ? s.thread : undefined,
});

type Open = { openId: string | null; setOpenId: (id: string | null) => void };

// ---------- Proposals for the client ----------

interface LineDraft {
  key: number;
  boqItemId: string;
  quantity: string;
  rate: string;
  gstPercent: string;
}
let keyNo = 0;

function ProposalForm({ projectId, existing, onClose }: { projectId: string; existing?: ClientProposal; onClose: () => void }) {
  const boq = useBoqItems(projectId);
  const [title, setTitle] = useState(existing?.title ?? "");
  const [validUntil, setValidUntil] = useState(existing?.validUntil ?? "");
  const [note, setNote] = useState(existing?.note ?? "");
  const [lines, setLines] = useState<LineDraft[]>(existing?.lines?.map((l) => ({ key: keyNo++, boqItemId: l.boqItemId, quantity: l.quantity, rate: l.rate ?? "", gstPercent: l.gstPercent ?? "18" })) ?? [{ key: keyNo++, boqItemId: "", quantity: "", rate: "", gstPercent: "18" }]);
  const set = (key: number, patch: Partial<LineDraft>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const items = boq.data ?? [];
  return (
    <FormModal
      title={existing ? `Edit ${existing.code}` : "New proposal for the client"}
      subtitle="A priced offer of BOQ items, approved inside the company before it is sent."
      size="xl"
      onClose={onClose}
      save={() => {
        const body = { title, validUntil: validUntil || undefined, note, lines: lines.map((l) => ({ boqItemId: l.boqItemId, quantity: l.quantity, rate: l.rate, gstPercent: l.gstPercent })) };
        return existing ? api.put(`/projects/${projectId}/client-proposals/${existing.id}`, body) : api.post(`/projects/${projectId}/client-proposals`, body);
      }}
    >
      <div className="grid grid-cols-2 gap-4">
        <Field label="Title">
          <Input value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={160} />
        </Field>
        <Field label="Valid until">
          <Input type="date" value={validUntil} onChange={(e) => setValidUntil(e.target.value)} />
        </Field>
      </div>
      <div className="space-y-2">
        <p className="text-sm font-medium">Lines</p>
        {lines.map((l) => (
          <div key={l.key} className="grid grid-cols-[2fr_6rem_6rem_5rem_2rem] items-center gap-2">
            <BoqSelect items={items} value={l.boqItemId} onChange={(v) => set(l.key, { boqItemId: v, rate: l.rate || (items.find((i) => i.id === v)?.rate ?? "") })} />
            <Input placeholder="Qty" inputMode="decimal" value={l.quantity} onChange={(e) => set(l.key, { quantity: e.target.value })} required aria-label="Quantity" />
            <Input placeholder="Rate" inputMode="decimal" value={l.rate} onChange={(e) => set(l.key, { rate: e.target.value })} required aria-label="Rate" />
            <Input placeholder="Tax %" inputMode="decimal" value={l.gstPercent} onChange={(e) => set(l.key, { gstPercent: e.target.value })} aria-label="Tax percent" />
            <button type="button" aria-label="Remove line" className="text-muted hover:text-bad" disabled={lines.length === 1} onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}>
              <Trash2 className="size-4" />
            </button>
          </div>
        ))}
        <Button type="button" size="sm" onClick={() => setLines((ls) => [...ls, { key: keyNo++, boqItemId: "", quantity: "", rate: "", gstPercent: "18" }])}>
          <Plus className="size-4" /> Add line
        </Button>
      </div>
      <NoteField value={note} onChange={setNote} />
    </FormModal>
  );
}

function DecisionForm({ projectId, proposal, onClose }: { projectId: string; proposal: ClientProposal; onClose: () => void }) {
  const [decision, setDecision] = useState<"accepted" | "declined">("accepted");
  const [decidedOn, setDecidedOn] = useState(todayIso());
  const [note, setNote] = useState("");
  return (
    <FormModal title={`Customer's decision on ${proposal.code}`} subtitle="Record what the customer told you, and when." size="md" onClose={onClose} label="Record decision" save={() => api.post(`/projects/${projectId}/client-proposals/${proposal.id}/decision`, { decision, decidedOn, note })}>
      <div className="grid grid-cols-2 gap-4">
        <Field label="Decision">
          <Select value={decision} onChange={(e) => setDecision(e.target.value as typeof decision)}>
            <option value="accepted">Accepted</option>
            <option value="declined">Declined</option>
          </Select>
        </Field>
        <Field label="On">
          <Input type="date" value={decidedOn} max={todayIso()} onChange={(e) => setDecidedOn(e.target.value)} required />
        </Field>
      </div>
      <NoteField value={note} onChange={setNote} />
    </FormModal>
  );
}

function ProposalsTab({ projectId, openId, setOpenId }: { projectId: string } & Open) {
  const L = useLabels();
  const { can } = useAccess();
  const list = useQuery({ queryKey: ["client-proposals", projectId], queryFn: () => api.get<ClientProposal[]>(`/projects/${projectId}/client-proposals`) });
  const detail = useQuery({ queryKey: ["client-proposal", projectId, openId], queryFn: () => api.get<ClientProposal>(`/projects/${projectId}/client-proposals/${openId}`), enabled: !!openId });
  const [form, setForm] = useState<ClientProposal | "new" | null>(null);
  const [sending, setSending] = useState<ClientProposal | null>(null);
  const [deciding, setDeciding] = useState<ClientProposal | null>(null);
  if (list.isLoading) return <PageLoading />;
  if (list.error) return <ErrorNote error={list.error} />;
  const rows = list.data!;
  const p = detail.data;
  return (
    <Card>
      <CardHeader
        title={L("client_proposal", "many")}
        subtitle={`Priced offers to the ${inSentence(L("customer"))}: approved inside the company, sent, then the customer's decision recorded.`}
        actions={
          can("client_proposals", "create") && (
            <Button variant="primary" onClick={() => setForm("new")}>
              <Plus className="size-4" /> New proposal
            </Button>
          )
        }
      />
      <CardBody className="pt-2">
        <DataTable
          head={[{ label: "Proposal" }, { label: "Valid until" }, { label: "Sent" }, { label: "Lines", right: true }, { label: "Total", right: true }, { label: "Status" }]}
          empty={rows.length === 0 ? { title: "No proposals yet" } : null}
        >
          {rows.map((r) => (
            <Row key={r.id} onClick={() => setOpenId(r.id)}>
              <td className="px-4 py-3 font-medium text-brand-600">
                {r.code} <span className="text-ink">{r.title}</span>
              </td>
              <td className="px-4 py-3 text-muted">{formatDate(r.validUntil)}</td>
              <td className="px-4 py-3 text-muted">{formatDate(r.sentOn)}</td>
              <td className={tdRight}>{r.lineCount}</td>
              <td className={tdRight}>{rupees(r.total)}</td>
              <td className="px-4 py-3">
                <StatusBadge status={r.status} />
              </td>
            </Row>
          ))}
        </DataTable>
      </CardBody>
      {openId && p && (
        <DetailModal
          title={`${p.code} ${p.title}`}
          status={p.status}
          recordType="client_proposal"
          recordId={p.id}
          projectId={projectId}
          onClose={() => setOpenId(null)}
          actions={
            <>
              {p.status === "draft" && can("client_proposals", "delete") && <RemoveButton projectId={projectId} path="client-proposals" id={p.id} onDone={() => setOpenId(null)} />}
              {p.status === "draft" && can("client_proposals", "edit") && <Button onClick={() => setForm(p)}>Edit</Button>}
              {p.status === "draft" && can("client_proposals", "create") && <SubmitButton projectId={projectId} path="client-proposals" id={p.id} />}
              {p.status === "approved" && can("client_proposals", "edit") && (
                <Button variant="primary" onClick={() => setSending(p)}>
                  Mark as sent
                </Button>
              )}
              {p.status === "sent" && can("client_proposals", "edit") && (
                <Button variant="primary" onClick={() => setDeciding(p)}>
                  Record customer's decision
                </Button>
              )}
            </>
          }
        >
          <Facts rows={[["Valid until", formatDate(p.validUntil)], ["Sent", formatDate(p.sentOn)], ["Decided", formatDate(p.decidedOn)], ["Amount", rupees(p.amount)], ["Tax", rupees(p.gst)], ["Total", rupees(p.total)], ["Decision note", p.decisionNote], ["Note", p.note]]} />
          <DataTable head={[{ label: "Item" }, { label: "Quantity", right: true }, { label: "Rate", right: true }, { label: "Tax %", right: true }, { label: "Total", right: true }]}>
            {(p.lines ?? []).map((l) => (
              <Row key={l.id}>
                <td className="px-4 py-3">
                  {l.itemCode} {l.itemName}
                </td>
                <td className={tdRight}>
                  {qty(l.quantity)} {l.unit}
                </td>
                <td className={tdRight}>{rupees(l.rate)}</td>
                <td className={tdRight}>{l.gstPercent ?? "-"}</td>
                <td className={tdRight}>{rupees(l.total)}</td>
              </Row>
            ))}
          </DataTable>
        </DetailModal>
      )}
      {form === "new" && <ProposalForm projectId={projectId} onClose={() => setForm(null)} />}
      {form && form !== "new" && <ProposalForm projectId={projectId} existing={form} onClose={() => setForm(null)} />}
      {sending && <PromptModal title={`Mark ${sending.code} as sent`} subtitle="The proposal went to the customer outside the system; record the day." dateLabel="Sent on" label="Mark as sent" onClose={() => setSending(null)} onDone={(sentOn) => api.post(`/projects/${projectId}/client-proposals/${sending.id}/send`, { sentOn })} />}
      {deciding && <DecisionForm projectId={projectId} proposal={deciding} onClose={() => setDeciding(null)} />}
    </Card>
  );
}

// ---------- Client orders ----------

function OrderForm({ projectId, existing, onClose }: { projectId: string; existing?: ClientOrder; onClose: () => void }) {
  const proposals = useQuery({ queryKey: ["client-proposals", projectId], queryFn: () => api.get<ClientProposal[]>(`/projects/${projectId}/client-proposals`) });
  const [proposalId, setProposalId] = useState(existing?.proposalId ?? "");
  const [reference, setReference] = useState(existing?.reference ?? "");
  const [orderDate, setOrderDate] = useState(existing?.orderDate ?? todayIso());
  const [amount, setAmount] = useState(existing?.amount ?? "");
  const [note, setNote] = useState(existing?.note ?? "");
  return (
    <FormModal
      title={existing ? `Edit ${existing.code}` : "Record the customer's order"}
      subtitle="The work order or purchase order the customer placed."
      size="md"
      onClose={onClose}
      save={() => {
        const body = { proposalId: proposalId || undefined, reference, orderDate, amount, note };
        return existing ? api.put(`/projects/${projectId}/client-orders/${existing.id}`, body) : api.post(`/projects/${projectId}/client-orders`, body);
      }}
    >
      <Field label="Proposal it comes from" hint="Only accepted proposals">
        <Select
          value={proposalId}
          disabled={!!existing}
          onChange={(e) => {
            setProposalId(e.target.value);
            const p = (proposals.data ?? []).find((x) => x.id === e.target.value);
            if (p && !amount) setAmount(p.amount ?? "");
          }}
        >
          <option value="">None</option>
          {(proposals.data ?? []).filter((p) => p.status === "accepted").map((p) => (
            <option key={p.id} value={p.id}>
              {p.code} {p.title}
            </option>
          ))}
        </Select>
      </Field>
      <div className="grid grid-cols-2 gap-4">
        <Field label="Customer's order number">
          <Input value={reference} onChange={(e) => setReference(e.target.value)} required maxLength={80} />
        </Field>
        <Field label="Order date">
          <Input type="date" value={orderDate} max={todayIso()} onChange={(e) => setOrderDate(e.target.value)} required />
        </Field>
        <Field label="Value, before tax">
          <Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} required />
        </Field>
      </div>
      <NoteField value={note} onChange={setNote} />
    </FormModal>
  );
}

function OrdersTab({ projectId }: { projectId: string }) {
  const L = useLabels();
  const { can } = useAccess();
  const list = useQuery({ queryKey: ["client-orders", projectId], queryFn: () => api.get<ClientOrder[]>(`/projects/${projectId}/client-orders`) });
  const [form, setForm] = useState<ClientOrder | "new" | null>(null);
  const act = useAction();
  if (list.isLoading) return <PageLoading />;
  if (list.error) return <ErrorNote error={list.error} />;
  const rows = list.data!;
  return (
    <Card>
      <CardHeader
        title={L("client_order", "many")}
        subtitle="Orders the customer placed. Invoices count against an order's value."
        actions={
          can("client_orders", "create") && (
            <Button variant="primary" onClick={() => setForm("new")}>
              <Plus className="size-4" /> Record order
            </Button>
          )
        }
      />
      <CardBody className="pt-2">
        <DataTable
          head={[{ label: "Order" }, { label: "Customer's number" }, { label: "Dated" }, { label: "Value", right: true }, { label: "Invoiced", right: true }, { label: "Balance", right: true }, { label: "Status" }, { label: "" }]}
          empty={rows.length === 0 ? { title: "No client orders yet" } : null}
        >
          {rows.map((o) => (
            <Row key={o.id}>
              <td className="px-4 py-3 font-medium">
                {o.code} {o.proposalCode && <span className="font-normal text-muted">from {o.proposalCode}</span>}
              </td>
              <td className="px-4 py-3">{o.reference}</td>
              <td className="px-4 py-3 text-muted">{formatDate(o.orderDate)}</td>
              <td className={tdRight}>{rupees(o.amount)}</td>
              <td className={tdRight}>{rupees(o.billed)}</td>
              <td className={tdRight}>{rupees(o.balance)}</td>
              <td className="px-4 py-3">
                <StatusBadge status={o.status} />
              </td>
              <td className="whitespace-nowrap px-4 py-3 text-right">
                {o.status === "active" && can("client_orders", "edit") && (
                  <>
                    <Button size="sm" variant="ghost" onClick={() => setForm(o)}>
                      Edit
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => act.mutate(() => api.post(`/projects/${projectId}/client-orders/${o.id}/close`, {}))}>
                      Close
                    </Button>
                  </>
                )}
                {o.status === "active" && can("client_orders", "delete") && (
                  <Button size="sm" variant="ghost" onClick={() => act.mutate(() => api.post(`/projects/${projectId}/client-orders/${o.id}/cancel`, {}))}>
                    Cancel
                  </Button>
                )}
              </td>
            </Row>
          ))}
        </DataTable>
      </CardBody>
      {form && <OrderForm projectId={projectId} existing={form === "new" ? undefined : form} onClose={() => setForm(null)} />}
    </Card>
  );
}

// ---------- Client invoices ----------

function InvoiceForm({ projectId, existing, onClose }: { projectId: string; existing?: ClientInvoice; onClose: () => void }) {
  const bills = useQuery({ queryKey: ["invoiceable-bills", projectId], queryFn: () => api.get<InvoiceableBill[]>(`/projects/${projectId}/client-invoices/invoiceable-bills`) });
  const orders = useQuery({ queryKey: ["client-orders", projectId], queryFn: () => api.get<ClientOrder[]>(`/projects/${projectId}/client-orders`) });
  const [billId, setBillId] = useState(existing?.billId ?? "");
  const [orderId, setOrderId] = useState(existing?.clientOrderId ?? "");
  const [invoiceDate, setInvoiceDate] = useState(existing?.invoiceDate ?? todayIso());
  const [gst, setGst] = useState(existing?.gstPercent ?? "18");
  const [note, setNote] = useState(existing?.note ?? "");
  const L = useLabels();
  return (
    <FormModal
      title={existing ? `Edit ${existing.code}` : "New client invoice"}
      subtitle={`Invoice a certified ${inSentence(L("running_bill"))}. The taxable value is what the bill certified this time.`}
      size="md"
      onClose={onClose}
      save={() => {
        const body = { billId, clientOrderId: orderId || undefined, invoiceDate, gstPercent: gst, note };
        return existing ? api.put(`/projects/${projectId}/client-invoices/${existing.id}`, body) : api.post(`/projects/${projectId}/client-invoices`, body);
      }}
    >
      <Field label="Certified bill">
        {existing ? (
          <Input value={`${L("running_bill")} ${existing.billNumber}`} disabled />
        ) : (
          <Select value={billId} onChange={(e) => setBillId(e.target.value)} required>
            <option value="">Choose bill</option>
            {(bills.data ?? []).map((b) => (
              <option key={b.id} value={b.id}>
                {L("running_bill")} {b.number}, certified {formatDate(b.certifiedOn)}, {rupees(b.taxable)}
              </option>
            ))}
          </Select>
        )}
      </Field>
      <Field label="Customer's order">
        <Select value={orderId} onChange={(e) => setOrderId(e.target.value)}>
          <option value="">None</option>
          {(orders.data ?? []).filter((o) => o.status === "active").map((o) => (
            <option key={o.id} value={o.id}>
              {o.code} {o.reference}
            </option>
          ))}
        </Select>
      </Field>
      <div className="grid grid-cols-2 gap-4">
        <Field label="Invoice date">
          <Input type="date" value={invoiceDate} onChange={(e) => setInvoiceDate(e.target.value)} required />
        </Field>
        <Field label="Tax %">
          <Input inputMode="decimal" value={gst} onChange={(e) => setGst(e.target.value)} required />
        </Field>
      </div>
      <NoteField value={note} onChange={setNote} />
    </FormModal>
  );
}

function InvoicesTab({ projectId, openId, setOpenId }: { projectId: string } & Open) {
  const L = useLabels();
  const { can } = useAccess();
  const list = useQuery({ queryKey: ["client-invoices", projectId], queryFn: () => api.get<ClientInvoice[]>(`/projects/${projectId}/client-invoices`) });
  const [form, setForm] = useState<ClientInvoice | "new" | null>(null);
  const act = useAction();
  if (list.isLoading) return <PageLoading />;
  if (list.error) return <ErrorNote error={list.error} />;
  const rows = list.data!;
  const open = rows.find((r) => r.id === openId);
  const today = todayIso();
  return (
    <Card>
      <CardHeader
        title={L("client_invoice", "many")}
        subtitle={`One invoice for each certified ${inSentence(L("running_bill"))}, with tax. The bill stays the claim; the invoice is what the customer pays against.`}
        actions={
          can("client_invoices", "create") && (
            <Button variant="primary" onClick={() => setForm("new")}>
              <Plus className="size-4" /> New invoice
            </Button>
          )
        }
      />
      <CardBody className="pt-2">
        <DataTable
          head={[{ label: "Invoice" }, { label: L("running_bill") }, { label: "Order" }, { label: "Dated" }, { label: "Due" }, { label: "Taxable", right: true }, { label: "Tax", right: true }, { label: "Payable", right: true }, { label: "Received", right: true }, { label: "Outstanding", right: true }, { label: "Status" }]}
          empty={rows.length === 0 ? { title: "No client invoices yet", body: `Certify a ${inSentence(L("running_bill"))}, then invoice it here.` } : null}
        >
          {rows.map((i) => {
            const overdue = i.status === "issued" && !!i.dueDate && i.dueDate < today && Number(i.outstanding ?? 0) > 0;
            return (
              <Row key={i.id} onClick={() => setOpenId(i.id)}>
                <td className="px-4 py-3 font-medium text-brand-600">{i.code}</td>
                <td className="px-4 py-3 text-muted">{i.billNumber}</td>
                <td className="px-4 py-3 text-muted">{i.orderCode ?? "-"}</td>
                <td className="px-4 py-3 text-muted">{formatDate(i.invoiceDate)}</td>
                <td className={overdue ? "px-4 py-3 font-medium text-bad" : "px-4 py-3 text-muted"}>{formatDate(i.dueDate)}</td>
                <td className={tdRight}>{rupees(i.taxable)}</td>
                <td className={tdRight}>{rupees(i.gst)}</td>
                <td className={tdRight}>{rupees(i.payable)}</td>
                <td className={tdRight}>{rupees(i.received)}</td>
                <td className={tdRight}>{rupees(i.outstanding)}</td>
                <td className="px-4 py-3">
                  <StatusBadge status={i.status} />
                  {overdue && <Badge tone="bad" className="ml-2">Overdue</Badge>}
                </td>
              </Row>
            );
          })}
        </DataTable>
      </CardBody>
      {open && (
        <DetailModal
          title={open.code}
          subtitle={`${L("running_bill")} ${open.billNumber}`}
          status={open.status}
          projectId={projectId}
          recordId={open.id}
          onClose={() => setOpenId(null)}
          actions={
            <>
              {open.status === "draft" && can("client_invoices", "delete") && <RemoveButton projectId={projectId} path="client-invoices" id={open.id} onDone={() => setOpenId(null)} />}
              {open.status === "draft" && can("client_invoices", "edit") && <Button onClick={() => setForm(open)}>Edit</Button>}
              {open.status === "draft" && can("client_invoices", "edit") && (
                <Button variant="primary" loading={act.isPending} onClick={() => act.mutate(() => api.post(`/projects/${projectId}/client-invoices/${open.id}/issue`, {}))}>
                  Issue invoice
                </Button>
              )}
              {open.status === "issued" && can("client_invoices", "delete") && (
                <Button variant="ghost" loading={act.isPending} onClick={() => act.mutate(() => api.post(`/projects/${projectId}/client-invoices/${open.id}/cancel`, {}))}>
                  Cancel invoice
                </Button>
              )}
            </>
          }
        >
          <Facts rows={[["Dated", formatDate(open.invoiceDate)], ["Due", formatDate(open.dueDate)], ["Customer's order", open.orderCode], ["Taxable", rupees(open.taxable)], [`Tax at ${open.gstPercent ?? ""}%`, rupees(open.gst)], ["Invoice total", rupees(open.total)], ["Payable after deductions", rupees(open.payable)], ["Received", rupees(open.received)], ["Outstanding", rupees(open.outstanding)], ["Note", open.note]]} />
        </DetailModal>
      )}
      {form && <InvoiceForm projectId={projectId} existing={form === "new" ? undefined : form} onClose={() => setForm(null)} />}
    </Card>
  );
}

// ---------- Payments from the client ----------

function PaymentForm({ projectId, onClose }: { projectId: string; onClose: () => void }) {
  const invoices = useQuery({ queryKey: ["client-invoices", projectId], queryFn: () => api.get<ClientInvoice[]>(`/projects/${projectId}/client-invoices`) });
  const [invoiceId, setInvoiceId] = useState("");
  const [amount, setAmount] = useState("");
  const [receivedOn, setReceivedOn] = useState(todayIso());
  const [reference, setReference] = useState("");
  const open = (invoices.data ?? []).filter((i) => i.status === "issued" && Number(i.outstanding ?? 0) > 0);
  return (
    <FormModal title="Record a payment from the customer" subtitle="Money received against an issued invoice." size="md" onClose={onClose} save={() => api.post(`/projects/${projectId}/client-payments`, { invoiceId, amount, receivedOn, reference })}>
      <Field label="Invoice">
        <Select
          value={invoiceId}
          onChange={(e) => {
            setInvoiceId(e.target.value);
            setAmount(open.find((i) => i.id === e.target.value)?.outstanding ?? "");
          }}
          required
        >
          <option value="">Choose invoice</option>
          {open.map((i) => (
            <option key={i.id} value={i.id}>
              {i.code}, outstanding {rupees(i.outstanding)}
            </option>
          ))}
        </Select>
      </Field>
      <div className="grid grid-cols-2 gap-4">
        <Field label="Amount">
          <Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} required />
        </Field>
        <Field label="Received on">
          <Input type="date" value={receivedOn} max={todayIso()} onChange={(e) => setReceivedOn(e.target.value)} required />
        </Field>
        <Field label="Reference (UTR, cheque)" className="col-span-2">
          <Input value={reference} onChange={(e) => setReference(e.target.value)} maxLength={80} />
        </Field>
      </div>
    </FormModal>
  );
}

function PaymentsTab({ projectId }: { projectId: string }) {
  const L = useLabels();
  const { can } = useAccess();
  const list = useQuery({ queryKey: ["client-payments", projectId], queryFn: () => api.get<ClientPayment[]>(`/projects/${projectId}/client-payments`) });
  const [creating, setCreating] = useState(false);
  if (list.isLoading) return <PageLoading />;
  if (list.error) return <ErrorNote error={list.error} />;
  const rows = list.data!;
  return (
    <Card>
      <CardHeader
        title={`Payments from the ${inSentence(L("customer"))}`}
        subtitle="Every receipt of the project. A payment against an invoice also settles the running bill behind it."
        actions={
          can("client_payments", "create") && (
            <Button variant="primary" onClick={() => setCreating(true)}>
              <Plus className="size-4" /> Record payment
            </Button>
          )
        }
      />
      <CardBody className="pt-2">
        <DataTable head={[{ label: "Received" }, { label: "Invoice" }, { label: L("running_bill") }, { label: "Reference" }, { label: "Amount", right: true }]} empty={rows.length === 0 ? { title: "No payments received yet" } : null}>
          {rows.map((p) => (
            <Row key={p.id}>
              <td className="px-4 py-3">{formatDate(p.receivedOn)}</td>
              <td className="px-4 py-3 text-muted">{p.invoiceCode ?? "-"}</td>
              <td className="px-4 py-3 text-muted">{p.billNumber ?? "-"}</td>
              <td className="px-4 py-3 text-muted">{p.reference ?? p.note ?? "-"}</td>
              <td className={tdRight}>{rupees(p.amount)}</td>
            </Row>
          ))}
        </DataTable>
      </CardBody>
      {creating && <PaymentForm projectId={projectId} onClose={() => setCreating(false)} />}
    </Card>
  );
}

/** Client billing (sell side, ADR 0031): proposals, orders, invoices and payments around the running bills. */
export function ClientBillingPage() {
  const projectId = useProjectId();
  const L = useLabels();
  const { can, sees } = useAccess();
  const search = useSearch({ strict: false }) as ClientSearch;
  const navigate = useNavigate();
  const [tab, setTabState] = useState<ClientTab>(search.tab ?? "proposals");
  const [openId, setOpenId] = useState<string | null>(search.open ?? null);
  const setTab = (t: ClientTab) => {
    setOpenId(null);
    setTabState(t);
    void navigate({ to: "/projects/$projectId/client-billing", params: { projectId }, search: { tab: t }, replace: true });
  };
  if (!sees("contract_money")) {
    return (
      <Page title={L("client_billing")}>
        <HiddenForRole title="Client billing is amounts your role does not see" />
      </Page>
    );
  }
  const tabs: [ClientTab, string, boolean][] = [
    ["proposals", L("client_proposal", "many"), can("client_proposals", "view")],
    ["orders", L("client_order", "many"), can("client_orders", "view")],
    ["invoices", L("client_invoice", "many"), can("client_invoices", "view")],
    ["payments", `Payments from the ${inSentence(L("customer"))}`, can("client_payments", "view")],
  ];
  const allowed = tabs.filter(([, , ok]) => ok);
  const current = allowed.some(([t]) => t === tab) ? tab : allowed[0]?.[0];
  return (
    <Page title={L("client_billing")} subtitle="Sell side: what is offered to the customer, what they ordered, what is invoiced and what they paid.">
      {!current ? (
        <HiddenForRole title="Your role has no access to client billing" />
      ) : (
        <>
          <div className="overflow-x-auto">
            <Segmented
              value={current}
              onChange={setTab}
              options={allowed.map(([value, label]) => ({ value, label }))}
            />
          </div>
          {current === "proposals" && <ProposalsTab projectId={projectId} openId={openId} setOpenId={setOpenId} />}
          {current === "orders" && <OrdersTab projectId={projectId} />}
          {current === "invoices" && <InvoicesTab projectId={projectId} openId={openId} setOpenId={setOpenId} />}
          {current === "payments" && <PaymentsTab projectId={projectId} />}
        </>
      )}
    </Page>
  );
}
