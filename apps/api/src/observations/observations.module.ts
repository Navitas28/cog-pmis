import { Module } from "@nestjs/common";
import { ProgressModule } from "../progress/progress.module";
import { ObservationsController, PhotonController } from "./observations.controller";
import { ObservationsService } from "./observations.service";

@Module({ imports: [ProgressModule], controllers: [PhotonController, ObservationsController], providers: [ObservationsService] })
export class ObservationsModule {}
