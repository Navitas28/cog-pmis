import { Controller, Get, Param, Query } from "@nestjs/common";
import { GAP_AREAS } from "@pmis/shared";
import { z } from "zod";
import { parseInput } from "../common/errors";
import { Ctx, type RequestContext, SignedIn } from "../common/request-context";
import { GapsService } from "./gaps.service";

const gapsQuery = z.object({ area: z.enum(GAP_AREAS).optional() });

/**
 * Data gaps of a project (ADR 0026). Open to every signed-in member of the project: the service shows each gap only to
 * roles that view its module and, for money rules, see the money fields.
 */
@Controller("projects/:projectId/gaps")
export class GapsController {
  constructor(private readonly gaps: GapsService) {}

  /** { gaps: DataGap[] }, blocking first; ?area= keeps the gaps of one screen. */
  @Get()
  @SignedIn()
  async list(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Query() query: unknown) {
    const { area } = parseInput(gapsQuery, query);
    return { gaps: await this.gaps.check(ctx, projectId, area) };
  }
}
