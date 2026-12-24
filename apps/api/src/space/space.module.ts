import { Module } from "@nestjs/common";
import { SpaceModelController } from "./model.controller";
import { SpaceModelService } from "./model.service";
import { SpaceNodeController } from "./node.controller";
import { SpaceNodeService } from "./node.service";
import { FromDrawingService } from "./plans/from-drawing.service";
import { SpaceMappingService } from "./plans/mapping.service";
import { SpacePlansController } from "./plans/plans.controller";
import { SpacePlansService } from "./plans/plans.service";
import { SpaceTimelineController } from "./timeline.controller";
import { SpaceTimelineService } from "./timeline.service";

/**
 * The 3D space (ADR 0027, domain model 18.2): the model of a project from its location tree and node shapes, the model
 * timeline, and the summary of one node. A view of the location tree; no business rule lives here.
 */
@Module({ controllers: [SpacePlansController, SpaceModelController, SpaceTimelineController, SpaceNodeController], providers: [FromDrawingService, SpaceMappingService, SpacePlansService, SpaceModelService, SpaceTimelineService, SpaceNodeService], exports: [SpaceModelService] })
export class SpaceModule {}
