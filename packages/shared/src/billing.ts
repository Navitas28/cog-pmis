/**
 * Measurement book, payment terms and running bills (domain model 13, ADR 0013), shared by the API and the web app.
 * Quantities and money travel as decimal strings and are computed exactly (decimal.ts), never as floating point.
 */
import { z } from "zod";
import { decimal, ungroup } from "./decimal.js";

/** A calendar date as YYYY-MM-DD that exists (not 2026-02-31). Shared with the other modules that take dates. */
export const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, { message: "Enter a date", abort: true })
  .refine((d) => !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().startsWith(d), "Not a real date");
/** A quantity with at most 4 decimals; negative only where a correction is allowed. */
const quantityText = z.string().trim().overwrite(ungroup).regex(/^-?\d{1,15}(\.\d{1,4})?$/, { message: "Enter a quantity such as 120 or 12.5", abort: true });
const positiveQuantityText = z.string().trim().overwrite(ungroup).regex(/^\d{1,15}(\.\d{1,4})?$/, { message: "Enter a quantity of 0 or more, such as 120 or 12.5", abort: true });
const moneyText = z.string().trim().overwrite(ungroup).regex(/^\d{1,15}(\.\d{1,2})?$/, { message: "Enter an amount such as 150000 or 1500.50", abort: true });
const percentText = z
  .string()
  .trim()
  .regex(/^\d{1,3}(\.\d{1,2})?$/, { message: "Enter a percentage such as 5 or 2.5", abort: true })
  .refine((p) => decimal.cmp(p, "100") <= 0, "A percentage can be at most 100");
/** One measurement dimension (nos, length, breadth, height): up to 4 decimals; nos may be negative for a deduction. */
const dimensionText = z.string().trim().overwrite(ungroup).regex(/^-?\d{1,9}(\.\d{1,4})?$/, { message: "Enter a number such as 2 or 3.45", abort: true });

// ---------- Measurement book ----------

/** draft: being recorded; submitted: waiting for the checker (approval engine); approved: counts as measured; rejected: kept, never counts. */
export const MEASUREMENT_STATUSES = ["draft", "submitted", "approved", "rejected"] as const;
export type MeasurementStatus = (typeof MEASUREMENT_STATUSES)[number];

/**
 * One row of a measurement: either dimensions (any of nos, length, breadth, height; their product is the quantity)
 * or a quantity written directly. A deduction (an opening) is a row with negative nos.
 */
export const measurementRowInput = z
  .object({
    description: z.string().trim().max(200).optional(),
    nos: dimensionText.optional(),
    length: dimensionText.optional(),
    breadth: dimensionText.optional(),
    height: dimensionText.optional(),
    quantity: quantityText.optional(),
  })
  .refine((r) => [r.nos, r.length, r.breadth, r.height].some((d) => d !== undefined) !== (r.quantity !== undefined), "Enter the dimensions or the quantity of each row, not both");
export type MeasurementRowInput = z.infer<typeof measurementRowInput>;

/** The quantity of a measurement row: the product of its dimensions, rounded to 4 decimals, or its quantity. */
export function measurementRowQuantity(r: MeasurementRowInput): string {
  const dims = [r.nos, r.length, r.breadth, r.height].filter((d): d is string => d !== undefined && d !== "");
  return dims.length ? decimal.product(dims, 4) : decimal.norm(r.quantity ?? "0");
}

/** Total quantity of a measurement: the sum of its rows. */
export function measurementQuantity(rows: MeasurementRowInput[]): string {
  return decimal.sum(rows.map(measurementRowQuantity));
}

export const measurementInput = z
  .object({
    allocationId: z.string().uuid("Choose where the work was measured"),
    measuredOn: isoDate,
    rows: z.array(measurementRowInput).min(1, "Add at least one row").max(200),
    /** Linear work: the measured stretch, in metres along the alignment. */
    fromChainage: z.number().min(0).optional(),
    toChainage: z.number().min(0).optional(),
    /** Required when the total is negative (a correction). */
    note: z.string().trim().max(1000).optional(),
  })
  .refine((m) => (m.fromChainage === undefined) === (m.toChainage === undefined), { message: "Enter both ends of the measured stretch", path: ["toChainage"] })
  .refine((m) => m.fromChainage === undefined || m.toChainage === undefined || m.toChainage >= m.fromChainage, { message: "The stretch must end after it starts", path: ["toChainage"] })
  .refine((m) => decimal.cmp(measurementQuantity(m.rows), "0") !== 0, { message: "The measured quantity cannot be zero", path: ["rows"] })
  .refine((m) => decimal.cmp(measurementQuantity(m.rows), "0") > 0 || (m.note ?? "").length >= 3, { message: "A correction (negative quantity) needs a note of at least 3 characters", path: ["note"] });
export type MeasurementInput = z.infer<typeof measurementInput>;

/** Shown as M-001: numbered per project. */
export const measurementCode = (n: number) => `M-${String(n).padStart(3, "0")}`;

// ---------- Payment terms ----------

export const RETENTION_RELEASE_EVENTS = ["completion", "defect_liability_end"] as const;
export type RetentionReleaseEvent = (typeof RETENTION_RELEASE_EVENTS)[number];

/**
 * Payment terms of a contract (domain model 10.1), copied to each bill when it is created, so a later change never
 * rewrites past bills. Certification days run from the claim to the customer's certificate (an expectation the cash
 * forecast uses), credit days from certification to receipt. Retention is held on each bill's amount and
 * released in tranches (percent of the retention held) at completion and at the end of the defect liability period.
 * A mobilisation advance is recovered at a percentage of each bill until repaid.
 */
export const paymentTerms = z
  .object({
    /** Days the customer takes to certify a claim; the cash forecast dates certification of bills not yet certified with it (ADR 0015). */
    certificationDays: z.number().int("Certification days are whole days").min(0, "Certification days cannot be negative").max(365, "At most 365 certification days").default(14),
    creditDays: z.number().int("Credit days are whole days").min(0, "Credit days cannot be negative").max(365, "At most 365 credit days"),
    retentionPercent: percentText,
    retentionRelease: z
      .array(z.object({ percent: percentText, event: z.enum(RETENTION_RELEASE_EVENTS) }))
      .min(1, "Say when retention is released")
      .max(4),
    defectLiabilityMonths: z.number().int("Use whole months").min(0, "The defect liability period cannot be negative").max(120, "At most 120 months"),
    advanceAmount: moneyText,
    advanceRecoveryPercent: percentText,
  })
  .refine((t) => decimal.cmp(decimal.sum(t.retentionRelease.map((r) => r.percent)), "100") === 0, { message: "Retention release tranches must add up to 100%", path: ["retentionRelease"] })
  .refine((t) => decimal.cmp(t.advanceAmount, "0") === 0 || decimal.cmp(t.advanceRecoveryPercent, "0") > 0, { message: "Give the recovery percentage of the advance", path: ["advanceRecoveryPercent"] });
export type PaymentTerms = z.infer<typeof paymentTerms>;

/** Terms of a contract nobody has set terms on yet. */
export const DEFAULT_PAYMENT_TERMS: PaymentTerms = {
  certificationDays: 14,
  creditDays: 30,
  retentionPercent: "0",
  retentionRelease: [
    { percent: "50", event: "completion" },
    { percent: "50", event: "defect_liability_end" },
  ],
  defectLiabilityMonths: 12,
  advanceAmount: "0",
  advanceRecoveryPercent: "0",
};

// ---------- Running bills ----------

/**
 * draft: prepared, claims editable; submitted: waiting for internal approval (approval engine); claimed: approved
 * and sent to the customer; certified: the customer's certification is recorded. A rejected or returned
 * submission goes back to draft.
 */
export const BILL_STATUSES = ["draft", "submitted", "claimed", "certified"] as const;
export type BillStatus = (typeof BILL_STATUSES)[number];

export const billCreateInput = z
  .object({
    billDate: isoDate,
    /** Approved measurements dated up to this day are billed. Defaults to the bill date. */
    measuredUpTo: isoDate.optional(),
  })
  .refine((b) => !b.measuredUpTo || b.measuredUpTo <= b.billDate, { message: "Measurements billed cannot be dated after the bill", path: ["measuredUpTo"] });
export type BillCreateInput = z.infer<typeof billCreateInput>;

/** Claimed up-to-date quantities of a draft bill's lines. Lines left out keep their claim. */
export const billClaimsInput = z.object({
  lines: z.array(z.object({ lineId: z.string().uuid(), claimedQuantity: positiveQuantityText })).min(1).max(5000),
});
export type BillClaimsInput = z.infer<typeof billClaimsInput>;

/**
 * The customer's certification of a claimed bill. Lines left out are certified as claimed. A line certified below
 * its claim needs a certification reason (and a comment where the reason asks for one).
 */
export const billCertifyInput = z.object({
  certifiedOn: isoDate,
  reference: z.string().trim().max(120).optional(),
  lines: z
    .array(
      z.object({
        lineId: z.string().uuid(),
        certifiedQuantity: positiveQuantityText,
        reason: z.string().max(40).optional(),
        comment: z.string().trim().max(500).optional(),
      }),
    )
    .max(5000)
    .default([]),
});
export type BillCertifyInput = z.infer<typeof billCertifyInput>;

/** Money received from the customer: against a certified bill, or (a mobilisation advance) with a note and no bill. */
export const receiptInput = z
  .object({
    billId: z.string().uuid().optional(),
    amount: moneyText.refine((a) => decimal.cmp(a, "0") > 0, "The amount must be more than 0"),
    receivedOn: isoDate,
    reference: z.string().trim().max(120).optional(),
    note: z.string().trim().max(500).optional(),
  })
  .refine((r) => r.billId || (r.note ?? "").length >= 3, { message: "Say what a receipt without a bill is for, such as the mobilisation advance", path: ["note"] });
export type ReceiptInput = z.infer<typeof receiptInput>;

/** Why a recorded payment is taken back. */
export const receiptReversalInput = z.object({ reason: z.string().trim().min(3, "Say why the payment is reversed").max(300) });
export type ReceiptReversalInput = z.infer<typeof receiptReversalInput>;

/** Why a recorded certification is undone. */
export const billReopenInput = z.object({ reason: z.string().trim().min(3, "Say why the certification is undone").max(300) });
export type BillReopenInput = z.infer<typeof billReopenInput>;

/** Retention received back from the customer, as one amount over the bills it was held on. */
export const retentionReleaseInput = z.object({
  amount: moneyText.refine((a) => decimal.cmp(a, "0") > 0, "The amount must be more than 0"),
  receivedOn: isoDate,
  reference: z.string().trim().max(120).optional(),
  note: z.string().trim().max(500).optional(),
});
export type RetentionReleaseInput = z.infer<typeof retentionReleaseInput>;
