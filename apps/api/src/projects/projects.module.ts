import { Global, Module } from "@nestjs/common";
import { APP_INTERCEPTOR } from "@nestjs/core";
import { gstLookupConfig } from "../env";
import { GstLookupClient } from "../gst/gst-lookup.client";
import { ArchivedProjectInterceptor } from "./archived-project.interceptor";
import { ProjectAccessService } from "./project-access.service";
import { ProjectDeletionService } from "./project-deletion.service";
import { LookupsController, ProjectsController } from "./projects.controller";
import { ProjectsService } from "./projects.service";
import { PartyImportAdapter } from "./party-import.adapter";

@Global()
@Module({
  controllers: [ProjectsController, LookupsController],
  providers: [ProjectsService, ProjectAccessService, ProjectDeletionService, PartyImportAdapter, { provide: GstLookupClient, useFactory: () => new GstLookupClient(gstLookupConfig()) }, { provide: APP_INTERCEPTOR, useClass: ArchivedProjectInterceptor }],
  exports: [ProjectAccessService, ProjectsService],
})
export class ProjectsModule {}
