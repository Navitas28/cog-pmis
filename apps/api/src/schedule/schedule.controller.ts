import { BadRequestException, Body, Controller, Get, HttpCode, Param, Post, Put, UploadedFile, UseInterceptors } from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import { z } from "zod";
import { parseInput } from "../common/errors";
import { Ctx, type RequestContext, Roles } from "../common/request-context";
import { SCHEDULE_FIELDS } from "./schedule-file";
import { ScheduleForecastService } from "./forecast.service";
import { ScheduleService } from "./schedule.service";

const upload = FileInterceptor("file", { limits: { fileSize: 15 * 1024 * 1024 } });

const importOptions = z.object({
  sheet: z.string().optional(),
  headerRow: z.coerce.number().int().min(0).optional(),
  mapping: z.preprocess((v) => (typeof v === "string" ? (v ? JSON.parse(v) : undefined) : v), z.partialRecord(z.enum(SCHEDULE_FIELDS), z.number().int().min(0)).optional()),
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
  @Roles("project_manager")
  @UseInterceptors(upload)
  preview(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @UploadedFile() file: Express.Multer.File, @Body() body: unknown) {
    return this.schedule.preview(ctx, projectId, requireFile(file), parseInput(importOptions, body));
  }

  @Post("schedule/import/commit")
  @Roles("project_manager")
  @UseInterceptors(upload)
  commit(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @UploadedFile() file: Express.Multer.File, @Body() body: unknown) {
    return this.schedule.commit(ctx, projectId, requireFile(file), { ...parseInput(importOptions, body), fileName: file?.originalname });
  }

  /** Projected dates, slack, critical path and delay per activity and for the project (ADR 0014). */
  @Get("schedule/forecast")
  forecast(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string) {
    return this.forecasts.forProject(ctx, projectId);
  }

  @Get("activities")
  list(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string) {
    return this.schedule.list(ctx, projectId);
  }

  @Get("activities/:activityId/allocations")
  links(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("activityId") activityId: string) {
    return this.schedule.links(ctx, projectId, parseInput(z.string().uuid(), activityId));
  }

  @Put("activities/:activityId/allocations")
  @Roles("project_manager")
  setLinks(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("activityId") activityId: string, @Body() body: unknown) {
    const { allocationIds } = parseInput(z.object({ allocationIds: z.array(z.string().uuid()).max(5000) }), body);
    return this.schedule.setLinks(ctx, projectId, parseInput(z.string().uuid(), activityId), allocationIds);
  }

  @Get("baselines")
  baselines(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string) {
    return this.schedule.baselines(ctx, projectId);
  }

  @Post("baselines")
  @Roles("project_manager")
  freeze(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Body() body: unknown) {
    const { name } = parseInput(z.object({ name: z.string().trim().max(100).optional() }), body ?? {});
    return this.schedule.freeze(ctx, projectId, name);
  }
}
