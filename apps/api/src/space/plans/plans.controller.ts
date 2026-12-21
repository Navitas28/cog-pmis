import { Body, Controller, Delete, Get, Param, Post, Put, Query } from "@nestjs/common";
import { type LayerRole, fromDrawingInput, manualRegionInput, mappingInput, placementInput } from "@pmis/shared";
import { parseInput } from "../../common/errors";
import { Ctx, Permission, type RequestContext } from "../../common/request-context";
import { FromDrawingService } from "./from-drawing.service";
import { SpaceMappingService } from "./mapping.service";
import { SpacePlansService } from "./plans.service";

/** Plans placed on levels (plan slice 5, ADR 0039). Space data: it needs `locations` edit to change, and `design` view to see files. */
@Controller("projects/:projectId/space/plans")
export class SpacePlansController {
  constructor(
    private readonly plans: SpacePlansService,
    private readonly mapping: SpaceMappingService,
    private readonly drawing: FromDrawingService,
  ) {}

  @Get()
  @Permission("locations", "view")
  list(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string) {
    return this.plans.list(ctx, projectId);
  }

  @Put()
  @Permission("locations", "edit")
  place(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Body() body: unknown) {
    return this.plans.place(ctx, projectId, parseInput(placementInput, body));
  }

  /** Builds the outlines, the levels and the plans from one sheet that shows every building. */
  @Put("from-drawing")
  @Permission("locations", "edit")
  fromDrawing(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Body() body: unknown) {
    return this.drawing.build(ctx, projectId, parseInput(fromDrawingInput, body));
  }

  @Delete(":id")
  @Permission("locations", "edit")
  remove(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("id") id: string) {
    return this.plans.remove(ctx, projectId, id);
  }

  /** The mapping screen: layer roles, the regions on room layers, and per level the nodes and the matches by name. */
  @Get(":id/mapping")
  @Permission("locations", "view")
  mappingOf(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("id") id: string, @Query("roles") roles?: string) {
    return this.mapping.view(ctx, projectId, id, parseRoles(roles));
  }

  /** Saves the roles and the region matches and writes the shapes. */
  @Put(":id/mapping")
  @Permission("locations", "edit")
  saveMapping(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("id") id: string, @Body() body: unknown) {
    return this.mapping.save(ctx, projectId, id, parseInput(mappingInput, body));
  }

  /** Keeps a room picked inside by hand on the plan. */
  @Post(":id/regions")
  @Permission("locations", "edit")
  addRegion(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("id") id: string, @Body() body: unknown) {
    return this.mapping.addRegion(ctx, projectId, id, parseInput(manualRegionInput, body));
  }

  /** Takes a picked room away, with its mapping and shape. */
  @Delete(":id/regions/:key")
  @Permission("locations", "edit")
  removeRegion(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("id") id: string, @Param("key") key: string) {
    return this.mapping.removeRegion(ctx, projectId, id, key);
  }

  /** Moves the placement to the newest prepared version and applies the mapping again by region key. */
  @Post(":id/update")
  @Permission("locations", "edit")
  updateVersion(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("id") id: string) {
    return this.mapping.update(ctx, projectId, id);
  }
}

/** `?roles=` as the screen sends it while trying out layer roles: a JSON object of layer name to role. */
function parseRoles(raw?: string): Record<string, LayerRole> | undefined {
  if (!raw) return undefined;
  try {
    const v = JSON.parse(raw) as unknown;
    return v && typeof v === "object" ? (v as Record<string, LayerRole>) : undefined;
  } catch {
    return undefined;
  }
}
