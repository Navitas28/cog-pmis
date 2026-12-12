import { Controller, Get, Param, Query } from "@nestjs/common";
import { z } from "zod";
import { parseInput } from "../common/errors";
import { Redact } from "../common/redact";
import { Ctx, Permission, type RequestContext } from "../common/request-context";
import { ItemPositionService } from "./item-position.service";

@Controller("projects/:projectId/item-position")
export class ItemPositionController {
  constructor(private readonly position: ItemPositionService) {}

  @Get()
  @Permission("boq", "view")
  @Redact({ "items[]": "item_position", "allocations[]": "item_position" })
  get(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Query("asOf") asOf?: string) {
    return this.position.get(ctx, projectId, asOf ? parseInput(z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD"), asOf) : undefined);
  }
}
