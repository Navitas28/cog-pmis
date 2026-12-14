import { Controller, Get, Param } from "@nestjs/common";
import { Ctx, Permission, type RequestContext } from "../common/request-context";
import { SpaceTimelineService } from "./timeline.service";

/** The model timeline the time slider replays (ADR 0027). Holds percentages and ranges, no money. */
@Controller("projects/:projectId/space/timeline")
export class SpaceTimelineController {
  constructor(private readonly timeline: SpaceTimelineService) {}

  @Get()
  @Permission("progress", "view")
  get(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string) {
    return this.timeline.get(ctx, projectId);
  }
}
