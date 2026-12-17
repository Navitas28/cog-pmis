import { Module } from "@nestjs/common";
import { TasksModule } from "../tasks/tasks.module";
import { DesignController } from "./design.controller";
import { DesignService } from "./design.service";

/** Design files, their versions and the design freeze (domain model 16, ADR 0035): review work is handed out as tasks. */
@Module({ imports: [TasksModule], controllers: [DesignController], providers: [DesignService] })
export class DesignModule {}
