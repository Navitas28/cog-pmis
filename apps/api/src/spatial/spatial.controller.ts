import { Body, Controller, Get, Param, Put } from "@nestjs/common";
import { alignmentInput, siteGeometryInput } from "@pmis/shared";
import { parseInput } from "../common/errors";
import { Ctx, type RequestContext, Roles } from "../common/request-context";
import { SpatialService } from "./spatial.service";

@Controller("projects/:projectId/spatial")
export class SpatialController {
  constructor(private readonly spatial: SpatialService) {}

  @Get()
  get(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string) {
    return this.spatial.get(ctx, projectId);
  }

  @Put("site")
  @Roles("project_manager")
  site(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Body() body: unknown) {
    return this.spatial.setSite(ctx, projectId, parseInput(siteGeometryInput, body));
  }

  @Put("alignment")
  @Roles("project_manager")
  alignment(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Body() body: unknown) {
    return this.spatial.setAlignment(ctx, projectId, parseInput(alignmentInput, body));
  }
}
