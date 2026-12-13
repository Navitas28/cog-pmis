import { Module } from "@nestjs/common";
import { ApprovalsModule } from "../approvals/approvals.module";
import { CashFlowModule } from "../cashflow/cash-flow.module";
import { GapsModule } from "../gaps/gaps.module";
import { ScheduleModule } from "../schedule/schedule.module";
import { HomeController, ProjectHomeController } from "./home.controller";
import { HomeService } from "./home.service";
import { ProjectHomeService } from "./project-home.service";

@Module({
  imports: [ApprovalsModule, CashFlowModule, GapsModule, ScheduleModule],
  controllers: [HomeController, ProjectHomeController],
  providers: [HomeService, ProjectHomeService],
})
export class HomeModule {}
