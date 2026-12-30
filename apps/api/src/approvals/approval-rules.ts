/**
 * Pure rules of the approval engine (ADR 0011, ADR 0019): who may decide a step. The amount rules live in
 * @pmis/shared, so screens preview the same steps the API picks.
 * Kept free of the database so they are unit tested on their own.
 */
import { type Access, ADMIN_ROLE, type ApprovalAction, can, type ModuleKey, resolveLabel } from "@pmis/shared";

export { compareAmounts, stepsForAmount } from "@pmis/shared";

export interface StepApprover {
  approverRole: string | null;
  approverId: string | null;
}

export interface Actor {
  identityId: string | null;
  access: Pick<Access, "role" | "allProjects" | "permissions">;
  /** Whether the actor is a member of the request's project. */
  projectMember: boolean;
}

/** The module action a decision needs: approve to approve, reject to reject or ask for changes. */
export const decisionAction = (action: ApprovalAction) => (action === "approve" ? "approve" : "reject");

/**
 * Whether a person is an approver of a step: the named person or anyone with the role, in both cases someone who can
 * open the project (a project member, or a role that sees every project), and whose role has approve on the record's
 * module. Without approve, a role named in a workflow gets no approval tasks.
 *
 * An admin is an approver of every step, role or named person, because the admin role always has every action and
 * every project (ADR 0019, amended 2026-12-15 in ADR 0011): a project manager alone on a project can have their work
 * approved, and a step does not get stuck when its named person leaves. Admins are asked (given the task) only when
 * nobody the step names can decide it (approvers in approvals.service.ts).
 */
export function isApprover(step: StepApprover, actor: Actor, module: ModuleKey): boolean {
  if (actor.access.role.key === ADMIN_ROLE) return true;
  const onProject = actor.access.allProjects || actor.projectMember;
  if (!onProject || !can(actor.access, module, "approve")) return false;
  if (step.approverId) return actor.identityId === step.approverId;
  return actor.access.role.key === step.approverRole;
}

/**
 * Null when the actor may decide the step; otherwise the reason they may not. The submitter never decides their own
 * request, not even an admin, and neither does the maker of a maker-checker record someone else submitted (`maker`).
 * `roleName` names a custom approver role; system roles use their label.
 */
export function decisionRefusal(
  step: StepApprover,
  actor: Actor,
  submittedBy: string,
  opts: { module: ModuleKey; action?: ApprovalAction; roleName?: string | null; maker?: { ids: string[]; refusal: string } | null },
): string | null {
  if (actor.identityId === submittedBy) return "You submitted this request, so someone else must decide it.";
  if (opts.maker && opts.maker.ids.includes(actor.identityId!)) return opts.maker.refusal;
  const roleLabel = (opts.roleName ?? resolveLabel(step.approverRole ?? "")).toLowerCase();
  const adminLabel = resolveLabel(ADMIN_ROLE).toLowerCase();
  if (!isApprover(step, actor, opts.module)) {
    if (step.approverId) {
      if (actor.identityId !== step.approverId) return `Only the named approver or an ${adminLabel} can decide this step.`;
      if (!(actor.access.allProjects || actor.projectMember)) return "You are the named approver, but not a member of this project.";
      return "You are the named approver, but your role does not allow approving these records.";
    }
    if (actor.access.role.key === step.approverRole && (actor.access.allProjects || actor.projectMember)) return `Your role (${roleLabel}) does not allow approving these records.`;
    if (step.approverRole === ADMIN_ROLE) return `Only an ${adminLabel} can decide this step.`;
    return `Only a ${roleLabel} on this project or an ${adminLabel} can decide this step.`;
  }
  if (opts.action && opts.action !== "approve" && !can(actor.access, opts.module, decisionAction(opts.action))) return "Your role does not allow rejecting these records.";
  return null;
}
