import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, UploadedFile, UseInterceptors } from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import { IMPORT_MAX_BYTES, projectImportPickInput, roleOverridesInput } from "@pmis/shared";
import { parseInput } from "../common/errors";
import { Ctx, Permission, type RequestContext } from "../common/request-context";
import { ProjectImportsService } from "./project-imports.service";

// One byte over the limit reaches the service, which answers with a message for people.
const upload = FileInterceptor("file", { limits: { fileSize: IMPORT_MAX_BYTES + 1 } });

/**
 * Project import (ADR 0026): a new project from one schedule file. Creating projects is what it does, so every route
 * needs the projects module's create action; the commit also needs create on locations, BOQ and schedule, and only
 * the person who uploaded the file picks, changes roles and commits.
 */
@Controller("project-imports")
export class ProjectImportsController {
  constructor(private readonly imports: ProjectImportsService) {}

  /** Multipart: `file` and the project fields (code, name, vertical, customerPartyId or newCustomerName, city, startDate, endDate). */
  @Post()
  @Permission("projects", "create")
  @UseInterceptors(upload)
  create(@Ctx() ctx: RequestContext, @Body() body: unknown, @UploadedFile() file?: Express.Multer.File) {
    return this.imports.upload(ctx, body, file);
  }

  @Get()
  @Permission("projects", "create")
  list(@Ctx() ctx: RequestContext) {
    return this.imports.list(ctx);
  }

  @Get(":id")
  @Permission("projects", "create")
  get(@Ctx() ctx: RequestContext, @Param("id") id: string) {
    return this.imports.get(ctx, id);
  }

  @Put(":id/project")
  @Permission("projects", "create")
  pick(@Ctx() ctx: RequestContext, @Param("id") id: string, @Body() body: unknown) {
    return this.imports.pickProject(ctx, id, parseInput(projectImportPickInput, body).projectKey);
  }

  @Put(":id/roles")
  @Permission("projects", "create")
  roles(@Ctx() ctx: RequestContext, @Param("id") id: string, @Body() body: unknown) {
    return this.imports.setRoles(ctx, id, parseInput(roleOverridesInput, body));
  }

  @Post(":id/commit")
  @Permission("projects", "create")
  @HttpCode(200)
  commit(@Ctx() ctx: RequestContext, @Param("id") id: string) {
    return this.imports.commit(ctx, id);
  }

  /** Discards an import whose file is not read yet (waiting for the schedule converter, say). */
  @Delete(":id")
  @Permission("projects", "create")
  @HttpCode(204)
  async discard(@Ctx() ctx: RequestContext, @Param("id") id: string) {
    await this.imports.discard(ctx, id);
  }

  @Post(":id/revert")
  @Permission("projects", "create")
  @HttpCode(200)
  revert(@Ctx() ctx: RequestContext, @Param("id") id: string) {
    return this.imports.revert(ctx, id);
  }
}
