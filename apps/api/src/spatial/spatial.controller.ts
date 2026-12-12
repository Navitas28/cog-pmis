import { Body, Controller, Get, Param, Put } from "@nestjs/common";
import { alignmentInput, siteGeometryInput } from "@pmis/shared";
import { parseInput } from "../common/errors";
import { Ctx, Permission, type RequestContext } from "../common/request-context";
import { SpatialService } from "./spatial.service";

@Controller("projects/:projectId/spatial")
export class SpatialController {
  constructor(private readonly spatial: SpatialService) {}

  @Get()
  @Permission("locations", "view")
  get(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string) {
    return this.spatial.get(ctx, projectId);
  }

  @Put("site")
  @Permission("locations", "edit")
  site(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Body() body: unknown) {
    return this.spatial.setSite(ctx, projectId, parseInput(siteGeometryInput, body));
  }

  @Put("alignment")
  @Permission("locations", "edit")
  alignment(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Body() body: unknown) {
    return this.spatial.setAlignment(ctx, projectId, parseInput(alignmentInput, body));
  }
}
