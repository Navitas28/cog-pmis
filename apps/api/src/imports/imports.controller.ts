import { Body, Controller, Get, HttpCode, Param, Post, Query, Res, UploadedFile, UseInterceptors } from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import { IMPORT_ACTIONS, IMPORT_MAX_BYTES, IMPORT_MAX_ROWS } from "@pmis/shared";
import type { Response } from "express";
import { z } from "zod";
import { parseInput } from "../common/errors";
import { Ctx, type RequestContext, SignedIn } from "../common/request-context";
import { ImportsService } from "./imports.service";

// One byte over the limit reaches the service, which answers with a message for people.
const upload = FileInterceptor("file", { limits: { fileSize: IMPORT_MAX_BYTES + 1 } });

const layoutQuery = z.object({ sheet: z.string().max(200).optional(), headerRow: z.coerce.number().int().min(0).max(1000).optional() });
const dryRunInput = z.object({
  sheet: z.string().min(1).max(200),
  headerRow: z.number().int().min(0).max(1000),
  mapping: z.record(z.string().max(100), z.number().int().min(0).max(1000)),
});
const choice = <const C extends readonly [string, string], K extends z.ZodType>(options: C, key: K) => z.object({ default: z.enum(options), except: z.array(key).max(IMPORT_MAX_ROWS) }).strict();
const revision = z.string().min(1).max(100);
const rowNumber = z.number().int().min(1);
const commitInput = z
  .object({
    adoptCalendar: z.boolean().optional(),
    replace: z
      .discriminatedUnion("mode", [
        z.object({ mode: z.literal("override"), revision }).strict(),
        z.object({ mode: z.literal("rebase"), revision, missing: choice(["keep", "remove"], z.string().uuid()), changed: choice(["file", "saved"], rowNumber), added: choice(["add", "skip"], rowNumber) }).strict(),
      ])
      .optional(),
    revision: revision.optional(),
  })
  .strict();
const rowsQuery = z.object({
  action: z.enum(IMPORT_ACTIONS).optional(),
  offset: z.coerce.number().int().min(0).default(0),
  limit: z.coerce.number().int().min(1).max(500).default(100),
});

/**
 * The import engine (domain model 20.2, ADR 0021). Which module's actions apply depends on the entity, so every route
 * is open to signed-in people and the service checks the entity's module: create to upload, map, dry-run, confirm
 * and revert (with edit for rows that change records), view for the log; and project access for project entities.
 */
@Controller()
export class ImportsController {
  constructor(private readonly imports: ImportsService) {}

  @Post("projects/:projectId/imports/:entity")
  @SignedIn()
  @UseInterceptors(upload)
  uploadProject(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("entity") entity: string, @UploadedFile() file?: Express.Multer.File) {
    return this.imports.upload(ctx, entity, projectId, file);
  }

  @Post("imports/:entity")
  @SignedIn()
  @UseInterceptors(upload)
  uploadTenant(@Ctx() ctx: RequestContext, @Param("entity") entity: string, @UploadedFile() file?: Express.Multer.File) {
    return this.imports.upload(ctx, entity, null, file);
  }

  /** The files an entity's import reads, for the upload screen's file picker. */
  @Get("imports/formats/:entity")
  @SignedIn()
  formats(@Param("entity") entity: string) {
    return this.imports.formats(entity);
  }

  @Get("projects/:projectId/imports")
  @SignedIn()
  projectLog(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string) {
    return this.imports.projectLog(ctx, projectId);
  }

  @Get("imports")
  @SignedIn()
  tenantLog(@Ctx() ctx: RequestContext) {
    return this.imports.tenantLog(ctx);
  }

  @Get("imports/batches/:batchId")
  @SignedIn()
  get(@Ctx() ctx: RequestContext, @Param("batchId") batchId: string) {
    return this.imports.get(ctx, batchId);
  }

  @Get("imports/batches/:batchId/analysis")
  @SignedIn()
  analysis(@Ctx() ctx: RequestContext, @Param("batchId") batchId: string, @Query() query: unknown) {
    return this.imports.analysis(ctx, batchId, parseInput(layoutQuery, query));
  }

  @Post("imports/batches/:batchId/dry-run")
  @SignedIn()
  @HttpCode(200)
  dryRun(@Ctx() ctx: RequestContext, @Param("batchId") batchId: string, @Body() body: unknown) {
    return this.imports.dryRun(ctx, batchId, parseInput(dryRunInput, body));
  }

  /** The checked file against the records that are there already, for the choice to override or rebase them. */
  @Get("imports/batches/:batchId/comparison")
  @SignedIn()
  comparison(@Ctx() ctx: RequestContext, @Param("batchId") batchId: string) {
    return this.imports.comparison(ctx, batchId);
  }

  @Post("imports/batches/:batchId/commit")
  @SignedIn()
  @HttpCode(200)
  commit(@Ctx() ctx: RequestContext, @Param("batchId") batchId: string, @Body() body: unknown) {
    return this.imports.commit(ctx, batchId, parseInput(commitInput, body ?? {}));
  }

  @Post("imports/batches/:batchId/revert")
  @SignedIn()
  @HttpCode(200)
  revert(@Ctx() ctx: RequestContext, @Param("batchId") batchId: string) {
    return this.imports.revert(ctx, batchId);
  }

  @Get("imports/batches/:batchId/rows")
  @SignedIn()
  rows(@Ctx() ctx: RequestContext, @Param("batchId") batchId: string, @Query() query: unknown) {
    return this.imports.rows(ctx, batchId, parseInput(rowsQuery, query));
  }

  /** Redirects to a short-lived signed link to the file as uploaded. */
  @Get("imports/batches/:batchId/file")
  @SignedIn()
  async file(@Ctx() ctx: RequestContext, @Param("batchId") batchId: string, @Res() res: Response) {
    const url = await this.imports.fileUrl(ctx, batchId);
    res.setHeader("Cache-Control", "no-store");
    res.redirect(302, url);
  }
}
