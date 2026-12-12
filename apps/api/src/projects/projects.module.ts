import { Global, Module } from "@nestjs/common";
import { ProjectAccessService } from "./project-access.service";
import { LookupsController, ProjectsController } from "./projects.controller";
import { ProjectsService } from "./projects.service";
import { PartyImportAdapter } from "./party-import.adapter";

@Global()
@Module({
  controllers: [ProjectsController, LookupsController],
  providers: [ProjectsService, ProjectAccessService, PartyImportAdapter],
  exports: [ProjectAccessService, ProjectsService],
})
export class ProjectsModule {}
