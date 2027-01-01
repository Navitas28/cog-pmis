/**
 * Variation contracts (domain model 10.7, ADR 0012), shared by the API and the web app.
 */
import { z } from "zod";
import { ungroup } from "./decimal.js";

/** Why a variation is raised. A fixed list for now (docs/shortcuts.md). */
export const VARIATION_REASONS = [
  { key: "customer_instruction", label: "Customer instruction" },
  { key: "design_change", label: "Design change" },
  { key: "site_condition", label: "Site condition" },
  { key: "quantity_remeasure", label: "Quantity re-measure" },
  { key: "other", label: "Other" },
] as const;
export type VariationReason = (typeof VARIATION_REASONS)[number]["key"];
const reasonKeys = VARIATION_REASONS.map((r) => r.key) as [VariationReason, ...VariationReason[]];

/** draft: being prepared; submitted: waiting for the approval engine; then approved, partly approved or rejected. */
export const VARIATION_STATUSES = ["draft", "submitted", "approved", "partly_approved", "rejected"] as const;
export type VariationStatus = (typeof VARIATION_STATUSES)[number];

/**
 * quantity: change an item's quantity (+ or -); rate: a new rate from an effective date; new_item: a non-tendered item;
 * cancel: the item is cancelled and its quantity goes to zero.
 */
export const VARIATION_LINE_KINDS = ["quantity", "rate", "new_item", "cancel"] as const;
export type VariationLineKind = (typeof VARIATION_LINE_KINDS)[number];

export const VARIATION_LINE_STATUSES = ["proposed", "approved", "rejected"] as const;
export type VariationLineStatus = (typeof VARIATION_LINE_STATUSES)[number];

/** BOQ item statuses. Confirmed items change only through variations; a proposed item is a new item on a submitted variation. */
export const BOQ_ITEM_STATUSES = ["draft", "requested", "confirmed", "proposed", "cancelled"] as const;
export type BoqItemStatus = (typeof BOQ_ITEM_STATUSES)[number];

/** Quantity with at most 4 decimals, and rate with at most 2: kept exact, never floating point. */
const quantityText = z.string().trim().overwrite(ungroup).regex(/^-?\d{1,15}(\.\d{1,4})?$/, { message: "Enter a quantity such as 120 or -12.5", abort: true });
const rateText = z.string().trim().overwrite(ungroup).regex(/^\d{1,15}(\.\d{1,2})?$/, { message: "Enter a rate such as 1150 or 1150.50", abort: true });
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, { message: "Enter a date", abort: true });

export const variationLineInput = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("quantity"), boqItemId: z.string().uuid(), quantityChange: quantityText, note: z.string().trim().max(500).optional() }),
  z.object({ kind: z.literal("rate"), boqItemId: z.string().uuid(), rate: rateText, effectiveDate: isoDate, note: z.string().trim().max(500).optional() }),
  z.object({
    kind: z.literal("new_item"),
    parentItemId: z.string().uuid().nullish(),
    code: z.string().trim().max(40).optional(),
    name: z.string().trim().min(1, "Describe the new item").max(500),
    unit: z.string().trim().min(1, "Give a unit").max(30),
    quantity: quantityText.refine((v) => Number(v) > 0, "The quantity must be above zero"),
    rate: rateText,
    note: z.string().trim().max(500).optional(),
  }),
  z.object({ kind: z.literal("cancel"), boqItemId: z.string().uuid(), note: z.string().trim().max(500).optional() }),
]);
export type VariationLineInput = z.infer<typeof variationLineInput>;

export const variationHeaderInput = z.object({
  title: z.string().trim().min(1, "Give the variation a title").max(200),
  reason: z.enum(reasonKeys),
  customerReference: z.string().trim().max(200).nullish(),
  description: z.string().trim().max(4000).nullish(),
});
export type VariationHeaderInput = z.infer<typeof variationHeaderInput>;

export const variationCreateInput = variationHeaderInput.extend({ lines: z.array(variationLineInput).max(500).optional() });
export type VariationCreateInput = z.infer<typeof variationCreateInput>;

/**
 * What the approver records for one line before approving, when the customer agreed different values: an approved
 * quantity (change) or rate, or the line rejected. Omitted fields keep the proposed values.
 */
export const variationLineDecisionInput = z.object({
  approvedQuantity: quantityText.nullish(),
  approvedRate: rateText.nullish(),
  rejected: z.boolean().optional(),
});
export type VariationLineDecisionInput = z.infer<typeof variationLineDecisionInput>;

/** Shown as V-001. */
export const variationCode = (n: number) => `V-${String(n).padStart(3, "0")}`;
