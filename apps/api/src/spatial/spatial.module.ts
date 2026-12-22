import { Module } from "@nestjs/common";
import { SpatialController } from "./spatial.controller";
import { SpatialService } from "./spatial.service";
import { SpaceModule } from "../space/space.module";

@Module({ imports: [SpaceModule], controllers: [SpatialController], providers: [SpatialService] })
export class SpatialModule {}
