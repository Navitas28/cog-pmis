import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post } from "@nestjs/common";
import { approvalSubmitInput, variationCreateInput, variationHeaderInput, variationLineDecisionInput, variationLineInput } from "@pmis/shared";
import { parseInput } from "../common/errors";
import { Redact } from "../common/redact";
import { Ctx, Permission, type RequestContext } from "../common/request-context";
import { VariationsService } from "./variations.service";

/** Variations of a project's customer contract (domain model 10.7, ADR 0012). */
@Controller("projects/:projectId/variations")
export class VariationsController {
  constructor(private readonly variations: VariationsService) {}

  @Get()
  @Permission("variations", "view")
  @Redact({ summary: "contract_values", "variations[]": "variation" })
  list(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string) {
    return this.variations.list(ctx, projectId);
  }

  @Post()
  @Permission("variations", "create")
  @Redact({ "": "variation", "lines[]": "variation_line" })
  create(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Body() body: unknown) {
    return this.variations.create(ctx, projectId, parseInput(variationCreateInput, body));
  }

  @Get(":id")
  @Permission("variations", "view")
  @Redact({ "": "variation", "lines[]": "variation_line" })
  get(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("id") id: string) {
    return this.variations.get(ctx, projectId, id);
  }

  @Patch(":id")
  @Permission("variations", "edit")
  @Redact({ "": "variation", "lines[]": "variation_line" })
  update(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("id") id: string, @Body() body: unknown) {
    return this.variations.updateHeader(ctx, projectId, id, parseInput(variationHeaderInput, body));
  }

  @Delete(":id")
  @HttpCode(204)
  @Permission("variations", "delete")
  remove(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("id") id: string) {
    return this.variations.remove(ctx, projectId, id);
  }

  @Post(":id/lines")
  @Permission("variations", "edit")
  @Redact({ "": "variation", "lines[]": "variation_line" })
  addLine(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("id") id: string, @Body() body: unknown) {
    return this.variations.addLine(ctx, projectId, id, parseInput(variationLineInput, body));
  }

  @Delete(":id/lines/:lineId")
  @Permission("variations", "edit")
  @Redact({ "": "variation", "lines[]": "variation_line" })
  removeLine(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("id") id: string, @Param("lineId") lineId: string) {
    return this.variations.removeLine(ctx, projectId, id, lineId);
  }

  /** Approved values for one line, recorded by an approver of the pending step. Role checked against the step. */
  @Patch(":id/lines/:lineId/decision")
  @Permission("variations", "approve")
  @Redact({ "": "variation", "lines[]": "variation_line" })
  decideLine(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("id") id: string, @Param("lineId") lineId: string, @Body() body: unknown) {
    return this.variations.decideLine(ctx, projectId, id, lineId, parseInput(variationLineDecisionInput, body));
  }

  @Post(":id/submit")
  @Permission("variations", "edit")
  @Redact({ "": "approval_request", "steps[]": "approval_step" })
  submit(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("id") id: string, @Body() body: unknown) {
    return this.variations.submit(ctx, projectId, id, parseInput(approvalSubmitInput, body ?? {}).note);
  }
}
