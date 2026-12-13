import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from "@nestjs/common";
import { approvalSubmitInput, SIDES } from "@pmis/shared";
import { z } from "zod";
import { parseInput } from "../common/errors";
import { Redact } from "../common/redact";
import { Ctx, Permission, type RequestContext } from "../common/request-context";
import { AllocationsService } from "./allocations.service";
import { BoqService } from "./boq.service";

const nullableNum = z.number().nonnegative().nullable().optional();
const updateItem = z.object({
  name: z.string().trim().min(1).max(500).optional(),
  description: z.string().max(4000).nullable().optional(),
  /** A category key of the project's vertical pack, or null for none (domain model 9.2). */
  category: z.string().max(100).nullable().optional(),
  /** Confirms a category change of an item with progress recorded by stage; without it such a change is a 409. */
  confirmStageChange: z.boolean().optional(),
  unit: z.string().max(30).nullable().optional(),
  quantity: nullableNum,
  rate: nullableNum,
  budgetQuantity: nullableNum,
  budgetRate: nullableNum,
});
const createItem = z.object({
  parentId: z.string().uuid().nullish(),
  code: z.string().trim().max(40).optional(),
  name: z.string().trim().min(1).max(500),
  /** Left out: a sub-item takes its parent's category. */
  category: z.string().max(100).nullable().optional(),
  unit: z.string().max(30).nullable().optional(),
  quantity: nullableNum,
  rate: nullableNum,
});
const allocationInput = z.object({
  boqItemId: z.string().uuid(),
  locationNodeId: z.string().uuid(),
  quantity: z.number().positive(),
  fromChainage: z.number().nonnegative().optional(),
  toChainage: z.number().nonnegative().optional(),
  side: z.enum(SIDES).optional(),
  layer: z.string().optional(),
});

@Controller("projects/:projectId")
export class BoqController {
  constructor(
    private readonly boq: BoqService,
    private readonly allocations: AllocationsService,
  ) {}

  @Get("boq")
  @Permission("boq", "view")
  @Redact({ "[]": "boq_item" })
  list(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string) {
    return this.boq.list(ctx, projectId);
  }

  /** Every BOQ import, newest first (ADR 0012). */
  @Get("boq/revisions")
  @Permission("boq", "view")
  revisions(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string) {
    return this.boq.revisions(ctx, projectId);
  }

  @Post("boq/items")
  @Permission("boq", "create")
  @Redact({ "": "boq_item" })
  createItem(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Body() body: unknown) {
    return this.boq.create(ctx, projectId, parseInput(createItem, body));
  }

  @Patch("boq/items/:itemId")
  @Permission("boq", "edit")
  @Redact({ "": "boq_item" })
  updateItem(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("itemId") itemId: string, @Body() body: unknown) {
    return this.boq.update(ctx, projectId, itemId, parseInput(updateItem, body));
  }

  @Delete("boq/items/:itemId")
  @HttpCode(204)
  @Permission("boq", "delete")
  removeItem(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("itemId") itemId: string) {
    return this.boq.remove(ctx, projectId, itemId);
  }

  /** Submits the draft items for confirmation through the approval engine (ADR 0011). */
  @Post("boq/submit")
  @Permission("boq", "edit")
  @Redact({ "": "approval_request", "steps[]": "approval_step" })
  submit(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Body() body: unknown) {
    return this.boq.submitForApproval(ctx, projectId, parseInput(approvalSubmitInput, body ?? {}).note);
  }

  @Get("allocations")
  @Permission("boq", "view")
  @Redact({ "[]": "allocation" })
  listAllocations(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Query("boqItemId") boqItemId?: string, @Query("locationNodeId") locationNodeId?: string) {
    return this.allocations.list(ctx, projectId, { boqItemId, locationNodeId });
  }

  @Post("allocations")
  @Permission("boq", "create")
  createAllocation(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Body() body: unknown) {
    return this.allocations.create(ctx, projectId, parseInput(allocationInput, body));
  }

  @Post("allocations/distribute")
  @Permission("boq", "create")
  distribute(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Body() body: unknown) {
    const input = parseInput(z.object({ boqItemId: z.string().uuid(), parentNodeId: z.string().uuid(), nodeType: z.string().min(1), layer: z.string().optional() }), body);
    return this.allocations.distribute(ctx, projectId, input);
  }

  @Patch("allocations/:allocationId")
  @Permission("boq", "edit")
  updateAllocation(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("allocationId") id: string, @Body() body: unknown) {
    return this.allocations.update(ctx, projectId, id, parseInput(z.object({ quantity: z.number().positive() }), body));
  }

  @Delete("allocations/:allocationId")
  @HttpCode(204)
  @Permission("boq", "delete")
  removeAllocation(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("allocationId") id: string) {
    return this.allocations.remove(ctx, projectId, id);
  }
}
