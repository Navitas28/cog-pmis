import { Body, Controller, Delete, Get, Header, HttpCode, Param, Patch, Post, Query, Res } from "@nestjs/common";
import { statutoryApprovalInput, statutoryApprovalUpdateInput, statutoryDocumentUploadInput, statutoryRejectInput, statutoryVerifyInput } from "@pmis/shared";
import type { Response } from "express";
import { parseInput } from "../common/errors";
import { Ctx, Permission, type RequestContext } from "../common/request-context";
import { DOWNLOAD_URL_TTL_S } from "../storage/storage.service";
import { StatutoryService } from "./statutory.service";

/**
 * Statutory approvals of a project and their documents (domain model 16.1, ADR 0035).
 * Create uploads documents, approve verifies and reject rejects them; nobody decides on a document they uploaded.
 */
@Controller("projects/:projectId/statutory-approvals")
export class StatutoryController {
  constructor(private readonly statutory: StatutoryService) {}

  @Get()
  @Permission("statutory", "view")
  list(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string) {
    return this.statutory.list(ctx, projectId);
  }

  @Post()
  @Permission("statutory", "create")
  create(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Body() body: unknown) {
    return this.statutory.create(ctx, projectId, parseInput(statutoryApprovalInput, body));
  }

  @Patch(":id")
  @Permission("statutory", "edit")
  update(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("id") id: string, @Body() body: unknown) {
    return this.statutory.update(ctx, projectId, id, parseInput(statutoryApprovalUpdateInput, body));
  }

  @Delete(":id")
  @HttpCode(204)
  @Permission("statutory", "delete")
  remove(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("id") id: string) {
    return this.statutory.remove(ctx, projectId, id);
  }

  @Get(":id/documents")
  @Permission("statutory", "view")
  documents(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("id") id: string) {
    return this.statutory.documents(ctx, projectId, id);
  }

  /** Step 1 of an upload: a signed link to PUT the file straight to storage. */
  @Post(":id/documents/uploads")
  @Permission("statutory", "create")
  upload(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("id") id: string, @Body() body: unknown) {
    return this.statutory.createUpload(ctx, projectId, id, parseInput(statutoryDocumentUploadInput, body));
  }

  /** Step 2: check the uploaded bytes and submit the document for verification. */
  @Post("documents/:documentId/complete")
  @HttpCode(200)
  @Permission("statutory", "create")
  complete(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("documentId") documentId: string) {
    return this.statutory.complete(ctx, projectId, documentId);
  }

  @Post("documents/:documentId/verify")
  @HttpCode(200)
  @Permission("statutory", "approve")
  verify(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("documentId") documentId: string, @Body() body: unknown) {
    return this.statutory.decide(ctx, projectId, documentId, "verified", parseInput(statutoryVerifyInput, body ?? {}).comment);
  }

  @Post("documents/:documentId/reject")
  @HttpCode(200)
  @Permission("statutory", "reject")
  reject(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("documentId") documentId: string, @Body() body: unknown) {
    return this.statutory.decide(ctx, projectId, documentId, "rejected", parseInput(statutoryRejectInput, body).comment);
  }

  /** One document, with the approval it belongs to: where a notification about it opens. */
  @Get("documents/:documentId")
  @Permission("statutory", "view")
  getDocument(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("documentId") documentId: string) {
    return this.statutory.getDocument(ctx, projectId, documentId);
  }

  /** Redirects to a short-lived signed link; `download=1` saves the file instead of opening it. */
  @Get("documents/:documentId/file")
  @Header("Vary", "Cookie")
  @Permission("statutory", "view")
  async file(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("documentId") documentId: string, @Query("download") download: unknown, @Res() res: Response) {
    const url = await this.statutory.fileUrl(ctx, projectId, documentId, download === "1" || download === "true");
    res.setHeader("Cache-Control", `private, max-age=${DOWNLOAD_URL_TTL_S - 60}`);
    res.redirect(302, url);
  }

  /**
   * Your own unverified document with create or delete; anyone's unverified document with delete. Either action
   * will do, so the route asks only for view and the service decides (ADR 0036).
   */
  @Delete("documents/:documentId")
  @HttpCode(204)
  @Permission("statutory", "view")
  removeDocument(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("documentId") documentId: string) {
    return this.statutory.removeDocument(ctx, projectId, documentId);
  }
}
