import { Module } from "@nestjs/common";
import { ImportsModule } from "../imports/imports.module";
import { ScheduleModule } from "../schedule/schedule.module";
import { SettingsModule } from "../settings/settings.module";
import { ProjectImportsController } from "./project-imports.controller";
import { PROJECT_IMPORT_QUEUE_OPTIONS, ProjectImportsService } from "./project-imports.service";

/** Project import (ADR 0026): composes the converter, the outline classifier and the import engine. */
@Module({
  imports: [ImportsModule, ScheduleModule, SettingsModule],
  controllers: [ProjectImportsController],
  providers: [ProjectImportsService, { provide: PROJECT_IMPORT_QUEUE_OPTIONS, useValue: {} }],
})
export class ProjectImportsModule {}
