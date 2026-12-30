/** Views the order and client billing endpoints return (ADR 0032). Money is a decimal string, or null when the role does not see it. */
type Money = string | null;
type Person = { id: string; name: string } | null;

export interface RequestLine {
  id: string;
  boqItemId: string | null;
  itemCode: string | null;
  itemName: string | null;
  costCode: string | null;
  description: string;
  unit: string | null;
  quantity: string;
  orderedQty: string;
  remaining: string;
}
export interface PurchaseRequest {
  id: string;
  code: string;
  name: string;
  type: string;
  status: "draft" | "submitted" | "approved" | "rejected" | "cancelled";
  fulfilment: string | null;
  dueDate: string | null;
  note: string | null;
  requestedBy: Person;
  requestDate: string;
  lineCount: number;
  estimate: Money;
  lines?: RequestLine[];
}
export interface VendorProposal {
  id: string;
  code: string;
  partyId: string;
  vendorName: string;
  requestId: string | null;
  requestCode: string | null;
  title: string;
  amount: Money;
  gstPercent: Money;
  total: Money;
  receivedOn: string;
  validUntil: string | null;
  reference: string | null;
  note: string | null;
  status: "draft" | "submitted" | "approved" | "rejected";
}
export interface OrderLine {
  id: string;
  requestLineId: string | null;
  boqItemId: string | null;
  itemCode: string | null;
  itemName: string | null;
  costCode: string | null;
  description: string;
  unit: string | null;
  quantity: string;
  rate: Money;
  gstPercent: Money;
  amount: Money;
  gst: Money;
  total: Money;
  receivedQty: string;
  executed: string;
  invoicedQty: string;
  overBudgetRate: boolean;
  overBudgetQuantity: boolean;
}
export interface VendorOrder {
  id: string;
  code: string;
  partyId: string;
  vendorName: string;
  type: string;
  status: "draft" | "submitted" | "approved" | "sent" | "closed" | "cancelled";
  issueDate: string;
  dueDate: string | null;
  requestId: string | null;
  requestCode: string | null;
  proposalCode: string | null;
  billingEntity: string | null;
  shippingAddress: string | null;
  contactName: string | null;
  creditDays: number;
  note: string | null;
  lineCount: number;
  amount: Money;
  gst: Money;
  total: Money;
  invoiced: Money;
  paid: Money;
  outstanding: Money;
  progress: number;
  delayDays: number;
  lines?: OrderLine[];
}
export interface InvoiceLine {
  id: string;
  orderLineId: string;
  description: string;
  unit: string | null;
  quantity: string;
  rate: Money;
  gstPercent: Money;
  amount: Money;
  gst: Money;
  total: Money;
  orderedQty: string;
  receivedQty: string;
  executed: string;
  billedElsewhere: string;
  short: boolean;
}
export interface VendorInvoice {
  id: string;
  code: string;
  orderId: string;
  orderCode: string;
  vendorName: string;
  kind: "invoice" | "credit_note";
  vendorInvoiceNumber: string;
  invoiceDate: string;
  dueDate: string | null;
  status: "draft" | "submitted" | "approved" | "rejected" | "cancelled";
  note: string | null;
  amount: Money;
  gst: Money;
  total: Money;
  paid: Money;
  /** Taken off by the order's approved credit notes. */
  credited: Money;
  outstanding: Money;
  match: "matched" | "short";
  lines?: InvoiceLine[];
}
export type PayStatus = "draft" | "submitted" | "approved" | "paid" | "rejected" | "cancelled";
export interface VendorPayment {
  id: string;
  code: string;
  invoiceId: string;
  invoiceCode: string;
  vendorInvoiceNumber: string;
  orderCode: string;
  vendorName: string;
  amount: Money;
  status: PayStatus;
  note: string | null;
  paidOn: string | null;
  reference: string | null;
}
export interface Expense {
  id: string;
  code: string;
  category: string;
  categoryName: string | null;
  categoryLabel: string;
  partyName: string | null;
  description: string;
  amount: Money;
  expenseDate: string;
  incurredBy: string | null;
  status: PayStatus;
  paidOn: string | null;
  reference: string | null;
}
export interface ScopeItem {
  boqItemId: string;
  itemCode: string;
  itemName: string;
  unit: string | null;
  orderedQty: string;
  ordered: Money;
  budgetQty: string | null;
  budget: Money;
  orders: number;
}
export interface VendorScope {
  partyId: string;
  vendorName: string;
  ordered: Money;
  items: ScopeItem[];
}
export interface ProgressReportOrder {
  orderId: string;
  orderCode: string;
  vendorName: string;
  status: string;
  dueDate: string | null;
  delayDays: number;
  progress: number;
  lines: { id: string; description: string; unit: string | null; quantity: string; receivedQty: string; executed: string }[];
}
export interface ProgressEntry {
  id: string;
  lineDescription: string;
  kind: "received" | "executed";
  quantity: string;
  recordedOn: string;
  note: string | null;
  recordedBy: string | null;
}

// ---------- Sell side ----------

export interface ProposalLine {
  id: string;
  boqItemId: string;
  itemCode: string;
  itemName: string;
  unit: string | null;
  quantity: string;
  rate: Money;
  gstPercent: Money;
  amount: Money;
  gst: Money;
  total: Money;
}
export interface ClientProposal {
  id: string;
  code: string;
  title: string;
  status: "draft" | "submitted" | "approved" | "sent" | "accepted" | "declined";
  validUntil: string | null;
  note: string | null;
  sentOn: string | null;
  decidedOn: string | null;
  decisionNote: string | null;
  lineCount: number;
  amount: Money;
  gst: Money;
  total: Money;
  lines?: ProposalLine[];
}
export interface ClientOrder {
  id: string;
  code: string;
  proposalId: string | null;
  proposalCode: string | null;
  reference: string;
  orderDate: string;
  amount: Money;
  billed: Money;
  balance: Money;
  note: string | null;
  status: "active" | "closed" | "cancelled";
}
export interface ClientInvoice {
  id: string;
  code: string;
  billId: string;
  billNumber: number;
  clientOrderId: string | null;
  orderCode: string | null;
  invoiceDate: string;
  dueDate: string | null;
  taxable: Money;
  gstPercent: Money;
  gst: Money;
  total: Money;
  payable: Money;
  received: Money;
  outstanding: Money;
  status: "draft" | "issued" | "cancelled";
  note: string | null;
}
export interface InvoiceableBill {
  id: string;
  number: number;
  certifiedOn: string | null;
  taxable: Money;
  netPayable: Money;
}
export interface ClientPayment {
  id: string;
  amount: Money;
  receivedOn: string;
  reference: string | null;
  note: string | null;
  invoiceId: string | null;
  invoiceCode: string | null;
  billNumber: number | null;
  /** Set on the negative entry that takes a payment back. */
  reversalOf: string | null;
  /** True on a payment that was taken back. */
  reversed: boolean;
  /** Set on the entries that deduct a negative bill from a later one: the other bill of the pair. */
  setOffBillId: string | null;
}
