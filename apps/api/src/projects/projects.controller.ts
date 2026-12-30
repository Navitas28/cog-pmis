import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query } from "@nestjs/common";
import { VERTICAL_KEYS } from "@pmis/shared";
import { z } from "zod";
import { parseInput } from "../common/errors";
import { Redact } from "../common/redact";
import { Ctx, Permission, type RequestContext } from "../common/request-context";
import { SettingsService } from "../settings/settings.service";
import { ProjectAccessService } from "./project-access.service";
import { ProjectDeletionService } from "./project-deletion.service";
import { ProjectsService } from "./projects.service";

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
const createInput = z
  .object({
    code: z.string().trim().min(1).max(30),
    name: z.string().trim().min(1).max(200),
    vertical: z.enum(VERTICAL_KEYS),
    customerPartyId: z.string().uuid().optional(),
    newCustomerName: z.string().trim().min(1).max(200).optional(),
    portfolioGroupId: z.string().uuid().nullish(),
    city: z.string().trim().max(100).optional(),
    startDate: isoDate.optional(),
    endDate: isoDate.optional(),
    lengthM: z.number().positive().max(2_000_000).optional(),
  })
  .refine((v) => !(v.startDate && v.endDate) || v.endDate > v.startDate, { message: "Finish date must be after start date", path: ["endDate"] });

/** An existing party or a new one by name, never both. */
const customerInput = z.union([
  z.object({ customerPartyId: z.string().uuid() }).strict(),
  z.object({ newCustomerName: z.string().trim().min(1).max(200) }).strict(),
]);

@Controller()
export class LookupsController {
  constructor(private readonly projects: ProjectsService) {}

  @Get("parties")
  @Permission("projects", "view")
  parties(@Ctx() ctx: RequestContext, @Query("role") role?: string) {
    return this.projects.parties(ctx, role);
  }

  /** Removes a party nobody uses: company settings, Parties (ADR 0035). */
  @Delete("parties/:id")
  @HttpCode(204)
  @Permission("settings", "edit")
  async removeParty(@Ctx() ctx: RequestContext, @Param("id", ParseUUIDPipe) id: string) {
    await this.projects.removeParty(ctx, id);
  }

  @Get("portfolio-groups")
  @Permission("projects", "view")
  groups(@Ctx() ctx: RequestContext) {
    return this.projects.portfolioGroups(ctx);
  }
}

@Controller("projects")
export class ProjectsController {
  constructor(
    private readonly projects: ProjectsService,
    private readonly access: ProjectAccessService,
    private readonly settings: SettingsService,
    private readonly deletion: ProjectDeletionService,
  ) {}

  @Get()
  @Permission("projects", "view")
  @Redact({ "[]": "project_summary" })
  list(@Ctx() ctx: RequestContext) {
    return this.projects.list(ctx);
  }

  @Post()
  @Permission("projects", "create")
  create(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    return this.projects.create(ctx, parseInput(createInput, body));
  }

  @Get(":projectId")
  @Permission("projects", "view")
  async get(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string) {
    const { geom: _geom, settings: overrides, ...project } = await this.access.get(ctx, projectId);
    /** Effective settings, so every screen applies the same thresholds as the API. */
    return { ...project, settings: await this.settings.forProject(ctx, { id: projectId, settings: overrides }) };
  }

  /** What the project holds, for the question asked before it is deleted. Admins only, checked in the service (ADR 0049). */
  @Get(":projectId/deletion")
  @Permission("settings", "edit")
  deletionPreview(@Ctx() ctx: RequestContext, @Param("projectId", ParseUUIDPipe) projectId: string) {
    return this.deletion.preview(ctx, projectId);
  }

  /** Deletes a project with everything in it, for good. Admins only, checked in the service (ADR 0049). */
  @Delete(":projectId")
  @HttpCode(204)
  @Permission("settings", "edit")
  async remove(@Ctx() ctx: RequestContext, @Param("projectId", ParseUUIDPipe) projectId: string) {
    await this.deletion.remove(ctx, projectId);
  }

  /** Sets or changes the customer of the project's upstream contract (plan B5). */
  @Put(":projectId/customer")
  @Permission("projects", "edit")
  setCustomer(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Body() body: unknown) {
    return this.projects.setCustomer(ctx, projectId, parseInput(customerInput, body));
  }

  @Get(":projectId/members")
  @Permission("projects", "view")
  async members(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string) {
    await this.access.get(ctx, projectId);
    return this.projects.members(ctx, projectId);
  }
}
