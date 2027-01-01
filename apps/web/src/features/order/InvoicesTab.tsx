import { decimal, OTHER_EXPENSE_CATEGORY, otherCategoryLast } from "@pmis/shared";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, Plus } from "lucide-react";
import { useState } from "react";
import { ConfirmButton } from "@/components/overlay";
import { Badge, Button, Card, CardBody, CardHeader, ErrorNote, Field, Input, PageLoading, Select } from "@/components/ui";
import { useAccess } from "@/features/auth/session";
import { useProject } from "@/features/project/useProject";
import { api } from "@/lib/api";
import { formatDate, todayIso } from "@/lib/format";
import { inSentence, useLabels } from "@/lib/labels";
import { DataTable, DetailModal, Facts, FormModal, NoteField, PromptModal, qty, RemoveButton, Row, rupees, StatusBadge, SubmitButton, tdRight, useAction } from "./order-ui";
import type { Expense, VendorInvoice, VendorOrder, VendorPayment } from "./types";

// ---------- Vendor invoices ----------

function InvoiceForm({ projectId, existing, onClose }: { projectId: string; existing?: VendorInvoice; onClose: () => void }) {
  const L = useLabels();
  const orders = useQuery({ queryKey: ["vendor-orders", projectId], queryFn: () => api.get<VendorOrder[]>(`/projects/${projectId}/vendor-orders`) });
  const [orderId, setOrderId] = useState(existing?.orderId ?? "");
  const detail = useQuery({ queryKey: ["vendor-order", projectId, orderId], queryFn: () => api.get<VendorOrder>(`/projects/${projectId}/vendor-orders/${orderId}`), enabled: !!orderId });
  const [kind, setKind] = useState<"invoice" | "credit_note">(existing?.kind ?? "invoice");
  const [number, setNumber] = useState(existing?.vendorInvoiceNumber ?? "");
  const [invoiceDate, setInvoiceDate] = useState(existing?.invoiceDate ?? todayIso());
  const [dueDate, setDueDate] = useState(existing?.dueDate ?? "");
  const [note, setNote] = useState(existing?.note ?? "");
  const [quantities, setQuantities] = useState<Record<string, string>>(Object.fromEntries((existing?.lines ?? []).map((l) => [l.orderLineId, l.quantity])));
  const lines = detail.data?.lines ?? [];
  return (
    <FormModal
      title={existing ? `Edit ${existing.code}` : `Record ${inSentence(L("vendor_invoice"))}`}
      subtitle={`The ${inSentence(L("vendor"))}'s invoice or credit note, recorded by staff against a sent ${inSentence(L("vendor_order"))}.`}
      size="xl"
      onClose={onClose}
      save={() =>
        {
          const body = {
            orderId,
            kind,
            vendorInvoiceNumber: number,
            invoiceDate,
            dueDate: dueDate || undefined,
            note,
            lines: lines.filter((l) => quantities[l.id]).map((l) => ({ orderLineId: l.id, quantity: quantities[l.id] })),
          };
          return existing ? api.put(`/projects/${projectId}/vendor-invoices/${existing.id}`, body) : api.post(`/projects/${projectId}/vendor-invoices`, body);
        }
      }
    >
      <div className="grid grid-cols-3 gap-4">
        <Field label={L("vendor_order")}>
          <Select value={orderId} onChange={(e) => { setOrderId(e.target.value); setQuantities({}); }} required disabled={!!existing}>
            <option value="">Choose {inSentence(L("vendor_order"))}</option>
            {(orders.data ?? []).filter((o) => o.status === "sent" || o.status === "closed").map((o) => (
              <option key={o.id} value={o.id}>
                {o.code} {o.vendorName}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Type">
          <Select value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
            <option value="invoice">{L("vendor_invoice")}</option>
            <option value="credit_note">Credit note</option>
          </Select>
        </Field>
        <Field label={`${L("vendor")}'s invoice number`}>
          <Input value={number} onChange={(e) => setNumber(e.target.value)} required maxLength={60} />
        </Field>
        <Field label="Invoice date">
          <Input type="date" value={invoiceDate} onChange={(e) => setInvoiceDate(e.target.value)} required />
        </Field>
        <Field label="Due date" hint={`Blank: the ${inSentence(L("vendor_order"))}'s credit days`}>
          <Input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
        </Field>
      </div>
      {orderId && (
        <DataTable head={[{ label: "Order line" }, { label: "Ordered", right: true }, { label: "Received", right: true }, { label: "Executed", right: true }, { label: "Already billed", right: true }, { label: "Bill now", right: true }]}>
          {lines.map((l) => (
            <Row key={l.id}>
              <td className="px-4 py-3">{l.description}</td>
              <td className={tdRight}>{qty(l.quantity)}</td>
              <td className={tdRight}>{qty(l.receivedQty)}</td>
              <td className={tdRight}>{qty(l.executed)}</td>
              <td className={tdRight}>{qty(l.invoicedQty)}</td>
              <td className="px-4 py-2 text-right">
                <Input className="w-28 text-right" inputMode="decimal" aria-label={`Quantity of ${l.description}`} value={quantities[l.id] ?? ""} onChange={(e) => setQuantities((q) => ({ ...q, [l.id]: e.target.value }))} />
              </td>
            </Row>
          ))}
        </DataTable>
      )}
      <NoteField value={note} onChange={setNote} />
    </FormModal>
  );
}

export function VendorInvoicesTab({ projectId, openId, setOpenId }: { projectId: string; openId: string | null; setOpenId: (id: string | null) => void }) {
  const L = useLabels();
  const { can } = useAccess();
  const list = useQuery({ queryKey: ["vendor-invoices", projectId], queryFn: () => api.get<VendorInvoice[]>(`/projects/${projectId}/vendor-invoices`) });
  const [form, setForm] = useState<VendorInvoice | "new" | null>(null);
  if (list.isLoading) return <PageLoading />;
  if (list.error) return <ErrorNote error={list.error} />;
  const rows = list.data!;
  return (
    <Card>
      <CardHeader
        title={L("vendor_invoice", "many")}
        subtitle={`${L("vendor_invoice", "many")} and credit notes recorded against sent ${inSentence(L("vendor_order", "many"))}. A line billed beyond what was received or executed is flagged for the approver.`}
        actions={
          can("vendor_invoices", "create") && (
            <Button variant="primary" onClick={() => setForm("new")}>
              <Plus className="size-4" /> Record {inSentence(L("vendor_invoice"))}
            </Button>
          )
        }
      />
      <CardBody className="pt-2">
        <DataTable
          head={[{ label: L("vendor_invoice") }, { label: L("vendor") }, { label: L("vendor_order") }, { label: "Dated" }, { label: "Due" }, { label: "Total", right: true }, { label: "Paid", right: true }, { label: "Outstanding", right: true }, { label: "Match" }, { label: "Status" }]}
          empty={rows.length === 0 ? { title: `No ${inSentence(L("vendor_invoice", "many"))} yet` } : null}
        >
          {rows.map((i) => (
            <Row key={i.id} onClick={() => setOpenId(i.id)}>
              <td className="px-4 py-3 font-medium text-brand-600">
                {i.code} <span className="font-normal text-ink">{i.vendorInvoiceNumber}</span>
                {i.kind === "credit_note" && <Badge className="ml-2">Credit note</Badge>}
                {decimal.cmp(i.credited ?? "0", "0") > 0 && <p className="text-[0.8125rem] font-normal text-muted">{rupees(i.credited)} credited</p>}
              </td>
              <td className="px-4 py-3">{i.vendorName}</td>
              <td className="px-4 py-3 text-muted">{i.orderCode}</td>
              <td className="px-4 py-3 text-muted">{formatDate(i.invoiceDate)}</td>
              <td className="px-4 py-3 text-muted">{formatDate(i.dueDate)}</td>
              <td className={tdRight}>{rupees(i.total)}</td>
              <td className={tdRight}>{rupees(i.paid)}</td>
              <td className={tdRight}>{rupees(i.outstanding)}</td>
              <td className="px-4 py-3">{i.match === "short" ? <Badge tone="warn">Billed ahead</Badge> : <span className="text-muted">Matched</span>}</td>
              <td className="px-4 py-3">
                <StatusBadge status={i.status} />
              </td>
            </Row>
          ))}
        </DataTable>
      </CardBody>
      {openId && rows.some((r) => r.id === openId) && <InvoiceDetail projectId={projectId} id={openId} onClose={() => setOpenId(null)} onEdit={setForm} />}
      {form === "new" && <InvoiceForm projectId={projectId} onClose={() => setForm(null)} />}
      {form && form !== "new" && <InvoiceEditLoader projectId={projectId} id={form.id} onClose={() => setForm(null)} />}
    </Card>
  );
}

function InvoiceEditLoader({ projectId, id, onClose }: { projectId: string; id: string; onClose: () => void }) {
  const d = useQuery({ queryKey: ["vendor-invoice", projectId, id], queryFn: () => api.get<VendorInvoice>(`/projects/${projectId}/vendor-invoices/${id}`) });
  return d.data ? <InvoiceForm projectId={projectId} existing={d.data} onClose={onClose} /> : null;
}

function InvoiceDetail({ projectId, id, onClose, onEdit }: { projectId: string; id: string; onClose: () => void; onEdit: (i: VendorInvoice) => void }) {
  const L = useLabels();
  const { can } = useAccess();
  const d = useQuery({ queryKey: ["vendor-invoice", projectId, id], queryFn: () => api.get<VendorInvoice>(`/projects/${projectId}/vendor-invoices/${id}`) });
  const act = useAction("Cancelled");
  if (!d.data) return null;
  const i = d.data;
  return (
    <DetailModal
      title={`${i.code} ${i.vendorInvoiceNumber}`}
      subtitle={`${i.vendorName}, ${i.orderCode}`}
      status={i.status}
      recordType="vendor_invoice"
      recordId={id}
      projectId={projectId}
      onClose={onClose}
      actions={
        <>
          {i.status === "draft" && can("vendor_invoices", "delete") && <RemoveButton projectId={projectId} path="vendor-invoices" id={id} onDone={onClose} />}
          {i.status === "draft" && can("vendor_invoices", "edit") && <Button onClick={() => onEdit(i)}>Edit</Button>}
          {(i.status === "draft" || i.status === "approved") && can("vendor_invoices", "delete") && i.status !== "draft" && (
            <ConfirmButton loading={act.isPending} onConfirm={() => act.mutate(() => api.post(`/projects/${projectId}/vendor-invoices/${id}/cancel`, {}))}>
              Cancel {inSentence(L("vendor_invoice"))}
            </ConfirmButton>
          )}
          {i.status === "draft" && can("vendor_invoices", "create") && <SubmitButton projectId={projectId} path="vendor-invoices" id={id} />}
        </>
      }
    >
      <Facts rows={[["Type", i.kind === "credit_note" ? "Credit note" : L("vendor_invoice")], ["Dated", formatDate(i.invoiceDate)], ["Due", formatDate(i.dueDate)], ["Amount", rupees(i.amount)], ["Tax", rupees(i.gst)], ["Total", rupees(i.total)], ["Paid", rupees(i.paid)], ["Less credit notes", decimal.cmp(i.credited ?? "0", "0") > 0 ? rupees(i.credited) : null], ["Outstanding", rupees(i.outstanding)], ["Note", i.note]]} />
      {i.match === "short" && (
        <p role="status" className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <AlertTriangle className="size-4 shrink-0" /> Some lines bill more than has been received or executed so far.
        </p>
      )}
      <DataTable head={[{ label: "Line" }, { label: "Billed", right: true }, { label: "Rate", right: true }, { label: "Total", right: true }, { label: "Ordered", right: true }, { label: "Received", right: true }, { label: "Executed", right: true }, { label: "Billed on earlier invoices", right: true }]}>
        {(i.lines ?? []).map((l) => (
          <Row key={l.id}>
            <td className="px-4 py-3">
              {l.description} {l.short && <Badge tone="warn">Ahead of receipt</Badge>}
            </td>
            <td className={tdRight}>{qty(l.quantity)}</td>
            <td className={tdRight}>{rupees(l.rate)}</td>
            <td className={tdRight}>{rupees(l.total)}</td>
            <td className={tdRight}>{qty(l.orderedQty)}</td>
            <td className={tdRight}>{qty(l.receivedQty)}</td>
            <td className={tdRight}>{qty(l.executed)}</td>
            <td className={tdRight}>{qty(l.billedElsewhere)}</td>
          </Row>
        ))}
      </DataTable>
    </DetailModal>
  );
}

// ---------- Vendor payments ----------

function PaymentForm({ projectId, onClose }: { projectId: string; onClose: () => void }) {
  const L = useLabels();
  const invoices = useQuery({ queryKey: ["vendor-invoices", projectId], queryFn: () => api.get<VendorInvoice[]>(`/projects/${projectId}/vendor-invoices`) });
  const [invoiceId, setInvoiceId] = useState("");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const open = (invoices.data ?? []).filter((i) => i.kind === "invoice" && i.status === "approved" && decimal.cmp(i.outstanding ?? "0", "0") > 0);
  return (
    <FormModal title={`Request ${inSentence(L("vendor_payment"))}`} subtitle="Approved by the same people who approve money going out, then entered once paid." size="md" onClose={onClose} save={() => api.post(`/projects/${projectId}/vendor-payments`, { invoiceId, amount, note })}>
      <Field label={L("vendor_invoice")}>
        <Select
          value={invoiceId}
          onChange={(e) => {
            setInvoiceId(e.target.value);
            setAmount(open.find((i) => i.id === e.target.value)?.outstanding ?? "");
          }}
          required
        >
          <option value="">Choose {inSentence(L("vendor_invoice"))}</option>
          {open.map((i) => (
            <option key={i.id} value={i.id}>
              {i.code} {i.vendorName} {i.vendorInvoiceNumber}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Amount">
        <Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} required />
      </Field>
      <NoteField value={note} onChange={setNote} />
    </FormModal>
  );
}

export function VendorPaymentsTab({ projectId, openId, setOpenId }: { projectId: string; openId: string | null; setOpenId: (id: string | null) => void }) {
  const L = useLabels();
  const { can } = useAccess();
  const list = useQuery({ queryKey: ["vendor-payments", projectId], queryFn: () => api.get<VendorPayment[]>(`/projects/${projectId}/vendor-payments`) });
  const [creating, setCreating] = useState(false);
  const [paying, setPaying] = useState<VendorPayment | null>(null);
  const act = useAction();
  if (list.isLoading) return <PageLoading />;
  if (list.error) return <ErrorNote error={list.error} />;
  const rows = list.data!;
  const open = rows.find((r) => r.id === openId);
  return (
    <Card>
      <CardHeader
        title={L("vendor_payment", "many")}
        subtitle={`A request to pay an approved ${inSentence(L("vendor_invoice"))}, approved, then entered with the date and reference once the money has gone out.`}
        actions={
          can("vendor_payments", "create") && (
            <Button variant="primary" onClick={() => setCreating(true)}>
              <Plus className="size-4" /> Request {inSentence(L("vendor_payment"))}
            </Button>
          )
        }
      />
      <CardBody className="pt-2">
        <DataTable
          head={[{ label: L("vendor_payment") }, { label: L("vendor") }, { label: L("vendor_invoice") }, { label: L("vendor_order") }, { label: "Amount", right: true }, { label: "Paid on" }, { label: "Status" }]}
          empty={rows.length === 0 ? { title: `No ${inSentence(L("vendor_payment", "many"))} yet` } : null}
        >
          {rows.map((p) => (
            <Row key={p.id} onClick={() => setOpenId(p.id)}>
              <td className="px-4 py-3 font-medium text-brand-600">{p.code}</td>
              <td className="px-4 py-3">{p.vendorName}</td>
              <td className="px-4 py-3 text-muted">
                {p.invoiceCode} {p.vendorInvoiceNumber}
              </td>
              <td className="px-4 py-3 text-muted">{p.orderCode}</td>
              <td className={tdRight}>{rupees(p.amount)}</td>
              <td className="px-4 py-3 text-muted">{formatDate(p.paidOn)}</td>
              <td className="px-4 py-3">
                <StatusBadge status={p.status} />
              </td>
            </Row>
          ))}
        </DataTable>
      </CardBody>
      {open && (
        <DetailModal
          title={open.code}
          subtitle={`${open.vendorName}, ${open.invoiceCode}`}
          status={open.status}
          recordType="vendor_payment"
          recordId={open.id}
          projectId={projectId}
          onClose={() => setOpenId(null)}
          actions={
            <>
              {open.status === "draft" && can("vendor_payments", "delete") && <RemoveButton projectId={projectId} path="vendor-payments" id={open.id} onDone={() => setOpenId(null)} />}
              {open.status === "approved" && can("vendor_payments", "delete") && (
                <ConfirmButton loading={act.isPending} onConfirm={() => act.mutate(() => api.post(`/projects/${projectId}/vendor-payments/${open.id}/cancel`, {}))}>
                  Cancel request
                </ConfirmButton>
              )}
              {open.status === "draft" && can("vendor_payments", "create") && <SubmitButton projectId={projectId} path="vendor-payments" id={open.id} />}
              {open.status === "approved" && can("vendor_payments", "edit") && (
                <Button variant="primary" onClick={() => setPaying(open)}>
                  Record payment
                </Button>
              )}
            </>
          }
        >
          <Facts rows={[["Amount", rupees(open.amount)], [L("vendor_invoice"), `${open.invoiceCode} ${open.vendorInvoiceNumber}`], ["Paid on", formatDate(open.paidOn)], ["Reference", open.reference], ["Note", open.note]]} />
        </DetailModal>
      )}
      {creating && <PaymentForm projectId={projectId} onClose={() => setCreating(false)} />}
      {paying && (
        <PromptModal
          title={`Record payment ${paying.code}`}
          subtitle={`${rupees(paying.amount)} to ${paying.vendorName}. This enters the money as paid in the ${inSentence(L("cash_flow"))}.`}
          dateLabel="Paid on"
          textLabel="Reference (UTR, cheque)"
          label="Record payment"
          onClose={() => setPaying(null)}
          onDone={(paidOn, reference) => api.post(`/projects/${projectId}/vendor-payments/${paying.id}/payment`, { paidOn, reference })}
        />
      )}
    </Card>
  );
}

// ---------- Other expense ----------

function ExpenseForm({ projectId, existing, onClose }: { projectId: string; existing?: Expense; onClose: () => void }) {
  const L = useLabels();
  // The project's list; a retired category stays offered on the expense that already has it.
  const categories = otherCategoryLast(useProject().data?.settings.expenseCategories ?? []).filter((c) => c.active || c.key === existing?.category);
  const [picked, setCategory] = useState(existing?.category ?? "");
  const category = picked || categories[0]?.key || "";
  const [categoryName, setCategoryName] = useState(existing?.categoryName ?? "");
  const [description, setDescription] = useState(existing?.description ?? "");
  const [amount, setAmount] = useState(existing?.amount ?? "");
  const [expenseDate, setExpenseDate] = useState(existing?.expenseDate ?? todayIso());
  const [incurredBy, setIncurredBy] = useState(existing?.incurredBy ?? "");
  return (
    <FormModal
      title={existing ? `Edit ${existing.code}` : `Record ${inSentence(L("expense"))}`}
      subtitle={`A cost with no ${inSentence(L("vendor_order"))} behind it: site ${inSentence(L("expense", "many"))}, travel, small purchases.`}
      size="md"
      onClose={onClose}
      save={() => {
        const body = { category, categoryName: category === OTHER_EXPENSE_CATEGORY ? categoryName : undefined, description, amount, expenseDate, incurredBy };
        return existing ? api.put(`/projects/${projectId}/expenses/${existing.id}`, body) : api.post(`/projects/${projectId}/expenses`, body);
      }}
    >
      <div className="grid grid-cols-2 gap-4">
        <Field label={L("category")}>
          <Select value={category} onChange={(e) => setCategory(e.target.value)}>
            {categories.map((c) => (
              <option key={c.key} value={c.key}>
                {c.label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Date">
          <Input type="date" value={expenseDate} max={todayIso()} onChange={(e) => setExpenseDate(e.target.value)} required />
        </Field>
        {category === OTHER_EXPENSE_CATEGORY && (
          <Field label={`${L("category")} name`} className="col-span-2">
            <Input value={categoryName} onChange={(e) => setCategoryName(e.target.value)} required maxLength={60} />
          </Field>
        )}
        <Field label="What for" className="col-span-2">
          <Input value={description} onChange={(e) => setDescription(e.target.value)} required maxLength={300} />
        </Field>
        <Field label="Amount">
          <Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} required />
        </Field>
        <Field label="Spent by" hint="If not you">
          <Input value={incurredBy} onChange={(e) => setIncurredBy(e.target.value)} maxLength={120} />
        </Field>
      </div>
    </FormModal>
  );
}

export function ExpensesTab({ projectId, openId, setOpenId }: { projectId: string; openId: string | null; setOpenId: (id: string | null) => void }) {
  const L = useLabels();
  const { can } = useAccess();
  const list = useQuery({ queryKey: ["expenses", projectId], queryFn: () => api.get<Expense[]>(`/projects/${projectId}/expenses`) });
  const [form, setForm] = useState<Expense | "new" | null>(null);
  const [paying, setPaying] = useState<Expense | null>(null);
  const act = useAction();
  if (list.isLoading) return <PageLoading />;
  if (list.error) return <ErrorNote error={list.error} />;
  const rows = list.data!;
  const open = rows.find((r) => r.id === openId);
  return (
    <Card>
      <CardHeader
        title={L("expense", "many")}
        subtitle={`Costs with no ${inSentence(L("vendor_order"))}: recorded, approved, then entered as paid.`}
        actions={
          can("expenses", "create") && (
            <Button variant="primary" onClick={() => setForm("new")}>
              <Plus className="size-4" /> Record {inSentence(L("expense"))}
            </Button>
          )
        }
      />
      <CardBody className="pt-2">
        <DataTable
          head={[{ label: L("expense") }, { label: L("category") }, { label: "Date" }, { label: "Spent by" }, { label: "Amount", right: true }, { label: "Paid on" }, { label: "Status" }]}
          empty={rows.length === 0 ? { title: `No ${inSentence(L("expense", "many"))} yet` } : null}
        >
          {rows.map((e) => (
            <Row key={e.id} onClick={() => setOpenId(e.id)}>
              <td className="px-4 py-3 font-medium text-brand-600">
                {e.code} <span className="font-normal text-ink">{e.description}</span>
              </td>
              <td className="px-4 py-3 text-muted">{e.categoryLabel}</td>
              <td className="px-4 py-3 text-muted">{formatDate(e.expenseDate)}</td>
              <td className="px-4 py-3 text-muted">{e.incurredBy ?? "-"}</td>
              <td className={tdRight}>{rupees(e.amount)}</td>
              <td className="px-4 py-3 text-muted">{formatDate(e.paidOn)}</td>
              <td className="px-4 py-3">
                <StatusBadge status={e.status} />
              </td>
            </Row>
          ))}
        </DataTable>
      </CardBody>
      {open && (
        <DetailModal
          title={`${open.code} ${open.description}`}
          status={open.status}
          recordType="expense"
          recordId={open.id}
          projectId={projectId}
          onClose={() => setOpenId(null)}
          actions={
            <>
              {open.status === "draft" && can("expenses", "delete") && <RemoveButton projectId={projectId} path="expenses" id={open.id} onDone={() => setOpenId(null)} />}
              {open.status === "draft" && can("expenses", "edit") && <Button onClick={() => setForm(open)}>Edit</Button>}
              {open.status === "approved" && can("expenses", "delete") && (
                <ConfirmButton loading={act.isPending} onConfirm={() => act.mutate(() => api.post(`/projects/${projectId}/expenses/${open.id}/cancel`, {}))}>
                  Cancel {inSentence(L("expense"))}
                </ConfirmButton>
              )}
              {open.status === "draft" && can("expenses", "create") && <SubmitButton projectId={projectId} path="expenses" id={open.id} />}
              {open.status === "approved" && can("expenses", "edit") && (
                <Button variant="primary" onClick={() => setPaying(open)}>
                  Record payment
                </Button>
              )}
            </>
          }
        >
          <Facts rows={[[L("category"), open.categoryLabel], ["Date", formatDate(open.expenseDate)], ["Amount", rupees(open.amount)], ["Spent by", open.incurredBy], ["Paid on", formatDate(open.paidOn)], ["Reference", open.reference]]} />
        </DetailModal>
      )}
      {form && <ExpenseForm projectId={projectId} existing={form === "new" ? undefined : form} onClose={() => setForm(null)} />}
      {paying && (
        <PromptModal
          title={`Record payment ${paying.code}`}
          subtitle={`${rupees(paying.amount)}. This enters the money as paid in the ${inSentence(L("cash_flow"))}.`}
          dateLabel="Paid on"
          textLabel="Reference"
          label="Record payment"
          onClose={() => setPaying(null)}
          onDone={(paidOn, reference) => api.post(`/projects/${projectId}/expenses/${paying.id}/payment`, { paidOn, reference })}
        />
      )}
    </Card>
  );
}
