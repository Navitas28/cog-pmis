import { Controller, Get, Param, Query } from "@nestjs/common";
import { CASH_GRANULARITIES, INFLOW_BASES, OUTFLOW_BASES } from "@pmis/shared";
import { z } from "zod";
import { parseInput } from "../common/errors";
import { Redact } from "../common/redact";
import { Ctx, Permission, type RequestContext } from "../common/request-context";
import { CashFlowService } from "./cash-flow.service";
import { CashForecastService } from "./cash-forecast.service";

const query = z.object({
  granularity: z.enum(CASH_GRANULARITIES).default("month"),
  // Default actual basis (open question 9, backlog C3): received for inflow, paid for outflow.
  inflowBasis: z.enum(INFLOW_BASES).default("received"),
  outflowBasis: z.enum(OUTFLOW_BASES).default("paid"),
  fyStartMonth: z.coerce.number().int().min(1).max(12).default(4),
  asOf: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD")
    .optional(),
});

@Controller("projects/:projectId/cash-flow")
export class CashFlowController {
  constructor(
    private readonly cash: CashFlowService,
    private readonly forecasts: CashForecastService,
  ) {}

  @Get()
  @Permission("cash", "view")
  @Redact({ "periods[]": "cash_flow_period", "forecast.totals": "cash_totals" })
  get(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Query() q: unknown) {
    return this.cash.get(ctx, projectId, parseInput(query, q));
  }

  /** Every forecast line with its basis, dates and terms (ADR 0015). */
  @Get("forecast")
  @Permission("cash", "view")
  @Redact({ currentTerms: "payment_terms", totals: "cash_totals", "lines[]": "cash_forecast_line" })
  forecast(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string) {
    return this.forecasts.forProject(ctx, projectId);
  }
}
