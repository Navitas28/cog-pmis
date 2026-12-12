import { Module } from "@nestjs/common";
import { BillingModule } from "../billing/billing.module";
import { ScheduleModule } from "../schedule/schedule.module";
import { VariationsModule } from "../variations/variations.module";
import { CashFlowController } from "./cash-flow.controller";
import { CashFlowService } from "./cash-flow.service";
import { CashForecastService } from "./cash-forecast.service";

/** Cash flow vs baseline and the cash forecast (domain model 13.1, ADR 0015). */
@Module({ imports: [BillingModule, ScheduleModule, VariationsModule], controllers: [CashFlowController], providers: [CashFlowService, CashForecastService], exports: [CashFlowService, CashForecastService] })
export class CashFlowModule {}
