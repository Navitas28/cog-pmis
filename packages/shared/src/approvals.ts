/**
 * Approval engine contracts (domain model 17, ADR 0011): workflow definitions, decisions and request states.
 * Shared by the API and the web app.
 */
import { z } from "zod";
import { ungroup } from "./decimal.js";

/** What an approver can do with a pending step. Hold and delegate come later (docs/shortcuts.md). */
export const APPROVAL_ACTIONS = ["approve", "reject", "request_changes"] as const;
export type ApprovalAction = (typeof APPROVAL_ACTIONS)[number];

/** A request is pending until a step rejects it or asks for changes, or until every step approves it. */
export const APPROVAL_REQUEST_STATUSES = ["pending", "approved", "rejected", "changes_requested"] as const;
export type ApprovalRequestStatus = (typeof APPROVAL_REQUEST_STATUSES)[number];

/** waiting: a later step not reached yet; pending: the step deciding now; the rest are decisions. */
export const APPROVAL_STEP_STATUSES = ["waiting", "pending", "approved", "rejected", "changes_requested"] as const;
export type ApprovalStepStatus = (typeof APPROVAL_STEP_STATUSES)[number];

/** Task entity type of the tasks the engine creates for approvers; the entity id is the approval request id. */
export const APPROVAL_TASK_ENTITY = "approval_request";

/**
 * Who decides a step: anyone with the role on the project (a role that sees every project: anyone with it in the
 * tenant), or one person. Either way only with approve on the record's module (ADR 0019).
 */
export const approverRule = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("role"), role: z.string().trim().min(1, "Choose a role").max(60) }),
  z.object({ kind: z.literal("person"), identityId: z.string().uuid("Choose a person") }),
]);
export type ApproverRule = z.infer<typeof approverRule>;

/** A money amount in major units as a decimal string with at most two decimals, for example "1000000" or "2500.50". */
export const amountText = z.string().trim().overwrite(ungroup).regex(/^\d{1,18}(\.\d{1,2})?$/, { message: "Enter an amount such as 1000000 or 2500.50", abort: true });

export const approvalStepDef = z.object({
  name: z.string().trim().min(1, "Give the step a name").max(60),
  approver: approverRule,
  /** The step applies only when the submitted amount is at least this. Null: always applies. */
  minAmount: amountText.nullable(),
});
export type ApprovalStepDef = z.infer<typeof approvalStepDef>;

/** A tenant's workflow for one record type. Steps run in order. At least one step applies to every amount, so nothing is approved without a second person. */
export const approvalWorkflowInput = z.object({
  steps: z
    .array(approvalStepDef)
    .min(1, "A workflow needs at least one step")
    .max(10, "A workflow can have at most 10 steps")
    .refine((steps) => steps.some((s) => s.minAmount === null), "At least one step must apply to every amount"),
});
export type ApprovalWorkflowInput = z.infer<typeof approvalWorkflowInput>;

/** A decision on the pending step. Rejecting or asking for changes needs a comment, so the submitter knows why. */
export const approvalDecisionInput = z
  .object({ action: z.enum(APPROVAL_ACTIONS), comment: z.string().trim().max(2000).optional() })
  .refine((d) => d.action === "approve" || !!d.comment, { message: "Say why in a comment", path: ["comment"] });
export type ApprovalDecisionInput = z.infer<typeof approvalDecisionInput>;

/** Optional note from the submitter. */
export const approvalSubmitInput = z.object({ note: z.string().trim().max(2000).optional() });

/** Splits a decimal string into sign, integer digits and fraction digits, without leading or trailing zeros. */
function decimalParts(v: string) {
  const t = v.trim();
  const negative = t.startsWith("-");
  const [int = "", frac = ""] = t.replace(/^[-+]/, "").split(".");
  return { negative, int: int.replace(/^0+/, ""), frac: frac.replace(/0+$/, "") };
}

/** Compares two decimal amounts exactly (numeric values from Postgres can exceed floating point precision). */
export function compareAmounts(a: string, b: string): -1 | 0 | 1 {
  const x = decimalParts(a);
  const y = decimalParts(b);
  const xNeg = x.negative && !!(x.int || x.frac);
  const yNeg = y.negative && !!(y.int || y.frac);
  if (xNeg !== yNeg) return xNeg ? -1 : 1;
  let r: -1 | 0 | 1 = 0;
  if (x.int.length !== y.int.length) r = x.int.length < y.int.length ? -1 : 1;
  else if (x.int !== y.int) r = x.int < y.int ? -1 : 1;
  else {
    const len = Math.max(x.frac.length, y.frac.length);
    const xf = x.frac.padEnd(len, "0");
    const yf = y.frac.padEnd(len, "0");
    if (xf !== yf) r = xf < yf ? -1 : 1;
  }
  return xNeg ? ((-r || 0) as -1 | 0 | 1) : r;
}

/**
 * The steps a submission goes through, in workflow order. A step with a minimum amount applies only when the
 * submitted amount reaches it; a record without an amount skips such steps.
 */
export function stepsForAmount<S extends Pick<ApprovalStepDef, "minAmount">>(steps: S[], amount: string | null): S[] {
  return steps.filter((s) => s.minAmount === null || (amount !== null && compareAmounts(amount, s.minAmount) >= 0));
}
