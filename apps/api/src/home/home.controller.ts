import { Controller, Get, Param } from "@nestjs/common";
import { Redact } from "../common/redact";
import { Ctx, type RequestContext, SignedIn } from "../common/request-context";
import { HomeService } from "./home.service";
import { ProjectHomeService } from "./project-home.service";

/** Director home: the portfolio (domain model 19). Money widgets follow the role's field visibility (ADR 0019, 0023). */
@Controller("portfolio")
export class HomeController {
  constructor(private readonly home: HomeService) {}

  @Get()
  @SignedIn()
  @Redact({
    "projects[]": "project_summary",
    "projects[].period": "period_summary",
    money: "money_position",
    "approvals[]": "approval_request",
    "approvals[].steps[]": "approval_step",
    "cashFlow.months[]": "portfolio_cash_month",
    "cashFlow.toDate": "portfolio_cash_month",
    "costRisk[]": "cost_risk",
  })
  portfolio(@Ctx() ctx: RequestContext) {
    return this.home.portfolio(ctx);
  }
}

/** Project manager home: the parts of the project overview no other endpoint serves (domain model 19). */
@Controller("projects/:projectId/home")
export class ProjectHomeController {
  constructor(private readonly home: ProjectHomeService) {}

  @Get()
  @SignedIn()
  @Redact({ "targets[]": "period_target_point" })
  get(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string) {
    return this.home.get(ctx, projectId);
  }
}
