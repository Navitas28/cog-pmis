import { Controller, Get, Param, Query } from "@nestjs/common";
import { CASH_GRANULARITIES, INFLOW_BASES, OUTFLOW_BASES } from "@pmis/shared";
import { z } from "zod";
import { parseInput } from "../common/errors";
import { Ctx, type RequestContext } from "../common/request-context";
import { CashFlowService } from "./cash-flow.service";

const query = z.object({
  granularity: z.enum(CASH_GRANULARITIES).default("month"),
  // Default actual basis (open question 9, backlog C3): received for inflow, paid for outflow.
  inflowBasis: z.enum(INFLOW_BASES).default("received"),
  outflowBasis: z.enum(OUTFLOW_BASES).default("paid"),
  fyStartMonth: z.coerce.number().int().min(1).max(12).default(4),
  asOf: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD")
    .default(() => new Date().toISOString().slice(0, 10)),
});

@Controller("projects/:projectId/cash-flow")
export class CashFlowController {
  constructor(private readonly cash: CashFlowService) {}

  @Get()
  get(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Query() q: unknown) {
    return this.cash.get(ctx, projectId, parseInput(query, q));
  }
}
