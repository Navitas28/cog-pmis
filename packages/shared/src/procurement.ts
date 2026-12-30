/**
 * Buy side (purchase requests, vendor proposals, orders, invoices, payments, expenses) and sell side documents around
 * the running bills (client proposals, client orders, client invoices), shared by the API and the web app.
 * Staff record everything on a vendor's or customer's behalf: vendors and customers do not sign in or bid (ADR 0032).
 * Quantities and money travel as decimal strings and are computed exactly (decimal.ts).
 */
import { z } from "zod";
import { OTHER_EXPENSE_CATEGORY } from "./settings.js";
import { decimal } from "./decimal.js";

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a date")
  .refine((d) => !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().startsWith(d), "Not a real date");
const quantityText = z.string().trim().regex(/^\d{1,15}(\.\d{1,4})?$/, "Enter a quantity such as 120 or 12.5");
const moneyText = z.string().trim().regex(/^\d{1,15}(\.\d{1,2})?$/, "Enter an amount such as 150000 or 1500.50");
const rateText = z.string().trim().regex(/^\d{1,15}(\.\d{1,2})?$/, "Enter a rate such as 450 or 450.50");
const percentText = z
  .string()
  .trim()
  .regex(/^\d{1,3}(\.\d{1,2})?$/, "Enter a percentage such as 18 or 2.5")
  .refine((p) => decimal.cmp(p, "100") <= 0, "A percentage can be at most 100");
const shortText = (max: number) => z.string().trim().max(max);
const optionalText = (max: number) => shortText(max).optional();

/** The kinds of document of the Order tabs and of client billing; also the segment of their detail URLs. */
export const ORDER_DOC_KINDS = ["purchase_request", "vendor_proposal", "vendor_order", "vendor_invoice", "vendor_payment", "expense"] as const;
export type OrderDocKind = (typeof ORDER_DOC_KINDS)[number];
export const CLIENT_DOC_KINDS = ["client_proposal", "client_order", "client_invoice"] as const;
export type ClientDocKind = (typeof CLIENT_DOC_KINDS)[number];

// ---------- Purchase requests ----------

/** draft: being written; submitted: in approval; approved; rejected (kept as a record); cancelled. */
export const PURCHASE_REQUEST_STATUSES = ["draft", "submitted", "approved", "rejected", "cancelled"] as const;
export type PurchaseRequestStatus = (typeof PURCHASE_REQUEST_STATUSES)[number];
export const PURCHASE_REQUEST_TYPES = ["generic", "material", "service"] as const;
export type PurchaseRequestType = (typeof PURCHASE_REQUEST_TYPES)[number];
/** How much of an approved request is on orders: nothing, part of it, all of it. */
export const FULFILMENT_STATUSES = ["pending", "partial", "fulfilled"] as const;
export type FulfilmentStatus = (typeof FULFILMENT_STATUSES)[number];

/** A line asks for a quantity of a BOQ item's work, or of something named by a cost code, never of neither. */
export const requestLineInput = z
  .object({
    boqItemId: z.string().uuid().optional(),
    costCode: optionalText(40),
    description: shortText(300).min(1, "Describe what is needed"),
    unit: optionalText(20),
    quantity: quantityText.refine((q) => decimal.cmp(q, "0") > 0, "Enter a quantity above 0"),
  })
  .refine((l) => !!l.boqItemId || !!l.costCode, "Pick a BOQ item or enter a cost code");
export type RequestLineInput = z.infer<typeof requestLineInput>;

export const purchaseRequestInput = z.object({
  name: shortText(120).min(1, "Name the request"),
  type: z.enum(PURCHASE_REQUEST_TYPES).default("generic"),
  dueDate: isoDate.optional(),
  note: optionalText(1000),
  lines: z.array(requestLineInput).min(1, "Add at least one line").max(500),
});
export type PurchaseRequestInput = z.infer<typeof purchaseRequestInput>;

// ---------- Vendor proposals (an offer a vendor sent, recorded by staff; never a bid) ----------

export const VENDOR_PROPOSAL_STATUSES = ["draft", "submitted", "approved", "rejected"] as const;
export type VendorProposalStatus = (typeof VENDOR_PROPOSAL_STATUSES)[number];

export const vendorProposalInput = z.object({
  partyId: z.string().uuid("Choose the vendor"),
  purchaseRequestId: z.string().uuid().optional(),
  title: shortText(160).min(1, "Give the proposal a title"),
  amount: moneyText,
  gstPercent: percentText.default("0"),
  receivedOn: isoDate,
  validUntil: isoDate.optional(),
  reference: optionalText(80),
  note: optionalText(2000),
});
export type VendorProposalInput = z.infer<typeof vendorProposalInput>;

// ---------- Vendor orders ----------

/** draft, submitted (in approval), approved, sent to the vendor, closed, cancelled. */
export const VENDOR_ORDER_STATUSES = ["draft", "submitted", "approved", "sent", "closed", "cancelled"] as const;
export type VendorOrderStatus = (typeof VENDOR_ORDER_STATUSES)[number];
export const VENDOR_ORDER_TYPES = ["regular", "purchase_order", "work_order"] as const;
export type VendorOrderType = (typeof VENDOR_ORDER_TYPES)[number];

export const orderLineInput = z
  .object({
    requestLineId: z.string().uuid().optional(),
    boqItemId: z.string().uuid().optional(),
    costCode: optionalText(40),
    description: shortText(300).min(1, "Describe the line"),
    unit: optionalText(20),
    quantity: quantityText.refine((q) => decimal.cmp(q, "0") > 0, "Enter a quantity above 0"),
    rate: rateText,
    gstPercent: percentText.default("0"),
  })
  .refine((l) => !!l.boqItemId || !!l.costCode, "Pick a BOQ item or enter a cost code");
export type OrderLineInput = z.infer<typeof orderLineInput>;

export const vendorOrderInput = z.object({
  partyId: z.string().uuid("Choose the vendor"),
  type: z.enum(VENDOR_ORDER_TYPES).default("regular"),
  issueDate: isoDate,
  dueDate: isoDate.optional(),
  purchaseRequestId: z.string().uuid().optional(),
  proposalId: z.string().uuid().optional(),
  billingEntity: optionalText(160),
  billingGstNumber: optionalText(30),
  shippingAddress: optionalText(300),
  contactName: optionalText(120),
  creditDays: z.number().int().min(0).max(365).default(30),
  note: optionalText(2000),
  lines: z.array(orderLineInput).min(1, "Add at least one line").max(500),
});
export type VendorOrderInput = z.infer<typeof vendorOrderInput>;

/** What happened at a line: goods received (a goods receipt) or work executed (the vendor's progress). Entries are never overwritten. */
export const ORDER_PROGRESS_KINDS = ["received", "executed"] as const;
export type OrderProgressKind = (typeof ORDER_PROGRESS_KINDS)[number];
export const orderProgressInput = z.object({
  lineId: z.string().uuid(),
  kind: z.enum(ORDER_PROGRESS_KINDS),
  quantity: quantityText.refine((q) => decimal.cmp(q, "0") > 0, "Enter a quantity above 0"),
  recordedOn: isoDate,
  note: optionalText(300),
});
export type OrderProgressInput = z.infer<typeof orderProgressInput>;

// ---------- Vendor invoices and credit notes ----------

export const VENDOR_INVOICE_STATUSES = ["draft", "submitted", "approved", "rejected", "cancelled"] as const;
export type VendorInvoiceStatus = (typeof VENDOR_INVOICE_STATUSES)[number];
export const VENDOR_INVOICE_KINDS = ["invoice", "credit_note"] as const;
export type VendorInvoiceKind = (typeof VENDOR_INVOICE_KINDS)[number];
/** matched: billed quantities are within what was received or executed; short: billed beyond that (three-way match). */
export type MatchStatus = "matched" | "short";

export const invoiceLineInput = z.object({
  orderLineId: z.string().uuid(),
  quantity: quantityText.refine((q) => decimal.cmp(q, "0") > 0, "Enter a quantity above 0"),
  /** Omitted: the order line's rate. */
  rate: rateText.optional(),
});
export const vendorInvoiceInput = z.object({
  orderId: z.string().uuid("Choose the order"),
  kind: z.enum(VENDOR_INVOICE_KINDS).default("invoice"),
  vendorInvoiceNumber: shortText(60).min(1, "Enter the vendor's invoice number"),
  invoiceDate: isoDate,
  dueDate: isoDate.optional(),
  note: optionalText(1000),
  lines: z.array(invoiceLineInput).min(1, "Add at least one line").max(500),
});
export type VendorInvoiceInput = z.infer<typeof vendorInvoiceInput>;

// ---------- Vendor payments and expenses ----------

/** requested (draft), submitted (in approval), approved, paid, rejected, cancelled. */
export const PAYMENT_STATUSES = ["draft", "submitted", "approved", "paid", "rejected", "cancelled"] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const vendorPaymentInput = z.object({
  invoiceId: z.string().uuid("Choose the invoice to pay"),
  amount: moneyText.refine((a) => decimal.cmp(a, "0") > 0, "Enter an amount above 0"),
  note: optionalText(500),
});
export type VendorPaymentInput = z.infer<typeof vendorPaymentInput>;

/** The payment entry: the money has gone out. */
export const paymentEntryInput = z.object({
  paidOn: isoDate,
  reference: optionalText(80),
});
export type PaymentEntryInput = z.infer<typeof paymentEntryInput>;

export const expenseInput = z
  .object({
    /** A key of the project's expense categories (settings `expenseCategories`); the server checks it. */
    category: z.string().trim().min(1, "Choose a category").max(40),
    /** The name of the cost, for the "Other" category only. */
    categoryName: optionalText(60),
    partyId: z.string().uuid().optional(),
    description: shortText(300).min(1, "Describe the expense"),
    amount: moneyText.refine((a) => decimal.cmp(a, "0") > 0, "Enter an amount above 0"),
    expenseDate: isoDate,
    /** The person the expense was for, when someone other than the one recording it. */
    incurredBy: optionalText(120),
  })
  .refine((e) => e.category !== OTHER_EXPENSE_CATEGORY || !!e.categoryName, { message: "Name the category", path: ["categoryName"] });
export type ExpenseInput = z.infer<typeof expenseInput>;

// ---------- Client proposals, orders and invoices ----------

/** draft; submitted (in approval inside the company); approved (may be sent); sent; accepted or declined by the customer. */
export const CLIENT_PROPOSAL_STATUSES = ["draft", "submitted", "approved", "sent", "accepted", "declined"] as const;
export type ClientProposalStatus = (typeof CLIENT_PROPOSAL_STATUSES)[number];

export const proposalLineInput = z.object({
  boqItemId: z.string().uuid("Choose the BOQ item"),
  quantity: quantityText.refine((q) => decimal.cmp(q, "0") > 0, "Enter a quantity above 0"),
  rate: rateText,
  gstPercent: percentText.default("0"),
});
export const clientProposalInput = z.object({
  title: shortText(160).min(1, "Give the proposal a title"),
  validUntil: isoDate.optional(),
  note: optionalText(2000),
  lines: z.array(proposalLineInput).min(1, "Add at least one line").max(1000),
});
export type ClientProposalInput = z.infer<typeof clientProposalInput>;

/** The customer's decision on a sent proposal, recorded by staff. */
export const proposalDecisionInput = z.object({ decision: z.enum(["accepted", "declined"]), decidedOn: isoDate, note: optionalText(500) });
export type ProposalDecisionInput = z.infer<typeof proposalDecisionInput>;

export const CLIENT_ORDER_STATUSES = ["active", "closed", "cancelled"] as const;
export type ClientOrderStatus = (typeof CLIENT_ORDER_STATUSES)[number];
export const clientOrderInput = z.object({
  proposalId: z.string().uuid().optional(),
  reference: shortText(80).min(1, "Enter the customer's order reference"),
  orderDate: isoDate,
  amount: moneyText.refine((a) => decimal.cmp(a, "0") > 0, "Enter an amount above 0"),
  note: optionalText(1000),
});
export type ClientOrderInput = z.infer<typeof clientOrderInput>;

export const CLIENT_INVOICE_STATUSES = ["draft", "issued", "cancelled"] as const;
export type ClientInvoiceStatus = (typeof CLIENT_INVOICE_STATUSES)[number];
/** An invoice is issued for a certified running bill: the amount that bill certified, plus tax. */
export const clientInvoiceInput = z.object({
  billId: z.string().uuid("Choose the certified bill"),
  clientOrderId: z.string().uuid().optional(),
  invoiceDate: isoDate,
  gstPercent: percentText.default("18"),
  note: optionalText(500),
});
export type ClientInvoiceInput = z.infer<typeof clientInvoiceInput>;

/** A payment from the customer against an issued invoice. */
export const clientPaymentInput = z.object({
  invoiceId: z.string().uuid("Choose the invoice"),
  amount: moneyText.refine((a) => decimal.cmp(a, "0") > 0, "Enter an amount above 0"),
  receivedOn: isoDate,
  reference: optionalText(80),
  note: optionalText(300),
});
export type ClientPaymentInput = z.infer<typeof clientPaymentInput>;

/** The day a proposal went to the customer. */
export const proposalSendInput = z.object({ sentOn: isoDate });

// ---------- Math ----------

/** Amount of a line before tax and the tax on it. */
export function lineAmounts(quantity: string, rate: string, gstPercent: string): { base: string; gst: string; total: string } {
  const base = decimal.round(decimal.product([quantity, rate], 4), 2);
  const gst = decimal.percentOf(base, gstPercent);
  return { base, gst, total: decimal.add(base, gst) };
}

/** Fulfilment of a request from the quantity requested and the quantity on orders. */
export function fulfilmentOf(requested: string, ordered: string): FulfilmentStatus {
  if (decimal.cmp(ordered, "0") <= 0) return "pending";
  return decimal.cmp(ordered, requested) >= 0 ? "fulfilled" : "partial";
}

/** Tax and total of an invoice on an amount. */
export function taxOn(taxable: string, gstPercent: string): { gst: string; total: string } {
  const gst = decimal.percentOf(taxable, gstPercent);
  return { gst, total: decimal.add(taxable, gst) };
}
