import { Module } from "@nestjs/common";
import { TasksModule } from "../tasks/tasks.module";
import { PeriodsController } from "./periods.controller";
import { PeriodsService } from "./periods.service";

@Module({ imports: [TasksModule], controllers: [PeriodsController], providers: [PeriodsService] })
export class PeriodsModule {}
