import { Module } from "@nestjs/common";
import { AllocationsService } from "./allocations.service";
import { BoqController } from "./boq.controller";
import { BoqService } from "./boq.service";

@Module({ controllers: [BoqController], providers: [BoqService, AllocationsService], exports: [BoqService, AllocationsService] })
export class BoqModule {}
