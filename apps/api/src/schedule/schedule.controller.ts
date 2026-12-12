import { Body, Controller, Get, Param, Post, Put } from "@nestjs/common";
import { COST_CURVES } from "@pmis/shared";
import { z } from "zod";
import { parseInput } from "../common/errors";
import { Redact } from "../common/redact";
import { Ctx, Permission, type RequestContext } from "../common/request-context";
import { ScheduleForecastService } from "./forecast.service";
import { ScheduleService } from "./schedule.service";

const linksInput = z.object({
  allocationIds: z.array(z.string().uuid()).max(5000),
  weights: z.record(z.string().uuid(), z.number().min(0.0001, "A link weight must be at least 0.0001").max(1_000_000)).optional(),
  costCurve: z.enum(COST_CURVES).nullable().optional(),
});

@Controller("projects/:projectId")
export class ScheduleController {
  constructor(
    private readonly schedule: ScheduleService,
    private readonly forecasts: ScheduleForecastService,
  ) {}

  /** Projected dates, slack, critical path and delay per activity and for the project (ADR 0014). */
  @Get("schedule/forecast")
  @Permission("schedule", "view")
  forecast(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string) {
    return this.forecasts.forProject(ctx, projectId);
  }

  @Get("activities")
  @Permission("schedule", "view")
  @Redact({ "[]": "activity" })
  list(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string) {
    return this.schedule.list(ctx, projectId);
  }

  @Get("activities/:activityId/allocations")
  @Permission("schedule", "view")
  links(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("activityId") activityId: string) {
    return this.schedule.links(ctx, projectId, parseInput(z.string().uuid(), activityId));
  }

  @Put("activities/:activityId/allocations")
  @Permission("schedule", "edit")
  setLinks(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("activityId") activityId: string, @Body() body: unknown) {
    return this.schedule.setLinks(ctx, projectId, parseInput(z.string().uuid(), activityId), parseInput(linksInput, body));
  }

  @Get("baselines")
  @Permission("schedule", "view")
  @Redact({ "[]": "baseline" })
  baselines(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string) {
    return this.schedule.baselines(ctx, projectId);
  }

  @Post("baselines")
  @Permission("schedule", "edit")
  @Redact({ "": "baseline" })
  freeze(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Body() body: unknown) {
    const { name } = parseInput(z.object({ name: z.string().trim().max(100).optional() }), body ?? {});
    return this.schedule.freeze(ctx, projectId, name);
  }
}
