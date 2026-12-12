/**
 * Pure rules of the approval engine (ADR 0011): which steps a submission gets, and who may decide a step.
 * Kept free of the database so they are unit tested on their own.
 */
import { type ApprovalStepDef, resolveLabel } from "@pmis/shared";

/** Splits a decimal string into sign, integer digits and fraction digits, without leading or trailing zeros. */
function parts(v: string) {
  const t = v.trim();
  const negative = t.startsWith("-");
  const [int = "", frac = ""] = t.replace(/^[-+]/, "").split(".");
  return { negative, int: int.replace(/^0+/, ""), frac: frac.replace(/0+$/, "") };
}

/** Compares two decimal amounts exactly (numeric values from Postgres can exceed floating point precision). */
export function compareAmounts(a: string, b: string): -1 | 0 | 1 {
  const x = parts(a);
  const y = parts(b);
  const xZero = !x.int && !x.frac;
  const yZero = !y.int && !y.frac;
  const xNeg = x.negative && !xZero;
  const yNeg = y.negative && !yZero;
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

export interface StepApprover {
  approverRole: string | null;
  approverId: string | null;
}

export interface Actor {
  identityId: string | null;
  role: string;
  /** Whether the actor is a member of the request's project. */
  projectMember: boolean;
}

/** Whether a person is an approver of a step: the named person, or the role on the project (any admin for admin steps). */
export function isApprover(step: StepApprover, actor: Actor): boolean {
  if (step.approverId) return actor.identityId === step.approverId;
  return actor.role === step.approverRole && (step.approverRole === "admin" || actor.projectMember);
}

/** Null when the actor may decide the step; otherwise the reason they may not. The submitter never decides their own request. */
export function decisionRefusal(step: StepApprover, actor: Actor, submittedBy: string): string | null {
  if (actor.identityId === submittedBy) return "You submitted this request, so someone else must decide it.";
  if (isApprover(step, actor)) return null;
  if (step.approverId) return "Only the named approver can decide this step.";
  return `Only a ${resolveLabel(step.approverRole ?? "").toLowerCase()} on this project can decide this step.`;
}
