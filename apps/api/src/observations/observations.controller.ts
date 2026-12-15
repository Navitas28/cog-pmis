import { Body, Controller, Get, Param, Post, Query, Res } from "@nestjs/common";
import { observationInput, observationReject } from "@pmis/shared";
import type { Response } from "express";
import { z } from "zod";
import { parseInput } from "../common/errors";
import { AdapterOnly, Ctx, DemoOnly, Permission, type RequestContext } from "../common/request-context";
import { ObservationsService } from "./observations.service";

/** Public adapter API for Photon (domain model 22). API keys only: every signed-in session is refused, an admin's too. */
@Controller("observations")
export class PhotonController {
  constructor(private readonly observations: ObservationsService) {}

  /** 201 when stored, 200 when the idempotency key was already received. */
  @Post()
  @AdapterOnly()
  async receive(@Ctx() ctx: RequestContext, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const result = await this.observations.ingest(ctx, parseInput(observationInput, body));
    res.status(result.duplicate ? 200 : 201);
    return result;
  }

  @Get("feedback")
  @AdapterOnly()
  feedback(@Ctx() ctx: RequestContext, @Query("since") since?: string) {
    return this.observations.feedback(ctx, since ? parseInput(z.string().datetime(), since) : undefined);
  }
}

@Controller("projects/:projectId/observations")
export class ObservationsController {
  constructor(private readonly observations: ObservationsService) {}

  @Get()
  @Permission("observations", "view")
  list(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Query("status") status?: string) {
    return this.observations.list(ctx, projectId, parseInput(z.enum(["open", "reviewed", "all"]).default("open"), status));
  }

  /** Demo stand-in for Photon (backlog A3). */
  @Post("sample")
  @DemoOnly()
  @Permission("observations", "create")
  sample(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Body() body: unknown) {
    const { count } = parseInput(z.object({ count: z.number().int().min(1).max(20).default(6) }), body ?? {});
    return this.observations.sample(ctx, projectId, count);
  }

  @Post(":observationId/accept")
  @Permission("observations", "approve")
  accept(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("observationId") id: string) {
    return this.observations.accept(ctx, projectId, id);
  }

  @Post(":observationId/reject")
  @Permission("observations", "reject")
  reject(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("observationId") id: string, @Body() body: unknown) {
    return this.observations.reject(ctx, projectId, id, parseInput(observationReject, body).reason);
  }
}
