import { Body, Controller, Get, Param, Put } from "@nestjs/common";
import { settingsUpdateInput } from "@pmis/shared";
import { parseInput } from "../common/errors";
import { Ctx, Permission, type RequestContext } from "../common/request-context";
import { SettingsService } from "./settings.service";

@Controller()
export class SettingsController {
  constructor(private readonly settings: SettingsService) {}

  /** Tenant settings: the tenant's overrides and the result over the built-in defaults. */
  @Get("settings")
  @Permission("settings", "view")
  tenant(@Ctx() ctx: RequestContext) {
    return this.settings.getTenant(ctx);
  }

  @Put("settings")
  @Permission("settings", "edit")
  updateTenant(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    return this.settings.updateTenant(ctx, parseInput(settingsUpdateInput, body));
  }

  /** Project settings: its overrides, what it inherits from the tenant, and the result. */
  @Get("projects/:projectId/settings")
  @Permission("projects", "view")
  project(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string) {
    return this.settings.getProject(ctx, projectId);
  }

  @Put("projects/:projectId/settings")
  @Permission("projects", "edit")
  updateProject(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Body() body: unknown) {
    return this.settings.updateProject(ctx, projectId, parseInput(settingsUpdateInput, body));
  }
}
