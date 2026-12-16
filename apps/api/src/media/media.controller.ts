import { BadRequestException, Body, Controller, Get, Header, Param, Post, Query, Res } from "@nestjs/common";
import { MEDIA_VARIANTS, mediaCompleteInput, mediaUploadInput } from "@pmis/shared";
import type { Response } from "express";
import { z } from "zod";
import { parseInput } from "../common/errors";
import { Ctx, Permission, type RequestContext } from "../common/request-context";
import { DOWNLOAD_URL_TTL_S } from "../storage/storage.service";
import { MediaService } from "./media.service";

@Controller("projects/:projectId/media")
export class MediaController {
  constructor(private readonly media: MediaService) {}

  /** Step 1 of an upload: signed links to PUT each file straight to storage. */
  @Post("uploads")
  @Permission("progress", "create", { adapter: true })
  uploads(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Body() body: unknown) {
    const input = parseInput(mediaUploadInput, body);
    // Snag photos go through the snag's endpoints, which check the snag permissions (ADR 0032).
    if (input.entityType !== "progress_entry") throw new BadRequestException("Files cannot be attached to this record");
    return this.media.createUploads(ctx, projectId, input);
  }

  /** Step 2: check the uploaded bytes, read EXIF, render thumbnails and attach the files. */
  @Post("complete")
  @Permission("progress", "create", { adapter: true })
  complete(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Body() body: unknown) {
    return this.media.complete(ctx, projectId, parseInput(mediaCompleteInput, body).mediaIds);
  }

  /** Geotagged photos as GeoJSON points for the map. */
  @Get("geo")
  @Permission("progress", "view")
  geo(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string) {
    return this.media.geo(ctx, projectId);
  }

  /**
   * Redirects to a short-lived signed link. The redirect itself may be cached by the browser for a little less
   * than the link's lifetime, so lists of thumbnails do not ask again on every render.
   */
  @Get(":mediaId")
  @Header("Vary", "Cookie")
  @Permission("progress", "view")
  async file(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("mediaId") mediaId: string, @Query("variant") variant: unknown, @Res() res: Response) {
    const v = parseInput(z.enum(MEDIA_VARIANTS).default("preview"), variant);
    const url = await this.media.url(ctx, projectId, mediaId, v);
    res.setHeader("Cache-Control", `private, max-age=${DOWNLOAD_URL_TTL_S - 60}`);
    res.redirect(302, url);
  }
}
