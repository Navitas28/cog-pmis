import { Module } from "@nestjs/common";
import { GapsModule } from "../gaps/gaps.module";
import { ProgressModule } from "../progress/progress.module";
import { ObservationsController, PhotonController } from "./observations.controller";
import { ObservationsService } from "./observations.service";

@Module({ imports: [ProgressModule, GapsModule], controllers: [PhotonController, ObservationsController], providers: [ObservationsService] })
export class ObservationsModule {}
