import { getPack } from "@pmis/shared";
import { Box } from "lucide-react";
import { Page } from "@/components/Page";
import { Card, CardBody, EmptyState, PageLoading } from "@/components/ui";
import { useProject } from "@/features/project/useProject";
import { buildingModel, buildingTimeline, roadModel, roadTimeline } from "./fixtures";

/**
 * The 3D space of a project (ADR 0027), at /projects/:projectId/space. Loaded lazily, so three.js is only fetched here.
 * Shell until the scene lands: it reads the fixtures for the project's vertical and says what the scene will draw.
 */
export function SpacePage() {
  const project = useProject();
  if (project.isLoading || !project.data) return <PageLoading />;
  const corridor = getPack(project.data.vertical).space.kind === "corridor";
  const model = corridor ? roadModel : buildingModel;
  const timeline = corridor ? roadTimeline : buildingTimeline;
  const shaped = model.nodes.filter((n) => n.shape || n.fromChainage !== null).length;
  return (
    <Page title="3D view" subtitle={project.data.name}>
      <div data-testid="space-page">
        <Card>
          <CardBody>
            <EmptyState icon={Box} title="The 3D view is on its way" body={`Sample model: ${shaped} shapes and ${timeline.frames.length} months of replay.`} />
          </CardBody>
        </Card>
      </div>
    </Page>
  );
}
