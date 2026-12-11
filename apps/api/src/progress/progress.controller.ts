import { Body, Controller, Get, Param, Post, Query, StreamableFile, UploadedFiles, UseInterceptors } from "@nestjs/common";
import { FilesInterceptor } from "@nestjs/platform-express";
import { progressInput } from "@pmis/shared";
import { z } from "zod";
import { parseInput } from "../common/errors";
import { Ctx, type RequestContext, Roles } from "../common/request-context";
import { ProgressService } from "./progress.service";

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
const photos = FilesInterceptor("photos", 6, { limits: { fileSize: 10 * 1024 * 1024 } });

@Controller("projects/:projectId")
export class ProgressController {
  constructor(private readonly progress: ProgressService) {}

  @Post("progress-entries")
  @Roles("project_manager", "site_engineer", "adapter")
  record(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Body() body: unknown) {
    return this.progress.record(ctx, projectId, parseInput(progressInput, body));
  }

  @Get("progress-entries")
  list(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Query() query: unknown) {
    const f = parseInput(z.object({ locationNodeId: z.string().uuid().optional(), allocationId: z.string().uuid().optional(), limit: z.coerce.number().int().optional() }), query);
    return this.progress.list(ctx, projectId, f);
  }

  @Post("progress-entries/photos")
  @Roles("project_manager", "site_engineer")
  @UseInterceptors(photos)
  addPhotos(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @UploadedFiles() files: Express.Multer.File[] | undefined, @Body() body: unknown) {
    const { entryIds } = parseInput(z.object({ entryIds: z.preprocess((v) => (typeof v === "string" ? JSON.parse(v) : v), z.array(z.string().uuid()).min(1).max(500)) }), body);
    return this.progress.addPhotos(ctx, projectId, entryIds, files ?? []);
  }

  @Get("progress/locations")
  locations(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Query("asOf") asOf?: string) {
    return this.progress.locations(ctx, projectId, asOf ? parseInput(isoDate, asOf) : undefined);
  }

  @Get("progress/curve")
  curve(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Query("asOf") asOf?: string) {
    return this.progress.curve(ctx, projectId, asOf ? parseInput(isoDate, asOf) : undefined);
  }

  @Get("progress/linear")
  linear(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string) {
    return this.progress.linear(ctx, projectId);
  }

  @Get("media/:mediaId")
  async photo(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("mediaId") mediaId: string) {
    const p = await this.progress.photo(ctx, projectId, mediaId);
    return new StreamableFile(p.bytes, {
      type: p.mimeType,
      disposition: `inline; filename="${encodeURIComponent(p.fileName)}"`,
      length: p.bytes.length,
    });
  }
}
