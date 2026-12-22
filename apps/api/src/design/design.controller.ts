import { Body, Controller, Delete, Get, Header, HttpCode, NotFoundException, Param, Patch, Post, Put, Query, Res } from "@nestjs/common";
import {
  derivedKinds,
  type DerivedKind,
  designDecisionInput,
  designFileUpdateInput,
  designFolderInput,
  designFolderUpdateInput,
  designNewFileInput,
  designNodesInput,
  designNewVersionInput,
  designReasonInput,
} from "@pmis/shared";
import type { Response } from "express";
import { parseInput } from "../common/errors";
import { Ctx, Permission, type RequestContext } from "../common/request-context";
import { DOWNLOAD_URL_TTL_S } from "../storage/storage.service";
import { DesignFoldersService } from "./design-folders.service";
import { DesignLinksService } from "./design-links.service";
import { DesignService } from "./design.service";

/**
 * Design files of a project (domain model 16, ADR 0035). Deciding a version also needs someone other than its
 * uploader; the service checks that and the freeze.
 */
@Controller("projects/:projectId/design")
export class DesignController {
  constructor(
    private readonly design: DesignService,
    private readonly folders: DesignFoldersService,
    private readonly links: DesignLinksService,
  ) {}

  /** Status of the design, folders and every file with its versions. */
  @Get()
  @Permission("design", "view")
  overview(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string) {
    return this.design.overview(ctx, projectId);
  }

  @Post("folders")
  @Permission("design", "edit")
  createFolder(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Body() body: unknown) {
    return this.folders.createFolder(ctx, projectId, parseInput(designFolderInput, body));
  }

  @Patch("folders/:id")
  @Permission("design", "edit")
  renameFolder(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("id") id: string, @Body() body: unknown) {
    return this.folders.renameFolder(ctx, projectId, id, parseInput(designFolderUpdateInput, body).name);
  }

  @Delete("folders/:id")
  @HttpCode(204)
  @Permission("design", "edit")
  deleteFolder(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("id") id: string) {
    return this.folders.deleteFolder(ctx, projectId, id);
  }

  /** Step 1 of a new file: its first version and a signed upload link. */
  @Post("files/uploads")
  @Permission("design", "create")
  startFile(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Body() body: unknown) {
    return this.design.startFile(ctx, projectId, parseInput(designNewFileInput, body));
  }

  /** The files linked to a location or to anything below it (the Drawings tab of the 3D view). */
  @Get("files")
  @Permission("design", "view")
  atNode(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Query("node") node: unknown) {
    return this.links.filesAtNode(ctx, projectId, typeof node === "string" ? node : "");
  }

  /** Replaces the locations a file is linked to. Allowed while the design is frozen. */
  @Put("files/:id/nodes")
  @Permission("design", "edit")
  setNodes(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("id") id: string, @Body() body: unknown) {
    return this.links.setNodes(ctx, projectId, id, parseInput(designNodesInput, body).nodeIds).then(() => this.design.file(ctx, projectId, id));
  }

  @Get("files/:id")
  @Permission("design", "view")
  file(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("id") id: string) {
    return this.design.file(ctx, projectId, id);
  }

  @Patch("files/:id")
  @Permission("design", "edit")
  update(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("id") id: string, @Body() body: unknown) {
    return this.design.update(ctx, projectId, id, parseInput(designFileUpdateInput, body));
  }

  @Delete("files/:id")
  @HttpCode(204)
  @Permission("design", "delete")
  remove(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("id") id: string) {
    return this.design.remove(ctx, projectId, id);
  }

  @Post("files/:id/versions/uploads")
  @Permission("design", "create")
  startVersion(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("id") id: string, @Body() body: unknown) {
    return this.design.startVersion(ctx, projectId, id, parseInput(designNewVersionInput, body));
  }

  /** Step 2: after the browser sent the bytes. Checks them and makes the version visible. */
  @Post("files/:id/versions/:versionId/complete")
  @Permission("design", "create")
  complete(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("id") id: string, @Param("versionId") versionId: string) {
    return this.design.completeVersion(ctx, projectId, id, versionId);
  }

  /** Redirects to a short-lived signed link: shown in the browser for PDF and photos, else a download. */
  @Get("files/:id/versions/:versionId/content")
  @Header("Vary", "Cookie")
  @Permission("design", "view")
  async content(
    @Ctx() ctx: RequestContext,
    @Param("projectId") projectId: string,
    @Param("id") id: string,
    @Param("versionId") versionId: string,
    @Query("download") download: unknown,
    @Res() res: Response,
  ) {
    const url = await this.design.contentUrl(ctx, projectId, id, versionId, download === "1");
    res.setHeader("Cache-Control", `private, max-age=${DOWNLOAD_URL_TTL_S - 60}`);
    res.redirect(302, url);
  }

  /** The drawing document, thumbnail or converted DXF of a CAD version: a redirect to a short signed link. */
  @Get("files/:id/versions/:versionId/derived/:kind")
  @Header("Vary", "Cookie")
  @Permission("design", "view")
  async derived(
    @Ctx() ctx: RequestContext,
    @Param("projectId") projectId: string,
    @Param("id") id: string,
    @Param("versionId") versionId: string,
    @Param("kind") kind: string,
    @Res() res: Response,
  ) {
    if (!(derivedKinds as readonly string[]).includes(kind)) throw new NotFoundException("File not found");
    const url = await this.design.derivedUrl(ctx, projectId, id, versionId, kind as DerivedKind);
    res.setHeader("Cache-Control", `private, max-age=${DOWNLOAD_URL_TTL_S - 60}`);
    res.redirect(302, url);
  }

  /** Try again, for a drawing that could not be prepared. */
  @Post("files/:id/versions/:versionId/derive")
  @Permission("design", "create")
  derive(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("id") id: string, @Param("versionId") versionId: string) {
    return this.design.retryDerivation(ctx, projectId, id, versionId);
  }

  @Post("files/:id/review")
  @Permission("design", "approve")
  review(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("id") id: string, @Body() body: unknown) {
    return this.design.review(ctx, projectId, id, parseInput(designDecisionInput, body ?? {}).note);
  }

  @Post("files/:id/approve")
  @Permission("design", "approve")
  approve(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("id") id: string, @Body() body: unknown) {
    return this.design.approve(ctx, projectId, id, parseInput(designDecisionInput, body ?? {}).note);
  }

  @Post("files/:id/reject")
  @Permission("design", "reject")
  reject(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("id") id: string, @Body() body: unknown) {
    return this.design.reject(ctx, projectId, id, parseInput(designReasonInput, body).note);
  }

  /** The customer turned down an approved version. */
  @Post("files/:id/client-reject")
  @Permission("design", "approve")
  clientReject(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("id") id: string, @Body() body: unknown) {
    return this.design.clientReject(ctx, projectId, id, parseInput(designReasonInput, body).note);
  }

  @Post("freeze")
  @Permission("design_freeze", "edit")
  freeze(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Body() body: unknown) {
    return this.design.freeze(ctx, projectId, parseInput(designDecisionInput, body ?? {}).note);
  }

  @Post("reopen")
  @Permission("design_freeze", "edit")
  reopen(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Body() body: unknown) {
    return this.design.reopen(ctx, projectId, parseInput(designReasonInput, body).note);
  }
}
