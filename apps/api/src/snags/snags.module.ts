import { Module } from "@nestjs/common";
import { MediaModule } from "../media/media.module";
import { TasksModule } from "../tasks/tasks.module";
import { SnagsController } from "./snags.controller";
import { SnagsService } from "./snags.service";

/** Snags (domain model 15.1, ADR 0033): photos through the media service, assignment through tasks. */
@Module({ imports: [MediaModule, TasksModule], controllers: [SnagsController], providers: [SnagsService] })
export class SnagsModule {}
