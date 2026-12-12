import { BadRequestException, Body, Controller, Get, Param, Post, Put, Query, StreamableFile } from "@nestjs/common";
import { periodOpenInput, periodTargetsInput, varianceReviewInput } from "@pmis/shared";
import { parseInput } from "../common/errors";
import { Ctx, type RequestContext, Roles } from "../common/request-context";
import { REPORT_VERSIONS, type ReportVersion } from "./period-report";
import { PeriodsService } from "./periods.service";

@Controller("projects/:projectId/periods")
export class PeriodsController {
  constructor(private readonly periods: PeriodsService) {}

  @Get()
  list(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string) {
    return this.periods.list(ctx, projectId);
  }

  @Post()
  @Roles("project_manager")
  open(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Body() body: unknown) {
    return this.periods.open(ctx, projectId, parseInput(periodOpenInput, body ?? {}));
  }

  @Get(":periodId")
  get(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("periodId") periodId: string) {
    return this.periods.get(ctx, projectId, periodId);
  }

  @Put(":periodId/targets")
  @Roles("project_manager")
  setTargets(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("periodId") periodId: string, @Body() body: unknown) {
    return this.periods.setTargets(ctx, projectId, periodId, parseInput(periodTargetsInput, body));
  }

  /** The period report as PDF: ?version=internal (project managers) or customer. Regenerated from the snapshot. */
  @Get(":periodId/report")
  async report(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("periodId") periodId: string, @Query("version") version: unknown) {
    if (!REPORT_VERSIONS.includes(version as ReportVersion)) throw new BadRequestException(`version must be one of ${REPORT_VERSIONS.join(", ")}`);
    const { pdf, fileName } = await this.periods.report(ctx, projectId, periodId, version as ReportVersion);
    return new StreamableFile(pdf, { type: "application/pdf", disposition: `attachment; filename="${fileName}"`, length: pdf.length });
  }

  @Post(":periodId/close")
  @Roles("project_manager")
  close(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("periodId") periodId: string) {
    return this.periods.close(ctx, projectId, periodId);
  }

  @Put(":periodId/variances/:allocationId")
  @Roles("project_manager")
  review(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("periodId") periodId: string, @Param("allocationId") allocationId: string, @Body() body: unknown) {
    return this.periods.reviewVariance(ctx, projectId, periodId, allocationId, parseInput(varianceReviewInput, body));
  }
}
