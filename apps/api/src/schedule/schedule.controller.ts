import { BadRequestException, Body, Controller, Get, HttpCode, Param, Post, Put, UploadedFile, UseInterceptors } from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import { COST_CURVES } from "@pmis/shared";
import { z } from "zod";
import { parseInput } from "../common/errors";
import { Redact } from "../common/redact";
import { Ctx, Permission, type RequestContext } from "../common/request-context";
import { SCHEDULE_FIELDS } from "./schedule-file";
import { ScheduleForecastService } from "./forecast.service";
import { ScheduleService } from "./schedule.service";

const upload = FileInterceptor("file", { limits: { fileSize: 15 * 1024 * 1024 } });

const importOptions = z.object({
  sheet: z.string().optional(),
  headerRow: z.coerce.number().int().min(0).optional(),
  mapping: z.preprocess((v) => (typeof v === "string" ? (v ? JSON.parse(v) : undefined) : v), z.partialRecord(z.enum(SCHEDULE_FIELDS), z.number().int().min(0)).optional()),
});

const linksInput = z.object({
  allocationIds: z.array(z.string().uuid()).max(5000),
  weights: z.record(z.string().uuid(), z.number().min(0.0001, "A link weight must be at least 0.0001").max(1_000_000)).optional(),
  costCurve: z.enum(COST_CURVES).nullable().optional(),
});

function requireFile(file?: Express.Multer.File): Buffer {
  if (!file) throw new BadRequestException("Attach an Excel or MS Project XML file");
  return file.buffer;
}

@Controller("projects/:projectId")
export class ScheduleController {
  constructor(
    private readonly schedule: ScheduleService,
    private readonly forecasts: ScheduleForecastService,
  ) {}

  @Post("schedule/import/preview")
  @HttpCode(200)
  @UseInterceptors(upload)
  @Permission("schedule", "create")
  @Redact({ "activities[]": "activity" })
  preview(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @UploadedFile() file: Express.Multer.File, @Body() body: unknown) {
    return this.schedule.preview(ctx, projectId, requireFile(file), parseInput(importOptions, body));
  }

  @Post("schedule/import/commit")
  @UseInterceptors(upload)
  @Permission("schedule", "create")
  commit(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @UploadedFile() file: Express.Multer.File, @Body() body: unknown) {
    return this.schedule.commit(ctx, projectId, requireFile(file), { ...parseInput(importOptions, body), fileName: file?.originalname });
  }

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
