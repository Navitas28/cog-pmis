import { Global, Module } from "@nestjs/common";
import { ProjectAccessService } from "./project-access.service";
import { LookupsController, ProjectsController } from "./projects.controller";
import { ProjectsService } from "./projects.service";

@Global()
@Module({
  controllers: [ProjectsController, LookupsController],
  providers: [ProjectsService, ProjectAccessService],
  exports: [ProjectAccessService, ProjectsService],
})
export class ProjectsModule {}
