/**
 * Typed sample responses of the 3D space endpoints (plan 3d-space-phase-a), so web work builds and tests without the
 * API. They parse against the shared contracts (fixtures.test.ts).
 */
export { buildingModel, buildingNodeSummary, buildingTimeline } from "./building";
export { FIXTURE_TODAY } from "./common";
export { roadModel, roadNodeSummary, roadTimeline } from "./road";
