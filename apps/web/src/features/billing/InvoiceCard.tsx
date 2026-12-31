import { decimal } from "@pmis/shared";
import { useQuery } from "@tanstack/react-query";
import { FileText } from "lucide-react";
import { useState } from "react";
import { ConfirmButton } from "@/components/overlay";
import { Button, Card, CardBody, CardHeader, ErrorNote, Field, Input, Select } from "@/components/ui";
import { useAccess } from "@/features/auth/session";
import { DetailModal, Facts, FormModal, NoteField, RemoveButton, rupees, StatusBadge, useAction } from "@/features/order/order-ui";
import type { ClientInvoice, ClientOrder } from "@/features/order/types";
import { api } from "@/lib/api";
import { formatDate, todayIso } from "@/lib/format";
import { inSentence, useLabels } from "@/lib/labels";
import type { BillDetail } from "@/lib/types";

/** The live (not cancelled) invoice of a certified bill, for roles that see invoices. */
export function useBillInvoice(projectId: string, bill: BillDetail | undefined) {
  const { can, sees } = useAccess();
  const enabled = bill?.status === "certified" && sees("contract_money") && can("client_invoices", "view");
  const list = useQuery({ queryKey: ["client-invoices", projectId], queryFn: () => api.get<ClientInvoice[]>(`/projects/${projectId}/client-invoices`), enabled });
  return { enabled, list, invoice: enabled ? (list.data?.find((i) => i.billId === bill.id && i.status !== "cancelled") ?? null) : null };
}

function InvoiceForm({ projectId, bill, existing, onClose }: { projectId: string; bill: BillDetail; existing?: ClientInvoice; onClose: () => void }) {
  const L = useLabels();
  const { can } = useAccess();
  const orders = useQuery({ queryKey: ["client-orders", projectId], queryFn: () => api.get<ClientOrder[]>(`/projects/${projectId}/client-orders`), enabled: can("client_orders", "view") });
  const [orderId, setOrderId] = useState(existing?.clientOrderId ?? "");
  const [invoiceDate, setInvoiceDate] = useState(existing?.invoiceDate ?? todayIso());
  const [gst, setGst] = useState(existing?.gstPercent ?? "18");
  const [note, setNote] = useState(existing?.note ?? "");
  // Customers' orders are optional: the choice shows only where some were recorded.
  const active = (orders.data ?? []).filter((o) => o.status === "active");
  return (
    <FormModal
      title={existing ? `Edit ${existing.code}` : `${L("client_invoice")} for ${inSentence(L("running_bill"))} ${bill.number}`}
      subtitle={`The taxable value is what this ${inSentence(L("running_bill"))} certified this time.`}
      size="md"
      onClose={onClose}
      save={() => {
        const body = { billId: bill.id, clientOrderId: orderId || undefined, invoiceDate, gstPercent: gst, note };
        return existing ? api.put(`/projects/${projectId}/client-invoices/${existing.id}`, body) : api.post(`/projects/${projectId}/client-invoices`, body);
      }}
    >
      <div className="grid grid-cols-2 gap-4">
        <Field label="Invoice date">
          <Input type="date" value={invoiceDate} min={bill.certifiedOn ?? undefined} max={todayIso()} onChange={(e) => setInvoiceDate(e.target.value)} required />
        </Field>
        <Field label="Tax %">
          <Input inputMode="decimal" value={gst} onChange={(e) => setGst(e.target.value)} required />
        </Field>
      </div>
      {active.length > 0 && (
        <Field label={L("client_order")}>
          <Select value={orderId} onChange={(e) => setOrderId(e.target.value)}>
            <option value="">None</option>
            {active.map((o) => (
              <option key={o.id} value={o.id}>
                {o.code} {o.reference}
              </option>
            ))}
          </Select>
        </Field>
      )}
      <NoteField value={note} onChange={setNote} />
    </FormModal>
  );
}

/** The tax invoice of a certified running bill (ADR 0032), raised, issued and cancelled on the bill's own page. */
export function InvoiceCard({ projectId, bill }: { projectId: string; bill: BillDetail }) {
  const L = useLabels();
  const { can } = useAccess();
  const { enabled, list, invoice } = useBillInvoice(projectId, bill);
  const [form, setForm] = useState(false);
  const [open, setOpen] = useState(false);
  const act = useAction();
  if (!enabled) return null;
  // A bill that certified nothing extra, or less than before, is not invoiced: a reduction is a credit note.
  const invoiceable = decimal.cmp(bill.thisBillCertified ?? "0", "0") > 0;
  return (
    <Card>
      <CardHeader
        title={L("client_invoice")}
        subtitle={`The tax document for this ${inSentence(L("running_bill"))}. One per ${inSentence(L("running_bill"))}.`}
        actions={
          list.data &&
          !invoice &&
          invoiceable &&
          can("client_invoices", "create") && (
            <Button variant="primary" onClick={() => setForm(true)}>
              <FileText className="size-4" /> Raise invoice
            </Button>
          )
        }
      />
      <CardBody className="space-y-4 pt-1">
        {list.error ? (
          <ErrorNote error={list.error} />
        ) : !invoice ? (
          <p className="text-sm text-muted">
            {list.isLoading
              ? "Loading..."
              : invoiceable
                ? `No ${inSentence(L("client_invoice"))} yet. Raise one if tax is charged; otherwise record the payment directly.`
                : `This ${inSentence(L("running_bill"))} certified nothing extra, so there is no ${inSentence(L("client_invoice"))}. A reduction needs a credit note, which is not issued here yet.`}
          </p>
        ) : (
          <>
            <div className="flex items-center gap-3 text-sm">
              <button type="button" className="font-medium text-brand-600 hover:underline" onClick={() => setOpen(true)}>
                {invoice.code}
              </button>
              <StatusBadge status={invoice.status} />
            </div>
            <Facts rows={[["Taxable", rupees(invoice.taxable)], [`Tax at ${invoice.gstPercent ?? ""}%`, rupees(invoice.gst)], ["Payable after deductions", rupees(invoice.payable)], ["Due", formatDate(invoice.dueDate)]]} />
            {invoice.status === "draft" && can("client_invoices", "edit") && (
              <Button variant="primary" loading={act.isPending} onClick={() => act.mutate(() => api.post(`/projects/${projectId}/client-invoices/${invoice.id}/issue`, {}))}>
                Issue invoice
              </Button>
            )}
          </>
        )}
      </CardBody>
      {open && invoice && (
        <DetailModal
          title={invoice.code}
          subtitle={`${L("running_bill")} ${invoice.billNumber}`}
          status={invoice.status}
          projectId={projectId}
          recordId={invoice.id}
          onClose={() => setOpen(false)}
          actions={
            <>
              {invoice.status === "draft" && can("client_invoices", "delete") && <RemoveButton projectId={projectId} path="client-invoices" id={invoice.id} onDone={() => setOpen(false)} />}
              {invoice.status === "draft" && can("client_invoices", "edit") && <Button onClick={() => setForm(true)}>Edit</Button>}
              {invoice.status === "issued" && can("client_invoices", "delete") && (
                <ConfirmButton loading={act.isPending} onConfirm={() => act.mutate(() => api.post(`/projects/${projectId}/client-invoices/${invoice.id}/cancel`, {}))}>
                  Cancel {inSentence(L("client_invoice"))}
                </ConfirmButton>
              )}
            </>
          }
        >
          <Facts rows={[["Dated", formatDate(invoice.invoiceDate)], ["Due", formatDate(invoice.dueDate)], [L("client_order"), invoice.orderCode], ["Taxable", rupees(invoice.taxable)], [`Tax at ${invoice.gstPercent ?? ""}%`, rupees(invoice.gst)], [`${L("client_invoice")} total`, rupees(invoice.total)], ["Payable after deductions", rupees(invoice.payable)], ["Received", rupees(invoice.received)], ["Outstanding", rupees(invoice.outstanding)], ["Note", invoice.note]]} />
        </DetailModal>
      )}
      {form && <InvoiceForm projectId={projectId} bill={bill} existing={invoice ?? undefined} onClose={() => setForm(false)} />}
    </Card>
  );
}
