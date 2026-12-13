import { Module } from "@nestjs/common";
import { GapsModule } from "../gaps/gaps.module";
import { MediaModule } from "../media/media.module";
import { ProgressController } from "./progress.controller";
import { ProgressService } from "./progress.service";

@Module({ imports: [MediaModule, GapsModule], controllers: [ProgressController], providers: [ProgressService], exports: [ProgressService] })
export class ProgressModule {}
