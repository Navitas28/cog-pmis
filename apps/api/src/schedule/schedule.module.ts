import { Module } from "@nestjs/common";
import { GapsModule } from "../gaps/gaps.module";
import { ImportsModule } from "../imports/imports.module";
import { ActivityImportAdapter } from "./activity-import.adapter";
import { BoqScheduleService } from "./boq-schedule.service";
import { ScheduleController } from "./schedule.controller";
import { ScheduleForecastService } from "./forecast.service";
import { ScheduleService } from "./schedule.service";

@Module({ imports: [GapsModule, ImportsModule], controllers: [ScheduleController], providers: [ActivityImportAdapter, BoqScheduleService, ScheduleService, ScheduleForecastService], exports: [ScheduleForecastService, ScheduleService] })
export class ScheduleModule {}
