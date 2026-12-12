import { Module } from "@nestjs/common";
import { BoqModule } from "../boq/boq.module";
import { LocationsModule } from "../locations/locations.module";
import { ScheduleModule } from "../schedule/schedule.module";
import { ExportsController } from "./exports.controller";
import { ExportsService } from "./exports.service";

/** Metadata-driven Excel exports and import templates (ADR 0021). */
@Module({ imports: [BoqModule, ScheduleModule, LocationsModule], controllers: [ExportsController], providers: [ExportsService] })
export class ExportsModule {}
