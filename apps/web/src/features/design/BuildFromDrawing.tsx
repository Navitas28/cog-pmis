/**
 * The way into "build the 3D model from drawings" from the design pages (docs/drawing-to-3d-guide.md). The same screen
 * opens from the 3D view; here it also says which drawing it was opened from.
 */
import { useNavigate } from "@tanstack/react-router";
import { lazy, Suspense } from "react";
import { useAccess } from "@/features/auth/session";
import { useSpaceModel } from "@/features/space/hooks/useSpace";

// Loaded when opened: it brings the drawing viewer and the map.
const FromDrawingModal = lazy(() => import("@/features/space/setup/FromDrawingModal").then((m) => ({ default: m.FromDrawingModal })));

export const BUILD_LABEL = "Build from drawings";

/** The space model, and whether this person may build it from a drawing: a stacked project, and locations to edit. */
export function useBuildFromDrawing(projectId: string) {
  const { can } = useAccess();
  const model = useSpaceModel(projectId);
  const canBuild = can("locations", "edit") && can("design", "view") && model.data?.space.kind === "stack";
  return { canBuild, model: model.data };
}

export function BuildFromDrawing({ projectId, fileId, onClose }: { projectId: string; fileId?: string; onClose: () => void }) {
  const { model } = useBuildFromDrawing(projectId);
  const navigate = useNavigate();
  if (!model) return null;
  return (
    <Suspense fallback={null}>
      <FromDrawingModal
        projectId={projectId}
        model={model}
        initialFileId={fileId}
        onClose={onClose}
        onBuilt={() => {
          onClose();
          void navigate({ to: "/projects/$projectId/space", params: { projectId }, search: { plans: true } });
        }}
      />
    </Suspense>
  );
}
