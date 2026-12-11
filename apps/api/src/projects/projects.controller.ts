import { Controller, Get, Param } from "@nestjs/common";
import { Ctx, type RequestContext } from "../common/request-context";
import { ProjectAccessService } from "./project-access.service";
import { ProjectsService } from "./projects.service";

@Controller("projects")
export class ProjectsController {
  constructor(
    private readonly projects: ProjectsService,
    private readonly access: ProjectAccessService,
  ) {}

  @Get()
  list(@Ctx() ctx: RequestContext) {
    return this.projects.list(ctx);
  }

  @Get(":projectId")
  async get(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string) {
    const { geom: _geom, ...project } = await this.access.get(ctx, projectId);
    return project;
  }
}
