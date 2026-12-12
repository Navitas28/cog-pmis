/**
 * Pure rules of the approval engine (ADR 0011): who may decide a step. The amount rules live in @pmis/shared, so
 * screens preview the same steps the API picks.
 * Kept free of the database so they are unit tested on their own.
 */
import { resolveLabel } from "@pmis/shared";

export { compareAmounts, stepsForAmount } from "@pmis/shared";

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

/**
 * Whether a person is an approver of a step: the named person or anyone with the role, and in both cases someone
 * who can open the project (a project member, or an admin).
 */
export function isApprover(step: StepApprover, actor: Actor): boolean {
  const onProject = actor.role === "admin" || actor.projectMember;
  if (step.approverId) return actor.identityId === step.approverId && onProject;
  return actor.role === step.approverRole && onProject;
}

/** Null when the actor may decide the step; otherwise the reason they may not. The submitter never decides their own request. */
export function decisionRefusal(step: StepApprover, actor: Actor, submittedBy: string): string | null {
  if (actor.identityId === submittedBy) return "You submitted this request, so someone else must decide it.";
  if (isApprover(step, actor)) return null;
  if (step.approverId) return actor.identityId === step.approverId ? "You are the named approver, but not a member of this project." : "Only the named approver can decide this step.";
  return `Only a ${resolveLabel(step.approverRole ?? "").toLowerCase()} on this project can decide this step.`;
}
