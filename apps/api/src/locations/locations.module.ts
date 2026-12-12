import { Module } from "@nestjs/common";
import { LocationsController } from "./locations.controller";
import { LocationsService } from "./locations.service";
import { LocationImportAdapter } from "./location-import.adapter";

@Module({ controllers: [LocationsController], providers: [LocationsService, LocationImportAdapter], exports: [LocationsService] })
export class LocationsModule {}
