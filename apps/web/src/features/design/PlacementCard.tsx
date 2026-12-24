import { designExtension, inSentence } from "@pmis/shared";
import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { useToast } from "@/components/overlay";
import { Button, Card, CardBody, CardHeader } from "@/components/ui";
import { useAccess } from "@/features/auth/session";
import { usePlans, useRemovePlan, useSpaceModel, useUpdatePlan } from "@/features/space/hooks/useSpace";
import { useLabels } from "@/lib/labels";
import { columnsOf } from "@/features/space/setup/answers";
import { BUILD_LABEL, BuildFromDrawing, useBuildFromDrawing } from "./BuildFromDrawing";
import { MappingModal } from "./MappingModal";
import { PlaceOnLevelsModal } from "./PlaceOnLevelsModal";
import type { DesignFileDetail } from "./types";

/**
 * Where a drawing is placed on the levels of a tower (ADR 0039, plan slice 5), and the way to place it. Offered for a
 * DWG or DXF whose drawing is ready, in a project drawn as stacked levels, to a role that may edit locations. Placing
 * changes no design file, so it is open while the design is frozen.
 */
export function PlacementCard({ projectId, file }: { projectId: string; file: DesignFileDetail }) {
  const { can } = useAccess();
  const ext = designExtension(file.latest.fileName);
  const ready = (ext === "dxf" || ext === "dwg") && file.latest.derivation?.status === "ready";
  const allowed = ready && can("locations", "edit");
  const model = useSpaceModel(projectId);
  const stack = model.data?.space.kind === "stack";
  const plans = usePlans(projectId, allowed && stack);
  const remove = useRemovePlan(projectId);
  const update = useUpdatePlan(projectId);
  const [mapping, setMapping] = useState<string | null>(null);
  const toast = useToast();
  const L = useLabels();
  const [open, setOpen] = useState(false);
  const [building, setBuilding] = useState(false);
  const { canBuild } = useBuildFromDrawing(projectId);
  if (!allowed || !stack || !model.data || !plans.data) return null;

  const level = model.data.space.kind === "stack" ? model.data.space.level : "";
  const regionType = model.data.space.kind === "stack" ? (model.data.space.regionTypes[0] ?? "") : "";
  const mine = plans.data.placements.filter((p) => p.fileId === file.id);
  const nodes = new Map(model.data.nodes.map((n) => [n.id, n]));
  const built = columnsOf(model.data).some((c) => c.shape?.footprint);
  // Linking only files the drawing against a location; the 3D view draws placed plans, so say which links draw nothing.
  const column = model.data.space.kind === "stack" ? model.data.space.column : "";
  const unplaced = file.nodes.filter((n) => n.nodeType === column && !mine.some((p) => p.columnNodeId === n.id));
  return (
    <Card>
      <CardHeader title="Show in 3D view" />
      <CardBody className="pt-2">
        {unplaced.length > 0 && (
          <p role="status" className="mb-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
            Linked but not in the 3D view: {unplaced.map((n) => n.name).join(", ")}. A link only files the drawing there. Use one of the two ways below to see it.
          </p>
        )}
        {mine.length === 0 ? (
          <p className="text-sm text-muted">Not placed yet. A placed plan is drawn on its levels in the 3D view, lined up with the building.</p>
        ) : (
          <ul aria-label="Placements" className="space-y-2 text-sm">
            {mine.map((p) => {
              const names = p.levelNodeIds.map((id) => nodes.get(id)?.name ?? "").filter(Boolean).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
              return (
                <li key={p.id} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="font-medium">{nodes.get(p.columnNodeId)?.name}</span>
                  <span className="text-muted">{names.length > 2 ? `${names[0]} to ${names[names.length - 1]} (${names.length})` : names.join(", ")}</span>
                  <span className="rounded bg-slate-100 px-1.5 text-xs">V{p.version}</span>
                  {p.versionStatus !== "approved" && <span className="rounded bg-amber-50 px-1.5 text-xs text-amber-800">Not approved</span>}
                  {p.latestVersion > p.version && (
                    <button
                      type="button"
                      className="text-xs text-brand-600 hover:underline"
                      onClick={() =>
                        update.mutate(p.id, {
                          onSuccess: (r) => toast("ok", r.removed.length ? `Updated. ${r.removed.length} mapped outline(s) are not in the new version.` : "Updated to the newest version"),
                          onError: (e) => toast("error", e.message),
                        })
                      }
                    >
                      Update to V{p.latestVersion}
                    </button>
                  )}
                  {regionType && (
                    <button type="button" className="text-brand-600 hover:underline" onClick={() => setMapping(p.id)}>
                      Map regions
                    </button>
                  )}
                  <Link to="/projects/$projectId/space" params={{ projectId }} search={{ node: p.levelNodeIds[0], plans: true }} className="text-brand-600 hover:underline">
                    Show in 3D
                  </Link>
                  <button type="button" className="text-muted hover:text-bad hover:underline" onClick={() => remove.mutate(p.id, { onError: (e) => toast("error", e.message) })}>
                    Remove
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        <p className="mb-2 mt-4 text-sm font-medium">{mine.length ? "Place it again" : "Choose one of two ways"}</p>
        <div className="grid gap-3 sm:grid-cols-2">
          {canBuild && (
            <div className="flex flex-col items-start gap-2 rounded-lg border border-brand-200 bg-brand-50 p-3 text-sm">
              <p className="font-medium">
                Automatic <span className="ml-1 rounded bg-white px-1.5 text-xs text-brand-700">Recommended</span>
              </p>
              <p className="text-xs text-muted">For a drawing that shows every {inSentence(L(column))}. It also lines up your other drawings. No coordinates.</p>
              {built && <p className="text-xs text-amber-800">A model exists. Building again replaces its outlines and can remove plans placed by hand.</p>}
              <Button size="sm" variant="primary" className="mt-auto" onClick={() => setBuilding(true)}>
                {BUILD_LABEL}
              </Button>
            </div>
          )}
          <div className="flex flex-col items-start gap-2 rounded-lg border border-line p-3 text-sm">
            <p className="font-medium">By hand</p>
            <p className="text-xs text-muted">
              For one {inSentence(L(column))}, when the automatic way cannot line this drawing up. You match two points.
            </p>
            <Button size="sm" className="mt-auto" onClick={() => setOpen(true)}>
              {mine.length ? "Change placement" : `Place on ${inSentence(L(level, "many"))}`}
            </Button>
          </div>
        </div>
      </CardBody>
      {building && <BuildFromDrawing projectId={projectId} fileId={file.id} onClose={() => setBuilding(false)} />}
      {mapping && regionType && mine.find((p) => p.id === mapping) && <MappingModal projectId={projectId} placement={mine.find((p) => p.id === mapping)!} regionTypeLabel={L(regionType)} levelKey={level} onClose={() => setMapping(null)} />}
      {open && <PlaceOnLevelsModal projectId={projectId} fileId={file.id} versions={file.versions} latest={file.latest} model={model.data} plans={plans.data} onClose={() => setOpen(false)} />}
    </Card>
  );
}
