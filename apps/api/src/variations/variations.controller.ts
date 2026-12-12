import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post } from "@nestjs/common";
import { approvalSubmitInput, variationCreateInput, variationHeaderInput, variationLineDecisionInput, variationLineInput } from "@pmis/shared";
import { parseInput } from "../common/errors";
import { Ctx, type RequestContext, Roles } from "../common/request-context";
import { VariationsService } from "./variations.service";

/** Variations of a project's customer contract (domain model 10.7, ADR 0012). */
@Controller("projects/:projectId/variations")
export class VariationsController {
  constructor(private readonly variations: VariationsService) {}

  @Get()
  list(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string) {
    return this.variations.list(ctx, projectId);
  }

  @Post()
  @Roles("project_manager")
  create(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Body() body: unknown) {
    return this.variations.create(ctx, projectId, parseInput(variationCreateInput, body));
  }

  @Get(":id")
  get(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("id") id: string) {
    return this.variations.get(ctx, projectId, id);
  }

  @Patch(":id")
  @Roles("project_manager")
  update(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("id") id: string, @Body() body: unknown) {
    return this.variations.updateHeader(ctx, projectId, id, parseInput(variationHeaderInput, body));
  }

  @Delete(":id")
  @HttpCode(204)
  @Roles("project_manager")
  remove(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("id") id: string) {
    return this.variations.remove(ctx, projectId, id);
  }

  @Post(":id/lines")
  @Roles("project_manager")
  addLine(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("id") id: string, @Body() body: unknown) {
    return this.variations.addLine(ctx, projectId, id, parseInput(variationLineInput, body));
  }

  @Delete(":id/lines/:lineId")
  @Roles("project_manager")
  removeLine(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("id") id: string, @Param("lineId") lineId: string) {
    return this.variations.removeLine(ctx, projectId, id, lineId);
  }

  /** Approved values for one line, recorded by an approver of the pending step. Role checked against the step. */
  @Patch(":id/lines/:lineId/decision")
  decideLine(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("id") id: string, @Param("lineId") lineId: string, @Body() body: unknown) {
    return this.variations.decideLine(ctx, projectId, id, lineId, parseInput(variationLineDecisionInput, body));
  }

  @Post(":id/submit")
  @Roles("project_manager")
  submit(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("id") id: string, @Body() body: unknown) {
    return this.variations.submit(ctx, projectId, id, parseInput(approvalSubmitInput, body ?? {}).note);
  }
}
