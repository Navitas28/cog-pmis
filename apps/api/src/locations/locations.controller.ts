import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post } from "@nestjs/common";
import { SIDES } from "@pmis/shared";
import { z } from "zod";
import { parseInput } from "../common/errors";
import { Ctx, Permission, type RequestContext } from "../common/request-context";
import { LocationsService } from "./locations.service";

const createInput = z.object({
  parentId: z.string().uuid().nullish(),
  nodeType: z.string().min(1),
  name: z.string().trim().min(1).max(200),
  code: z.string().trim().max(60).optional(),
  fromChainage: z.number().nonnegative().optional(),
  toChainage: z.number().nonnegative().optional(),
  side: z.enum(SIDES).optional(),
});
const updateInput = z.object({ name: z.string().trim().min(1).max(200).optional(), code: z.string().trim().min(1).max(60).optional() });

@Controller("projects/:projectId/locations")
export class LocationsController {
  constructor(private readonly locations: LocationsService) {}

  @Get()
  @Permission("locations", "view")
  list(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string) {
    return this.locations.list(ctx, projectId);
  }

  @Post()
  @Permission("locations", "create")
  create(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Body() body: unknown) {
    return this.locations.create(ctx, projectId, parseInput(createInput, body));
  }

  @Patch(":nodeId")
  @Permission("locations", "edit")
  update(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("nodeId") nodeId: string, @Body() body: unknown) {
    return this.locations.update(ctx, projectId, nodeId, parseInput(updateInput, body));
  }

  @Delete(":nodeId")
  @HttpCode(204)
  @Permission("locations", "delete")
  remove(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("nodeId") nodeId: string) {
    return this.locations.remove(ctx, projectId, nodeId);
  }

  @Post(":nodeId/duplicate")
  @Permission("locations", "create")
  duplicate(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("nodeId") nodeId: string, @Body() body: unknown) {
    const { times } = parseInput(z.object({ times: z.number().int().min(1).max(100) }), body);
    return this.locations.duplicate(ctx, projectId, nodeId, times);
  }

  @Post(":nodeId/split")
  @Permission("locations", "create")
  split(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("nodeId") nodeId: string, @Body() body: unknown) {
    const input = parseInput(z.object({ childType: z.string().min(1), lengthM: z.number().positive() }), body);
    return this.locations.splitLinear(ctx, projectId, nodeId, input);
  }
}
