import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Query } from "@nestjs/common";
import { APPROVAL_REQUEST_STATUSES, approvalDecisionInput, approvalWorkflowInput } from "@pmis/shared";
import { z } from "zod";
import { parseInput } from "../common/errors";
import { Ctx, type RequestContext, Roles } from "../common/request-context";
import { ApprovalsService } from "./approvals.service";

const listQuery = z.object({ recordType: z.string().max(60).optional(), recordId: z.string().optional(), status: z.enum(APPROVAL_REQUEST_STATUSES).optional() });

/**
 * Approval engine endpoints (ADR 0011). Submitting is done by each record's own module (for example
 * POST /projects/:projectId/boq/submit), because only it knows which record is meant; deciding and reading are generic.
 */
@Controller()
export class ApprovalsController {
  constructor(private readonly approvals: ApprovalsService) {}

  @Get("approval-workflows")
  workflows(@Ctx() ctx: RequestContext) {
    return this.approvals.listWorkflows(ctx);
  }

  /** People who can be named as approvers. */
  @Get("approval-workflows/people")
  @Roles("admin")
  people(@Ctx() ctx: RequestContext) {
    return this.approvals.people(ctx);
  }

  @Put("approval-workflows/:recordType")
  @Roles("admin")
  saveWorkflow(@Ctx() ctx: RequestContext, @Param("recordType") recordType: string, @Body() body: unknown) {
    return this.approvals.saveWorkflow(ctx, recordType, parseInput(approvalWorkflowInput, body));
  }

  @Delete("approval-workflows/:recordType")
  @Roles("admin")
  resetWorkflow(@Ctx() ctx: RequestContext, @Param("recordType") recordType: string) {
    return this.approvals.resetWorkflow(ctx, recordType);
  }

  @Get("projects/:projectId/approvals")
  list(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Query() query: unknown) {
    return this.approvals.list(ctx, projectId, parseInput(listQuery, query));
  }

  @Get("approvals/:requestId")
  get(@Ctx() ctx: RequestContext, @Param("requestId") requestId: string) {
    return this.approvals.get(ctx, requestId);
  }

  @Post("approvals/:requestId/decision")
  @HttpCode(200)
  decide(@Ctx() ctx: RequestContext, @Param("requestId") requestId: string, @Body() body: unknown) {
    return this.approvals.decide(ctx, requestId, parseInput(approvalDecisionInput, body));
  }
}
