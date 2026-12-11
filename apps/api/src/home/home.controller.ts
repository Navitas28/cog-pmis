import { Controller, Get } from "@nestjs/common";
import { Ctx, type RequestContext } from "../common/request-context";
import { HomeService } from "./home.service";

@Controller("portfolio")
export class HomeController {
  constructor(private readonly home: HomeService) {}

  @Get()
  portfolio(@Ctx() ctx: RequestContext) {
    return this.home.portfolio(ctx);
  }
}
