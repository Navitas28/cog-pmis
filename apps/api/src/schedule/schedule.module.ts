import { Module } from "@nestjs/common";
import { GapsModule } from "../gaps/gaps.module";
import { ActivityImportAdapter } from "./activity-import.adapter";
import { ScheduleController } from "./schedule.controller";
import { ScheduleForecastService } from "./forecast.service";
import { ScheduleService } from "./schedule.service";

@Module({ imports: [GapsModule], controllers: [ScheduleController], providers: [ActivityImportAdapter, ScheduleService, ScheduleForecastService], exports: [ScheduleForecastService, ScheduleService] })
export class ScheduleModule {}
