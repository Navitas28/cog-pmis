import { Body, Controller, Delete, Get, Header, HttpCode, Param, Patch, Post, Query, Res, StreamableFile } from "@nestjs/common";
import {
  MEDIA_VARIANTS,
  mediaCompleteInput,
  SNAG_REPORT_FORMATS,
  snagCheckerInput,
  snagCloseInput,
  snagFilter,
  snagInput,
  snagPhotoUploadInput,
  snagResolveInput,
  snagSendBackInput,
  snagUpdateInput,
} from "@pmis/shared";
import type { Response } from "express";
import { z } from "zod";
import { parseInput } from "../common/errors";
import { Ctx, Permission, type RequestContext } from "../common/request-context";
import { DOWNLOAD_URL_TTL_S } from "../storage/storage.service";
import { SnagsService } from "./snags.service";

/**
 * Snags of a project (domain model 15.1). View opens the endpoints whose rule depends on the snag itself (who raised
 * it, who it is assigned to); the service checks that rule.
 */
@Controller("projects/:projectId/snags")
export class SnagsController {
  constructor(private readonly snags: SnagsService) {}

  @Get()
  @Permission("snags", "view")
  list(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Query() query: unknown) {
    return this.snags.list(ctx, projectId, parseInput(snagFilter, query));
  }

  /** What the forms choose from: people, companies, locations and, with view on the BOQ, its items. */
  @Get("options")
  @Permission("snags", "view")
  options(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string) {
    return this.snags.options(ctx, projectId);
  }

  /** The snag report: ?format=pdf (before and after photos) or xlsx, for one status or company if asked. */
  @Get("report")
  @Permission("snags", "export")
  async report(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Query() query: Record<string, unknown>) {
    const { format, ...rest } = query;
    const f = parseInput(z.enum(SNAG_REPORT_FORMATS).default("pdf"), format);
    const { bytes, fileName, type } = await this.snags.report(ctx, projectId, parseInput(snagFilter, rest), f);
    return new StreamableFile(bytes, { type, disposition: `attachment; filename="${fileName}"`, length: bytes.length });
  }

  @Post()
  @Permission("snags", "create")
  create(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Body() body: unknown) {
    return this.snags.create(ctx, projectId, parseInput(snagInput, body));
  }

  @Get(":id")
  @Permission("snags", "view")
  get(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("id") id: string) {
    return this.snags.get(ctx, projectId, id);
  }

  @Patch(":id")
  @Permission("snags", "view")
  update(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("id") id: string, @Body() body: unknown) {
    return this.snags.update(ctx, projectId, id, parseInput(snagUpdateInput, body));
  }

  @Delete(":id")
  @HttpCode(204)
  @Permission("snags", "delete")
  remove(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("id") id: string) {
    return this.snags.remove(ctx, projectId, id);
  }

  /** Marks the snag fixed, or not a defect. It then waits for someone else to check it. */
  @Post(":id/resolve")
  @Permission("snags", "view")
  resolve(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("id") id: string, @Body() body: unknown) {
    return this.snags.resolve(ctx, projectId, id, parseInput(snagResolveInput, body));
  }

  @Post(":id/close")
  @Permission("snags", "approve")
  close(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("id") id: string, @Body() body: unknown) {
    return this.snags.close(ctx, projectId, id, parseInput(snagCloseInput, body ?? {}).note);
  }

  /** Gives the check of a fix to someone else who may close snags. */
  @Post(":id/checker")
  @Permission("snags", "view")
  changeChecker(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("id") id: string, @Body() body: unknown) {
    return this.snags.changeChecker(ctx, projectId, id, parseInput(snagCheckerInput, body).checkerId);
  }

  /** Rejects a fix, or reopens a closed snag: back to open with what still needs doing. */
  @Post(":id/send-back")
  @Permission("snags", "reject")
  sendBack(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("id") id: string, @Body() body: unknown) {
    return this.snags.sendBack(ctx, projectId, id, parseInput(snagSendBackInput, body).note);
  }

  @Post(":id/photos/uploads")
  @Permission("snags", "view")
  uploads(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("id") id: string, @Body() body: unknown) {
    return this.snags.uploadPhotos(ctx, projectId, id, parseInput(snagPhotoUploadInput, body));
  }

  @Post(":id/photos/complete")
  @Permission("snags", "view")
  complete(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("id") id: string, @Body() body: unknown) {
    return this.snags.completePhotos(ctx, projectId, id, parseInput(mediaCompleteInput, body).mediaIds);
  }

  /** Redirects to a short-lived signed link, like the project's photos (ADR 0008). */
  @Get(":id/photos/:mediaId")
  @Header("Vary", "Cookie")
  @Permission("snags", "view")
  async photo(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("id") id: string, @Param("mediaId") mediaId: string, @Query("variant") variant: unknown, @Res() res: Response) {
    const v = parseInput(z.enum(MEDIA_VARIANTS).default("preview"), variant);
    const url = await this.snags.photoUrl(ctx, projectId, id, mediaId, v);
    res.setHeader("Cache-Control", `private, max-age=${DOWNLOAD_URL_TTL_S - 60}`);
    res.redirect(302, url);
  }
}
