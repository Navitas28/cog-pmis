import { Global, Module } from "@nestjs/common";
import { APP_INTERCEPTOR } from "@nestjs/core";
import { gstLookupConfig } from "../env";
import { PartyGstFetch } from "../gst/gst-fetch.job";
import { GstLookupClient } from "../gst/gst-lookup.client";
import { NotificationsModule } from "../notifications/notifications.module";
import { ArchivedProjectInterceptor } from "./archived-project.interceptor";
import { ProjectAccessService } from "./project-access.service";
import { ProjectDeletionService } from "./project-deletion.service";
import { LookupsController, ProjectsController } from "./projects.controller";
import { ProjectsService } from "./projects.service";
import { PartyImportAdapter } from "./party-import.adapter";

@Global()
@Module({
  imports: [NotificationsModule],
  controllers: [ProjectsController, LookupsController],
  providers: [ProjectsService, ProjectAccessService, ProjectDeletionService, PartyImportAdapter, PartyGstFetch, { provide: GstLookupClient, useFactory: () => new GstLookupClient(gstLookupConfig()) }, { provide: APP_INTERCEPTOR, useClass: ArchivedProjectInterceptor }],
  exports: [ProjectAccessService, ProjectsService],
})
export class ProjectsModule {}
