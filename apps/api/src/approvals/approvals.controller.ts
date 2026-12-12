import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Query } from "@nestjs/common";
import { APPROVAL_REQUEST_STATUSES, approvalDecisionInput, approvalWorkflowInput } from "@pmis/shared";
import { z } from "zod";
import { parseInput } from "../common/errors";
import { Redact } from "../common/redact";
import { Ctx, Permission, type RequestContext, SignedIn } from "../common/request-context";
import { ApprovalsService } from "./approvals.service";

const listQuery = z.object({ recordType: z.string().max(60).optional(), recordId: z.string().optional(), status: z.enum(APPROVAL_REQUEST_STATUSES).optional() });

/**
 * Approval engine endpoints (ADR 0011). Submitting is done by each record's own module (for example
 * POST /projects/:projectId/boq/submit), because only it knows which record is meant; deciding and reading are generic.
 */
@Controller()
export class ApprovalsController {
  constructor(private readonly approvals: ApprovalsService) {}

  /** Step thresholds (from which amount a step applies) are contract money (ADR 0019). */
  @Get("approval-workflows")
  @Permission("settings", "view")
  @Redact({ "[].steps[]": "approval_step", "[].defaultSteps[]": "approval_step" })
  workflows(@Ctx() ctx: RequestContext) {
    return this.approvals.listWorkflows(ctx);
  }

  /** People who can be named as approvers. */
  @Get("approval-workflows/people")
  @Permission("settings", "edit")
  people(@Ctx() ctx: RequestContext) {
    return this.approvals.people(ctx);
  }

  @Put("approval-workflows/:recordType")
  @Permission("settings", "edit")
  @Redact({ "steps[]": "approval_step", "defaultSteps[]": "approval_step" })
  saveWorkflow(@Ctx() ctx: RequestContext, @Param("recordType") recordType: string, @Body() body: unknown) {
    return this.approvals.saveWorkflow(ctx, recordType, parseInput(approvalWorkflowInput, body));
  }

  @Delete("approval-workflows/:recordType")
  @Permission("settings", "edit")
  @Redact({ "steps[]": "approval_step", "defaultSteps[]": "approval_step" })
  resetWorkflow(@Ctx() ctx: RequestContext, @Param("recordType") recordType: string) {
    return this.approvals.resetWorkflow(ctx, recordType);
  }

  @Get("projects/:projectId/approvals")
  @SignedIn()
  @Redact({ "[]": "approval_request", "[].steps[]": "approval_step" })
  list(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Query() query: unknown) {
    return this.approvals.list(ctx, projectId, parseInput(listQuery, query));
  }

  @Get("approvals/:requestId")
  @SignedIn()
  @Redact({ "": "approval_request", "steps[]": "approval_step" })
  get(@Ctx() ctx: RequestContext, @Param("requestId") requestId: string) {
    return this.approvals.get(ctx, requestId);
  }

  @Post("approvals/:requestId/decision")
  @HttpCode(200)
  @SignedIn()
  @Redact({ "": "approval_request", "steps[]": "approval_step" })
  decide(@Ctx() ctx: RequestContext, @Param("requestId") requestId: string, @Body() body: unknown) {
    return this.approvals.decide(ctx, requestId, parseInput(approvalDecisionInput, body));
  }
}
