import { Controller, Get, Param, Query, StreamableFile } from "@nestjs/common";
import { Ctx, Permission, type RequestContext } from "../common/request-context";
import { type ExcelFile, ExportsService } from "./exports.service";

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const send = ({ file, fileName }: ExcelFile) => new StreamableFile(file, { type: XLSX, disposition: `attachment; filename="${fileName}"`, length: file.length });

/**
 * Excel exports and import templates of the entities with a definition (domain model 20, ADR 0021). Each route sits
 * beside its entity's list and takes the list's filters; export needs the module's export action, a template its
 * create action (it is the first step of an import). Columns follow the caller's field visibility (ADR 0019).
 */
@Controller()
export class ExportsController {
  constructor(private readonly exports: ExportsService) {}

  @Get("projects/:projectId/boq/export")
  @Permission("boq", "export")
  async boq(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Query() query: unknown) {
    return send(await this.exports.exportProject(ctx, "boq_item", projectId, query));
  }

  @Get("projects/:projectId/allocations/export")
  @Permission("boq", "export")
  async allocations(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Query() query: unknown) {
    return send(await this.exports.exportProject(ctx, "allocation", projectId, query));
  }

  @Get("projects/:projectId/activities/export")
  @Permission("schedule", "export")
  async activities(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Query() query: unknown) {
    return send(await this.exports.exportProject(ctx, "activity", projectId, query));
  }

  @Get("projects/:projectId/locations/export")
  @Permission("locations", "export")
  async locations(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Query() query: unknown) {
    return send(await this.exports.exportProject(ctx, "location_node", projectId, query));
  }

  @Get("parties/export")
  @Permission("projects", "export")
  async parties(@Ctx() ctx: RequestContext, @Query() query: unknown) {
    return send(await this.exports.exportTenant(ctx, "party", query));
  }

  @Get("projects/:projectId/boq/template")
  @Permission("boq", "create")
  async boqTemplate(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string) {
    return send(await this.exports.projectTemplate(ctx, "boq_item", projectId));
  }

  @Get("projects/:projectId/allocations/template")
  @Permission("boq", "create")
  async allocationsTemplate(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string) {
    return send(await this.exports.projectTemplate(ctx, "allocation", projectId));
  }

  @Get("projects/:projectId/activities/template")
  @Permission("schedule", "create")
  async activitiesTemplate(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string) {
    return send(await this.exports.projectTemplate(ctx, "activity", projectId));
  }

  @Get("projects/:projectId/locations/template")
  @Permission("locations", "create")
  async locationsTemplate(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string) {
    return send(await this.exports.projectTemplate(ctx, "location_node", projectId));
  }

  @Get("parties/template")
  @Permission("projects", "create")
  async partiesTemplate(@Ctx() ctx: RequestContext) {
    return send(await this.exports.tenantTemplate(ctx, "party"));
  }
}
