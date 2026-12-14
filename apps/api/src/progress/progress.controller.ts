import { Body, Controller, Get, Param, Post, Query } from "@nestjs/common";
import { progressInput } from "@pmis/shared";
import { z } from "zod";
import { parseInput } from "../common/errors";
import { Redact } from "../common/redact";
import { Ctx, Permission, type RequestContext } from "../common/request-context";
import { ProgressService } from "./progress.service";

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");

@Controller("projects/:projectId")
export class ProgressController {
  constructor(private readonly progress: ProgressService) {}

  @Post("progress-entries")
  @Permission("progress", "create", { adapter: true })
  record(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Body() body: unknown) {
    return this.progress.record(ctx, projectId, parseInput(progressInput, body));
  }

  @Get("progress-entries")
  @Permission("progress", "view")
  list(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Query() query: unknown) {
    const f = parseInput(z.object({ locationNodeId: z.string().uuid().optional(), allocationId: z.string().uuid().optional(), limit: z.coerce.number().int().optional() }), query);
    return this.progress.list(ctx, projectId, f);
  }

  @Get("progress/locations")
  @Permission("progress", "view")
  @Redact({ "locations[]": "location_progress", "locations[].ai": "ai_progress" })
  locations(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Query("asOf") asOf?: string) {
    return this.progress.locations(ctx, projectId, asOf ? parseInput(isoDate, asOf) : undefined);
  }

  @Get("progress/curve")
  @Permission("progress", "view")
  @Redact({ "": "progress_curve", "months[]": "progress_month" })
  curve(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Query("asOf") asOf?: string, @Query("baselineId") baselineId?: string) {
    return this.progress.curve(ctx, projectId, asOf ? parseInput(isoDate, asOf) : undefined, baselineId ? parseInput(z.string().uuid(), baselineId) : undefined);
  }

  @Get("progress/linear")
  @Permission("progress", "view")
  linear(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Query("asOf") asOf?: string) {
    return this.progress.linear(ctx, projectId, asOf ? parseInput(isoDate, asOf) : undefined);
  }
}
