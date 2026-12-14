import type { CrossSectionInput, SpaceModel } from "@pmis/shared";
import { Box } from "lucide-react";
import { type ReactNode, useMemo } from "react";
import { Scene } from "../Scene";
import { type BuildingPreview as BuildingAnswersPreview, BuildingSetup } from "../setup/BuildingSetup";
import { RoadSetup } from "../setup/RoadSetup";
import type { SpaceColorSettings } from "../view-model/types";
import { buildingPreviewModel, roadPreviewModel } from "./preview-model";

const noop = () => undefined;

/**
 * The setup wizard of the model (W3's cards) on the 3D space page: the building questions for a stack pack, the
 * cross-section for a corridor pack, each with a live 3D preview of what saving would draw.
 */
export function SpaceSetup({
  projectId,
  model,
  columnNodeId,
  settings,
  onDone,
  onCancel,
}: {
  projectId: string;
  model: SpaceModel;
  columnNodeId: string | null;
  settings: SpaceColorSettings;
  onDone: (model: SpaceModel) => void;
  onCancel: () => void;
}): ReactNode {
  return (
    <div className="h-full overflow-y-auto bg-canvas px-4 py-5 sm:px-6" data-testid="space-setup">
      <div className="mx-auto max-w-[90rem]">
        {model.space.kind === "stack" ? (
          <BuildingSetup
            projectId={projectId}
            model={model}
            columnNodeId={columnNodeId}
            onDone={onDone}
            onCancel={onCancel}
            preview={(p) => <BuildingPreview model={model} preview={p} settings={settings} />}
          />
        ) : (
          <RoadSetup
            projectId={projectId}
            model={model}
            onDone={onDone}
            onCancel={onCancel}
            preview={(input) => <RoadPreview model={model} input={input} settings={settings} />}
          />
        )}
      </div>
    </div>
  );
}

function BuildingPreview({ model, preview, settings }: { model: SpaceModel; preview: BuildingAnswersPreview; settings: SpaceColorSettings }) {
  // The answers come back as new objects each render; the scene rebuilds only when a value changes.
  const key = JSON.stringify(preview);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const would = useMemo(() => buildingPreviewModel(model, preview.columnNodeId, preview.input, preview.levels), [model, key]);
  return <PreviewScene model={would} settings={settings} />;
}

function RoadPreview({ model, input, settings }: { model: SpaceModel; input: CrossSectionInput | null; settings: SpaceColorSettings }) {
  // The answers come back as a new object each render; the scene rebuilds only when a value changes.
  const key = JSON.stringify(input);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const would = useMemo(() => roadPreviewModel(model, input), [model, key]);
  return <PreviewScene model={would} settings={settings} />;
}

/** A small scene of the model the answers would make; a calm placeholder while an answer is not valid. */
function PreviewScene({ model, settings }: { model: SpaceModel | null; settings: SpaceColorSettings }) {
  if (!model) {
    return (
      <div className="grid h-full min-h-[16rem] place-items-center p-6 text-center text-[0.8125rem] text-muted">
        <div>
          <Box className="mx-auto mb-2 size-6 text-brand-300" aria-hidden />
          The 3D preview shows once the answers are complete.
        </div>
      </div>
    );
  }
  return (
    <div className="absolute inset-0" data-testid="space-preview">
      <Scene
        model={model}
        frame={null}
        ai={[]}
        mode="progress"
        view="3d"
        explode={0}
        layers={[]}
        settings={settings}
        selectedId={null}
        onSelect={noop}
        isolatedId={null}
        onIsolate={noop}
        terrain={false}
        labelRoom={0}
      />
    </div>
  );
}
