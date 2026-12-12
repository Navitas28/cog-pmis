import { Module } from "@nestjs/common";
import { ScheduleController } from "./schedule.controller";
import { ScheduleForecastService } from "./forecast.service";
import { ScheduleService } from "./schedule.service";

@Module({ controllers: [ScheduleController], providers: [ScheduleService, ScheduleForecastService], exports: [ScheduleForecastService, ScheduleService] })
export class ScheduleModule {}
