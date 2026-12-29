import { Body, Controller, Get, HttpCode, Param, Patch, Post, Put } from "@nestjs/common";
import { activityDatesInput, boqScheduleInput, COST_CURVES } from "@pmis/shared";
import { z } from "zod";
import { parseInput } from "../common/errors";
import { Redact } from "../common/redact";
import { Ctx, Permission, type RequestContext } from "../common/request-context";
import { BoqScheduleService } from "./boq-schedule.service";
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
    private readonly fromBoq: BoqScheduleService,
  ) {}

  /** Projected dates, slack, critical path and delay per activity and for the project (ADR 0014). */
  @Get("schedule/forecast")
  @Permission("schedule", "view")
  forecast(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string) {
    return this.forecasts.forProject(ctx, projectId);
  }

  /** The activities a schedule built from the BOQ would get, with nothing saved (ADR 0050). */
  @Get("schedule/from-boq")
  @Permission("schedule", "create")
  boqPreview(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string) {
    return this.fromBoq.preview(ctx, projectId);
  }

  /** Builds the schedule from the BOQ on tentative dates; answers with its import batch ("committing" for a large BOQ). */
  @Post("schedule/from-boq")
  @HttpCode(200)
  @Permission("schedule", "create")
  buildFromBoq(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Body() body: unknown) {
    return this.fromBoq.build(ctx, projectId, parseInput(boqScheduleInput, body));
  }

  /** Whether the schedule still stands on the tentative dates it was built with from the BOQ. */
  @Get("schedule/origin")
  @Permission("schedule", "view")
  origin(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string) {
    return this.fromBoq.origin(ctx, projectId);
  }

  @Get("activities")
  @Permission("schedule", "view")
  @Redact({ "[]": "activity" })
  list(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string) {
    return this.schedule.list(ctx, projectId);
  }

  /** Changes planned dates on the schedule page; summaries follow the activities under them. */
  @Patch("activities/dates")
  @Permission("schedule", "edit")
  setDates(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Body() body: unknown) {
    return this.schedule.setDates(ctx, projectId, parseInput(activityDatesInput, body));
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
