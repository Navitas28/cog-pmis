import { Body, Controller, Get, Param, Put } from "@nestjs/common";
import { buildingInputSchema, crossSectionInputSchema } from "@pmis/shared";
import { parseInput } from "../common/errors";
import { Ctx, Permission, type RequestContext } from "../common/request-context";
import { SpaceModelService } from "./model.service";

/** The 3D model of a project and the answers it is generated from (plan 3d-space-phase-a, ADR 0027). */
@Controller("projects/:projectId/space")
export class SpaceModelController {
  constructor(private readonly model: SpaceModelService) {}

  /** The scene: pack space config, origin, site, nodes with shapes, alignment and cross-section. Holds no money. */
  @Get()
  @Permission("locations", "view")
  get(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string) {
    return this.model.get(ctx, projectId);
  }

  /** The building questions for one column node: regenerates its `generated` shapes and its levels'. */
  @Put("buildings/:nodeId")
  @Permission("locations", "edit")
  building(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("nodeId") nodeId: string, @Body() body: unknown) {
    return this.model.setBuilding(ctx, projectId, nodeId, parseInput(buildingInputSchema, body));
  }

  /** The road's cross-section template, on the project's alignment. */
  @Put("cross-section")
  @Permission("locations", "edit")
  crossSection(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Body() body: unknown) {
    return this.model.setCrossSection(ctx, projectId, parseInput(crossSectionInputSchema, body));
  }
}
