import { Module } from "@nestjs/common";
import { ItemPositionController } from "./item-position.controller";
import { ItemPositionService } from "./item-position.service";

@Module({ controllers: [ItemPositionController], providers: [ItemPositionService] })
export class ItemPositionModule {}
