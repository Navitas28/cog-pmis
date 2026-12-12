import { Module } from "@nestjs/common";
import { ActivityImportAdapter } from "./activity-import.adapter";
import { ScheduleController } from "./schedule.controller";
import { ScheduleForecastService } from "./forecast.service";
import { ScheduleService } from "./schedule.service";

@Module({ controllers: [ScheduleController], providers: [ActivityImportAdapter, ScheduleService, ScheduleForecastService], exports: [ScheduleForecastService, ScheduleService] })
export class ScheduleModule {}
