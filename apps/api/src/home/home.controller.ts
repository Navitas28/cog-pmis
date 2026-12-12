import { Controller, Get } from "@nestjs/common";
import { Redact } from "../common/redact";
import { Ctx, type RequestContext, SignedIn } from "../common/request-context";
import { HomeService } from "./home.service";

@Controller("portfolio")
export class HomeController {
  constructor(private readonly home: HomeService) {}

  @Get()
  @SignedIn()
  @Redact({ "projects[]": "project_summary", "projects[].period": "period_summary", money: "money_position" })
  portfolio(@Ctx() ctx: RequestContext) {
    return this.home.portfolio(ctx);
  }
}
