import { Body, Controller, Get, Param, Patch, Put } from "@nestjs/common";
import { settingsPatchInput, settingsUpdateInput } from "@pmis/shared";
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

  /** Replaces the tenant's overrides whole: a field left out follows the built-in default. For API clients. */
  @Put("settings")
  @Permission("settings", "edit")
  updateTenant(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    return this.settings.updateTenant(ctx, parseInput(settingsUpdateInput, body));
  }

  /** Sets and resets the named fields only; other overrides stay as stored (ADR 0010). The settings screen uses it. */
  @Patch("settings")
  @Permission("settings", "edit")
  patchTenant(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    return this.settings.patchTenant(ctx, parseInput(settingsPatchInput, body));
  }

  /** Project settings: its overrides, what it inherits from the tenant, and the result. */
  @Get("projects/:projectId/settings")
  @Permission("projects", "view")
  project(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string) {
    return this.settings.getProject(ctx, projectId);
  }

  /** Replaces the project's overrides whole: a field left out follows the company setting. */
  @Put("projects/:projectId/settings")
  @Permission("projects", "edit")
  updateProject(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Body() body: unknown) {
    return this.settings.updateProject(ctx, projectId, parseInput(settingsUpdateInput, body));
  }

  /** Sets and resets the named fields only; other overrides stay as stored. */
  @Patch("projects/:projectId/settings")
  @Permission("projects", "edit")
  patchProject(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Body() body: unknown) {
    return this.settings.patchProject(ctx, projectId, parseInput(settingsPatchInput, body));
  }
}
