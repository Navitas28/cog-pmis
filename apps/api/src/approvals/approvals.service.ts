import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import {
  ADMIN_ROLE,
  APPROVAL_TASK_ENTITY,
  type ApprovalDecisionInput,
  type ApprovalRequestStatus,
  type ApprovalStepDef,
  type ApprovalStepStatus,
  type ApprovalWorkflowInput,
  type ApproverRule,
  type ModuleKey,
} from "@pmis/shared";
import { and, asc, eq, sql } from "drizzle-orm";
import { AuditService } from "../common/audit.service";
import { InjectDb, type Db } from "../common/db.module";
import { isUuid } from "../common/ids";
import type { RequestContext } from "../common/request-context";
import { approvalRequests, approvalSteps, approvalWorkflows } from "../db/schema";
import { ProjectAccessService } from "../projects/project-access.service";
import { TasksService } from "../tasks/tasks.service";
import { type ApprovalRequestRef, ApprovalRegistry, type Tx } from "./approval-registry";
import { decisionRefusal, stepsForAmount, type StepApprover } from "./approval-rules";

export interface ApprovalStepView {
  position: number;
  name: string;
  approver: ApproverRule & { name?: string };
  minAmount: string | null;
  status: ApprovalStepStatus;
  decidedBy: { id: string; name: string } | null;
  decidedAt: string | null;
  comment: string | null;
}

export interface ApprovalRequestView {
  id: string;
  projectId: string;
  projectName: string;
  recordType: string;
  labelKey: string;
  recordId: string;
  title: string;
  amount: string | null;
  status: ApprovalRequestStatus;
  note: string | null;
  submittedBy: { id: string; name: string };
  submittedAt: string;
  decidedAt: string | null;
  steps: ApprovalStepView[];
  /** Whether the caller may decide the pending step, and if not, why. */
  canDecide: boolean;
  cannotDecideReason: string | null;
  /**
   * The people who can decide the pending step now, without the submitter: so a submitter sees whom it waits for, and
   * that nobody can decide it when nobody can. Only on a single request; empty when it is decided.
   */
  waitingOn?: { id: string; name: string }[];
}

export interface WorkflowView {
  recordType: string;
  labelKey: string;
  /** Module whose approve action makes a role an approver of these records (ADR 0019). */
  module: ModuleKey;
  /** A role approver carries the role's name when it is a custom role; system roles are named by their label. */
  steps: (ApprovalStepDef & { approver: ApproverRule & { name?: string } })[];
  /** True when the tenant has no workflow of its own and the record type's default applies. */
  isDefault: boolean;
  defaultSteps: ApprovalStepDef[];
}

const OUTCOME: Record<ApprovalDecisionInput["action"], ApprovalStepStatus & ApprovalRequestStatus> = {
  approve: "approved",
  reject: "rejected",
  request_changes: "changes_requested",
};

const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : v === null || v === undefined ? null : String(v));

/** Postgres unique violation, unwrapped from drizzle's query error. */
const isUniqueViolation = (e: unknown) => {
  const err = e as { code?: string; cause?: { code?: string } };
  return err?.code === "23505" || err?.cause?.code === "23505";
};

/**
 * The approval engine (domain model 17, ADR 0011). One engine for every approvable record: it picks the steps from
 * the tenant's workflow, creates tasks for each step's approvers, records every decision, and tells the record's
 * module (through ApprovalRegistry) when the request is approved, rejected or sent back for changes.
 */
@Injectable()
export class ApprovalsService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly registry: ApprovalRegistry,
    private readonly access: ProjectAccessService,
    private readonly audit: AuditService,
    private readonly tasks: TasksService,
  ) {}

  // ---------- Workflows ----------

  private async tenantSteps(tenantId: string, recordType: string, tx: Tx | Db = this.db): Promise<ApprovalStepDef[] | null> {
    const [row] = await tx
      .select({ steps: approvalWorkflows.steps })
      .from(approvalWorkflows)
      .where(and(eq(approvalWorkflows.tenantId, tenantId), eq(approvalWorkflows.recordType, recordType)));
    return row?.steps ?? null;
  }

  async listWorkflows(ctx: RequestContext): Promise<WorkflowView[]> {
    return Promise.all(this.registry.all().map((t) => this.workflowView(ctx, t.recordType)));
  }

  private async workflowView(ctx: RequestContext, recordType: string): Promise<WorkflowView> {
    const type = this.registry.get(recordType);
    const own = await this.tenantSteps(ctx.tenantId, recordType);
    const steps = own ?? type.defaultSteps;
    const ids = steps.flatMap((s) => (s.approver.kind === "person" ? [s.approver.identityId] : []));
    const names = await this.identityNames(ctx.tenantId, ids);
    const roles = await this.roleNames(ctx.tenantId);
    return {
      recordType,
      labelKey: type.labelKey,
      module: type.module,
      steps: steps.map((s) => ({
        ...s,
        approver:
          s.approver.kind === "person"
            ? { ...s.approver, name: names.get(s.approver.identityId) ?? "Former member" }
            : { ...s.approver, ...(roles.get(s.approver.role) ? { name: roles.get(s.approver.role)! } : {}) },
      })),
      isDefault: !own,
      defaultSteps: type.defaultSteps,
    };
  }

  /** Replaces the tenant's workflow for a record type. Takes effect for the next submission; pending requests keep their steps. */
  async saveWorkflow(ctx: RequestContext, recordType: string, input: ApprovalWorkflowInput): Promise<WorkflowView> {
    this.registry.get(recordType);
    const ids = [...new Set(input.steps.flatMap((s) => (s.approver.kind === "person" ? [s.approver.identityId] : [])))];
    const names = await this.identityNames(ctx.tenantId, ids);
    if (ids.some((id) => !names.has(id))) throw new BadRequestException("An approver is not an active member of this company");
    const roles = await this.roleNames(ctx.tenantId);
    if (input.steps.some((s) => s.approver.kind === "role" && !roles.has(s.approver.role))) throw new BadRequestException("An approver role does not exist in this company");
    await this.db.transaction(async (tx) => {
      const before = await this.tenantSteps(ctx.tenantId, recordType, tx);
      this.ensureSeesThresholds(ctx, [...(before ?? []), ...input.steps]);
      await tx
        .insert(approvalWorkflows)
        .values({ tenantId: ctx.tenantId, recordType, steps: input.steps, updatedBy: ctx.identityId })
        .onConflictDoUpdate({ target: [approvalWorkflows.tenantId, approvalWorkflows.recordType], set: { steps: input.steps, updatedBy: ctx.identityId, updatedAt: new Date() } });
      await this.audit.record(ctx, { action: "update_workflow", entityType: "approval_workflow", before: { recordType, steps: before }, after: { recordType, steps: input.steps } }, tx);
    });
    return this.workflowView(ctx, recordType);
  }

  /** Removes the tenant's own workflow, so the record type's default applies again. */
  async resetWorkflow(ctx: RequestContext, recordType: string): Promise<WorkflowView> {
    this.registry.get(recordType);
    await this.db.transaction(async (tx) => {
      const before = await this.tenantSteps(ctx.tenantId, recordType, tx);
      this.ensureSeesThresholds(ctx, before ?? []);
      await tx.delete(approvalWorkflows).where(and(eq(approvalWorkflows.tenantId, ctx.tenantId), eq(approvalWorkflows.recordType, recordType)));
      if (before) await this.audit.record(ctx, { action: "reset_workflow", entityType: "approval_workflow", before: { recordType, steps: before }, after: { recordType, steps: null } }, tx);
    });
    return this.workflowView(ctx, recordType);
  }

  /**
   * Step thresholds are contract money (ADR 0019): a role without it sees them as empty, so it may not set them, nor
   * save or reset a workflow that has them, which would drop thresholds it cannot see.
   */
  private ensureSeesThresholds(ctx: RequestContext, steps: Pick<ApprovalStepDef, "minAmount">[]) {
    if (ctx.access.fields.includes("contract_money") || steps.every((s) => s.minAmount === null)) return;
    throw new ForbiddenException("This workflow has steps that apply from an amount, and your role does not show contract amounts. Ask someone who sees them to change it.");
  }

  /** Active members of the tenant, who can be named as approvers. */
  async people(ctx: RequestContext) {
    const res = await this.db.execute(sql`
      select i.id, i.name, m.role, r.name as role_name
      from memberships m join identities i on i.id = m.identity_id join roles r on r.tenant_id = m.tenant_id and r.key = m.role
      where m.tenant_id = ${ctx.tenantId} and m.active order by i.name
    `);
    return (res.rows as { id: string; name: string; role: string; role_name: string | null }[]).map((r) => ({ id: r.id, name: r.name, role: r.role, roleName: r.role_name }));
  }

  /** Role key to name for the tenant's roles; system roles have no name (their label names them). */
  private async roleNames(tenantId: string, tx: Tx | Db = this.db) {
    const res = await tx.execute(sql`select key, name from roles where tenant_id = ${tenantId}`);
    return new Map((res.rows as { key: string; name: string | null }[]).map((r) => [r.key, r.name]));
  }

  private async identityNames(tenantId: string, ids: string[], tx: Tx | Db = this.db) {
    if (!ids.length) return new Map<string, string>();
    const res = await tx.execute(sql`
      select i.id, i.name from identities i join memberships m on m.identity_id = i.id
      where m.tenant_id = ${tenantId} and m.active and i.id in (${sql.join(ids.map((i) => sql`${i}`), sql`, `)})
    `);
    return new Map((res.rows as { id: string; name: string }[]).map((r) => [r.id, r.name]));
  }

  // ---------- Submission and decisions ----------

  /**
   * Submits a record. The record type's hook checks and locks the record; the steps come from the tenant's workflow
   * (or the default) filtered by amount. Every step must have an approver other than the submitter.
   */
  async submit(ctx: RequestContext, input: { recordType: string; projectId: string; recordId: string; note?: string }): Promise<ApprovalRequestView> {
    const project = await this.access.get(ctx, input.projectId);
    if (!ctx.identityId) throw new ForbiddenException("Only a person can submit for approval");
    const type = this.registry.get(input.recordType);
    let requestId: string;
    try {
      requestId = await this.db.transaction(async (tx) => {
        const pending = await tx
          .select({ id: approvalRequests.id })
          .from(approvalRequests)
          .where(and(eq(approvalRequests.tenantId, ctx.tenantId), eq(approvalRequests.recordType, input.recordType), eq(approvalRequests.recordId, input.recordId), eq(approvalRequests.status, "pending")));
        if (pending.length) throw new ConflictException("This is already waiting for approval");

        const described = await type.prepareSubmission(ctx, tx, { projectId: project.id, recordId: input.recordId });
        const steps = stepsForAmount((await this.tenantSteps(ctx.tenantId, input.recordType, tx)) ?? type.defaultSteps, described.amount);
        const maker = await this.makerOf(tx, ctx.tenantId, input.recordType, input.recordId);
        // Admins count: they may decide every step (isApprover).
        for (const step of steps) {
          const approvers = await this.approvers(tx, ctx.tenantId, project.id, toStepApprover(step), barred(ctx.identityId!, maker), type.module);
          if (!approvers.length) {
            const others = maker && maker.id !== ctx.identityId ? "you and the person who made this" : "you";
            throw new ConflictException(`No one other than ${others} can approve the step "${step.name}" on this project. Add an approver to the project or change the approval workflow.`);
          }
        }
        // approvalWorkflowInput keeps a step for every amount; a default without one is a programming error.
        if (!steps.length) throw new Error(`Approval workflow for ${input.recordType} has no step for this amount`);
        const [req] = await tx
          .insert(approvalRequests)
          .values({
            tenantId: ctx.tenantId,
            projectId: project.id,
            recordType: input.recordType,
            recordId: input.recordId,
            title: described.title,
            amount: described.amount,
            status: "pending",
            note: input.note || null,
            submittedBy: ctx.identityId!,
          })
          .returning();
        await tx.insert(approvalSteps).values(
          steps.map((s, i) => ({ tenantId: ctx.tenantId, requestId: req!.id, position: i + 1, name: s.name, ...toStepApprover(s), minAmount: s.minAmount, status: i === 0 ? "pending" : "waiting" })),
        );
        await this.openTasks(tx, ctx, req!, 1, steps.length);
        await this.audit.record(ctx, { action: "submit", entityType: "approval_request", entityId: req!.id, after: { recordType: req!.recordType, recordId: req!.recordId, amount: req!.amount, steps: steps.length } }, tx);
        return req!.id;
      });
    } catch (e) {
      if (isUniqueViolation(e)) throw new ConflictException("This is already waiting for approval");
      throw e;
    }
    return this.get(ctx, requestId);
  }

  /** Approves, rejects or asks for changes on the pending step. Only an approver of that step, never the submitter. */
  async decide(ctx: RequestContext, requestId: string, input: ApprovalDecisionInput): Promise<ApprovalRequestView> {
    if (!isUuid(requestId)) throw new NotFoundException("Approval not found");
    await this.db.transaction(async (tx) => {
      const [req] = await tx
        .select()
        .from(approvalRequests)
        .where(and(eq(approvalRequests.id, requestId), eq(approvalRequests.tenantId, ctx.tenantId)))
        .for("update");
      if (!req) throw new NotFoundException("Approval not found");
      await this.access.get(ctx, req.projectId);
      if (req.status !== "pending") throw new ConflictException("This approval has already been decided");
      const steps = await tx.select().from(approvalSteps).where(and(eq(approvalSteps.requestId, req.id), eq(approvalSteps.tenantId, ctx.tenantId))).orderBy(asc(approvalSteps.position));
      const step = steps.find((s) => s.status === "pending");
      if (!step) throw new ConflictException("This approval has no step waiting for a decision");
      const type = this.registry.get(req.recordType);
      const roleName = step.approverRole ? ((await this.roleNames(ctx.tenantId, tx)).get(step.approverRole) ?? null) : null;
      const refusal = decisionRefusal(step, { identityId: ctx.identityId, access: ctx.access, projectMember: await this.isMember(tx, ctx, req.projectId) }, req.submittedBy, {
        module: type.module,
        action: input.action,
        roleName,
        maker: await this.makerOf(tx, ctx.tenantId, req.recordType, req.recordId),
      });
      if (refusal) throw new ForbiddenException(refusal);

      const outcome = OUTCOME[input.action];
      const comment = input.comment || null;
      await tx.update(approvalSteps).set({ status: outcome, decidedBy: ctx.identityId, decidedAt: new Date(), comment }).where(and(eq(approvalSteps.id, step.id), eq(approvalSteps.tenantId, ctx.tenantId)));
      // The step's tasks close with the decision, for every approver who had one.
      const open = await tx.execute(sql`
        select id from tasks where tenant_id = ${ctx.tenantId} and managed_by = 'approval' and entity_type = ${APPROVAL_TASK_ENTITY} and entity_id = ${req.id} and status = 'open'
      `);
      await this.tasks.finish(
        tx,
        ctx,
        (open.rows as { id: string }[]).map((t) => t.id),
      );
      const next = steps.find((s) => s.position === step.position + 1);
      if (outcome === "approved" && next) {
        await tx.update(approvalSteps).set({ status: "pending" }).where(and(eq(approvalSteps.id, next.id), eq(approvalSteps.tenantId, ctx.tenantId)));
        await this.openTasks(tx, ctx, req, next.position, steps.length);
      } else {
        await tx.update(approvalRequests).set({ status: outcome, decidedAt: new Date() }).where(and(eq(approvalRequests.id, req.id), eq(approvalRequests.tenantId, ctx.tenantId)));
        if (outcome === "approved") await type.onApproved(ctx, tx, toRef(req));
        else if (outcome === "rejected") await type.onRejected(ctx, tx, toRef(req), comment ?? "");
        else await type.onChangesRequested(ctx, tx, toRef(req), comment ?? "");
      }
      await this.audit.record(ctx, { action: input.action, entityType: "approval_request", entityId: req.id, after: { step: step.position, name: step.name, comment } }, tx);
    });
    return this.get(ctx, requestId);
  }

  /** Creates one task per approver of a step that has become pending. The submitter and the record's maker never get one. */
  private async openTasks(tx: Tx, ctx: RequestContext, req: typeof approvalRequests.$inferSelect, position: number, stepCount: number) {
    const [step] = await tx.select().from(approvalSteps).where(and(eq(approvalSteps.requestId, req.id), eq(approvalSteps.position, position), eq(approvalSteps.tenantId, ctx.tenantId)));
    const people = await this.approvers(tx, ctx.tenantId, req.projectId, step!, barred(req.submittedBy, await this.makerOf(tx, ctx.tenantId, req.recordType, req.recordId)), this.registry.get(req.recordType).module);
    // Checked at submission too, but people can leave the project while earlier steps decide.
    if (!people.length) throw new ConflictException(`No one can approve the next step, "${step!.name}", on this project. Add an approver to the project, then decide again.`);
    const title = stepCount > 1 ? `Approve: ${req.title} - step ${position} of ${stepCount}, ${step!.name}` : `Approve: ${req.title}`;
    // Each approver is told through the task (ADR 0022).
    await this.tasks.create(
      tx,
      ctx.tenantId,
      people.map((p) => ({ projectId: req.projectId, title, assigneeId: p, entityType: APPROVAL_TASK_ENTITY, entityId: req.id, createdBy: req.submittedBy, managedBy: "approval" })),
    );
  }

  /**
   * Identity ids of the people asked to decide a step, without those who never may (`excluded`: the submitter and the maker): they get its task, and the submitter
   * sees them as whom it waits for. Same rule as isApprover: the named person or the role, only people who can open
   * the project, and only roles with approve on the record's module (ADR 0019). The admin role always has every action
   * and every project, whatever its stored row says (roles/access.ts).
   * Admins may decide every step (isApprover), but are asked only when nobody the step names can decide it: so they
   * are not given every project's approval tasks, and a step is never left with nobody to decide it while an admin
   * other than the submitter exists (ADR 0011, amended 2026-12-15).
   */
  private async approvers(tx: Tx | Db, tenantId: string, projectId: string, step: StepApprover, excluded: string[], module: ModuleKey): Promise<string[]> {
    const who = step.approverId ? sql`i.id = ${step.approverId}` : sql`m.role = ${step.approverRole}`;
    const onProject = sql`(r.key = ${ADMIN_ROLE} or r.all_projects or exists (select 1 from project_members pm where pm.project_id = ${projectId} and pm.membership_id = m.id and pm.tenant_id = ${tenantId}))`;
    const mayApprove = sql`(r.key = ${ADMIN_ROLE} or coalesce(r.permissions -> ${module}, '[]'::jsonb) @> '["approve"]'::jsonb)`;
    const res = await tx.execute(sql`
      select i.id, (${who} and ${onProject} and ${mayApprove}) as named
      from memberships m join identities i on i.id = m.identity_id join roles r on r.tenant_id = m.tenant_id and r.key = m.role
      where m.tenant_id = ${tenantId} and m.active and i.id not in (${sql.join(excluded.map((id) => sql`${id}`), sql`, `)}) and ((${who} and ${onProject} and ${mayApprove}) or r.key = ${ADMIN_ROLE})
    `);
    const rows = res.rows as { id: string; named: boolean }[];
    const named = rows.filter((r) => r.named);
    return (named.length ? named : rows).map((r) => r.id);
  }

  /** Who made a maker-checker record, and what they are told; null for other record types. */
  private async makerOf(db: Tx | Db, tenantId: string, recordType: string, recordId: string): Promise<Maker | null> {
    const { maker } = this.registry.get(recordType);
    const id = (await maker?.of(db, tenantId, [recordId]))?.get(recordId);
    return maker && id ? { id, refusal: maker.refusal } : null;
  }

  private async isMember(tx: Tx | Db, ctx: RequestContext, projectId: string) {
    const res = await tx.execute(sql`select 1 from project_members where project_id = ${projectId} and membership_id = ${ctx.membershipId} and tenant_id = ${ctx.tenantId}`);
    return res.rows.length > 0;
  }

  // ---------- Reading ----------

  async get(ctx: RequestContext, requestId: string): Promise<ApprovalRequestView> {
    if (!isUuid(requestId)) throw new NotFoundException("Approval not found");
    const [req] = await this.db.select({ projectId: approvalRequests.projectId }).from(approvalRequests).where(and(eq(approvalRequests.id, requestId), eq(approvalRequests.tenantId, ctx.tenantId)));
    if (!req) throw new NotFoundException("Approval not found");
    await this.access.get(ctx, req.projectId);
    const [view] = await this.views(ctx, sql`r.id = ${requestId}`);
    const pending = view!.status === "pending" ? view!.steps.find((s) => s.status === "pending") : undefined;
    if (!pending) return { ...view!, waitingOn: [] };
    const step = pending.approver.kind === "person" ? { approverId: pending.approver.identityId, approverRole: null } : { approverId: null, approverRole: pending.approver.role };
    const ids = await this.approvers(this.db, ctx.tenantId, view!.projectId, step, barred(view!.submittedBy.id, await this.makerOf(this.db, ctx.tenantId, view!.recordType, view!.recordId)), this.registry.get(view!.recordType).module);
    const names = await this.identityNames(ctx.tenantId, ids);
    const waitingOn = ids.map((id) => ({ id, name: names.get(id) ?? "" })).sort((a, b) => a.name.localeCompare(b.name));
    return { ...view!, waitingOn };
  }

  /** Requests on a project, newest first: the approval history of its records. */
  async list(ctx: RequestContext, projectId: string, f: { recordType?: string; recordId?: string; status?: ApprovalRequestStatus }): Promise<ApprovalRequestView[]> {
    await this.access.get(ctx, projectId);
    return this.views(
      ctx,
      sql`r.project_id = ${projectId}
        ${f.recordType ? sql`and r.record_type = ${f.recordType}` : sql``}
        ${f.recordId && isUuid(f.recordId) ? sql`and r.record_id = ${f.recordId}` : sql``}
        ${f.status ? sql`and r.status = ${f.status}` : sql``}`,
    );
  }

  /**
   * Requests on these projects waiting for the caller: pending, with a pending step the caller may decide (the same
   * rule as canDecide on each project's approval list). Newest first. The caller has already checked project access.
   */
  async waitingFor(ctx: RequestContext, projectIds: string[]): Promise<ApprovalRequestView[]> {
    if (!projectIds.length || !ctx.identityId) return [];
    // Every pending request: a limit before the canDecide filter could drop some waiting for the caller.
    const views = await this.views(ctx, sql`r.status = 'pending' and r.project_id in (${sql.join(projectIds.map((i) => sql`${i}`), sql`, `)})`, null);
    return views.filter((v) => v.canDecide);
  }

  private async views(ctx: RequestContext, where: ReturnType<typeof sql>, limit: number | null = 200): Promise<ApprovalRequestView[]> {
    const reqs = (
      await this.db.execute(sql`
        select r.id, r.project_id, p.name as project_name, r.record_type, r.record_id, r.title, r.amount::text as amount, r.status, r.note,
               r.submitted_by, s.name as submitter_name, r.submitted_at, r.decided_at
        from approval_requests r join projects p on p.id = r.project_id join identities s on s.id = r.submitted_by
        where r.tenant_id = ${ctx.tenantId} and ${where}
        order by r.submitted_at desc
        ${limit === null ? sql`` : sql`limit ${limit}`}
      `)
    ).rows as Record<string, unknown>[];
    if (!reqs.length) return [];
    const steps = (
      await this.db.execute(sql`
        select st.request_id, st.position, st.name, st.approver_role, ar.name as approver_role_name, st.approver_id, a.name as approver_name, st.min_amount::text as min_amount,
               st.status, st.decided_by, d.name as decider_name, st.decided_at, st.comment
        from approval_steps st left join identities a on a.id = st.approver_id left join identities d on d.id = st.decided_by
          left join roles ar on ar.tenant_id = st.tenant_id and ar.key = st.approver_role
        where st.tenant_id = ${ctx.tenantId} and st.request_id in (${sql.join(reqs.map((r) => sql`${r.id}`), sql`, `)})
        order by st.position
      `)
    ).rows as Record<string, unknown>[];
    const memberOf = new Set(
      ctx.membershipId
        ? ((await this.db.execute(sql`select project_id from project_members where membership_id = ${ctx.membershipId} and tenant_id = ${ctx.tenantId}`)).rows as { project_id: string }[]).map((r) => r.project_id)
        : [],
    );
    // Makers of the pending maker-checker records, one read per record type.
    const makers = new Map<string, Map<string, string>>();
    for (const recordType of new Set(reqs.filter((r) => r.status === "pending").map((r) => String(r.record_type)))) {
      const ids = reqs.filter((r) => r.status === "pending" && r.record_type === recordType).map((r) => String(r.record_id));
      const found = await this.registry.get(recordType).maker?.of(this.db, ctx.tenantId, ids);
      if (found) makers.set(recordType, found);
    }
    return reqs.map((r) => {
      const own = steps.filter((s) => s.request_id === r.id);
      const pending = own.find((s) => s.status === "pending");
      const type = this.registry.get(String(r.record_type));
      const makerId = makers.get(String(r.record_type))?.get(String(r.record_id));
      const reason =
        r.status !== "pending" || !pending
          ? "This approval has already been decided."
          : decisionRefusal(
              { approverRole: (pending.approver_role as string) ?? null, approverId: (pending.approver_id as string) ?? null },
              { identityId: ctx.identityId, access: ctx.access, projectMember: memberOf.has(String(r.project_id)) },
              String(r.submitted_by),
              { module: type.module, roleName: (pending.approver_role_name as string) ?? null, maker: makerId ? { id: makerId, refusal: type.maker!.refusal } : null },
            );
      return {
        id: String(r.id),
        projectId: String(r.project_id),
        projectName: String(r.project_name),
        recordType: String(r.record_type),
        labelKey: type.labelKey,
        recordId: String(r.record_id),
        title: String(r.title),
        amount: (r.amount as string) ?? null,
        status: r.status as ApprovalRequestStatus,
        note: (r.note as string) ?? null,
        submittedBy: { id: String(r.submitted_by), name: String(r.submitter_name) },
        submittedAt: iso(r.submitted_at)!,
        decidedAt: iso(r.decided_at),
        steps: own.map((s) => ({
          position: Number(s.position),
          name: String(s.name),
          approver: s.approver_id
            ? { kind: "person" as const, identityId: String(s.approver_id), name: (s.approver_name as string) ?? undefined }
            : { kind: "role" as const, role: String(s.approver_role), ...(s.approver_role_name ? { name: String(s.approver_role_name) } : {}) },
          minAmount: (s.min_amount as string) ?? null,
          status: s.status as ApprovalStepStatus,
          decidedBy: s.decided_by ? { id: String(s.decided_by), name: String(s.decider_name) } : null,
          decidedAt: iso(s.decided_at),
          comment: (s.comment as string) ?? null,
        })),
        canDecide: reason === null,
        cannotDecideReason: reason,
      };
    });
  }
}

interface Maker {
  id: string;
  refusal: string;
}

/** The people who never decide a request: its submitter and, for a maker-checker record, its maker. */
const barred = (submittedBy: string, maker: Maker | null) => (maker ? [submittedBy, maker.id] : [submittedBy]);

const toStepApprover = (s: ApprovalStepDef): StepApprover =>
  s.approver.kind === "person" ? { approverRole: null, approverId: s.approver.identityId } : { approverRole: s.approver.role, approverId: null };

const toRef = (r: typeof approvalRequests.$inferSelect): ApprovalRequestRef => ({
  id: r.id,
  projectId: r.projectId,
  recordType: r.recordType,
  recordId: r.recordId,
  title: r.title,
  amount: r.amount,
  submittedBy: r.submittedBy,
});
