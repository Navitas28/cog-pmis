import type { MappingView, PlacementView, SpaceModel } from "@pmis/shared";
import { useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { useToast } from "@/components/overlay";
import { Button } from "@/components/ui";
import { useCadDrawing } from "@/features/cad";
import { proposeRooms, type ProposedRoom } from "@/features/cad";
import { spaceKeys } from "@/features/space/hooks/useSpace";
import { api, ApiError } from "@/lib/api";
import { designDerivedUrl } from "./design-ui";

export interface CreatedRoom {
  levelNodeId: string;
  regionKey: string;
  nodeId: string;
}

/**
 * Rooms found from the names written on the plan (docs/plans/drawing-driven-3d.md, phase 4). The person unticks the wrong
 * ones, then each becomes a location under the chosen level with the outline found for it. Nothing is created before that.
 */
export function FindRoomsPanel({
  projectId,
  placement,
  model,
  level,
  onCreated,
}: {
  projectId: string;
  placement: PlacementView;
  model: SpaceModel;
  level: { id: string; name: string };
  onCreated: (rooms: CreatedRoom[]) => void;
}) {
  const toast = useToast();
  const qc = useQueryClient();
  const state = useCadDrawing(designDerivedUrl(projectId, placement.fileId, placement.versionId, "drawing"));
  const [out, setOut] = useState<ReadonlySet<number>>(new Set());
  const [busy, setBusy] = useState(false);

  const rooms = useMemo<ProposedRoom[]>(() => {
    if (state.status !== "ready") return [];
    const words = model.space.kind === "stack" ? model.space.roomLayers : [];
    const holdsRooms = new RegExp(words.join("|") || "(?!)", "i");
    const layers = new Set(state.meta.layers.flatMap((l, i) => (holdsRooms.test(l.name) ? [i] : [])));
    const everywhere: [number, number, number, number] = [-Infinity, -Infinity, Infinity, Infinity];
    return proposeRooms(state.batches, layers, state.meta.texts, placement.clip ?? everywhere, placement.transform.metresPerUnit, model.space.kind === "stack" ? model.space.roomNames : []);
  }, [state, placement, model]);
  const chosen = rooms.filter((_, i) => !out.has(i));

  const create = async () => {
    setBusy(true);
    const made: CreatedRoom[] = [];
    try {
      const space = model.space.kind === "stack" ? model.space : null;
      // The pack says which region type is a room.
      const nodeType = space?.roomType;
      const parent = model.nodes.find((n) => n.id === level.id);
      if (!nodeType || !parent) return;
      const codes = new Set(model.nodes.map((n) => n.code));
      const base = `/projects/${projectId}/space/plans/${placement.id}`;
      const view = await api.get<MappingView>(`${base}/mapping`);
      const seen = new Set(view.regions.filter((r) => r.manual).map((r) => r.key));
      let n = 0;
      for (const room of chosen) {
        const after = await api.post<MappingView>(`${base}/regions`, { ring: room.ring, label: room.name.slice(0, 80) });
        const added = after.regions.find((r) => r.manual && !seen.has(r.key));
        // The same outline was picked before: it already has its place in the list.
        if (!added) continue;
        seen.add(added.key);
        do n++;
        while (codes.has(`${parent.code}-R${n}`));
        const node = await api.post<{ id: string }>(`/projects/${projectId}/locations`, { parentId: level.id, nodeType, name: `${room.name} ${n}`, code: `${parent.code}-R${n}` });
        made.push({ levelNodeId: level.id, regionKey: added.key, nodeId: node.id });
      }
      if (!made.length) toast("ok", "These rooms are already in the list below");
    } catch (e) {
      toast("error", e instanceof ApiError || e instanceof Error ? e.message : "The rooms could not be created");
    } finally {
      setBusy(false);
      await qc.invalidateQueries({ queryKey: spaceKeys.model(projectId) });
      if (made.length) onCreated(made);
    }
  };

  if (state.status === "loading") return <p className="py-3 text-sm text-muted">{state.progress}</p>;
  if (state.status === "failed") return <p className="py-3 text-sm text-bad">{state.message}</p>;
  if (!rooms.length) return <p className="py-3 text-sm text-muted">No closed rooms were found from the names on this plan. Pick them by clicking inside them.</p>;
  return (
    <div className="space-y-2">
      <ul aria-label="Rooms found" className="grid max-h-48 gap-x-4 gap-y-1 overflow-auto rounded-lg border border-line p-2 text-sm sm:grid-cols-2 lg:grid-cols-3">
        {rooms.map((r, i) => (
          <li key={i}>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                className="size-4 accent-brand-600"
                checked={!out.has(i)}
                onChange={() => setOut((s) => { const next = new Set(s); if (!next.delete(i)) next.add(i); return next; })}
              />
              <span className="min-w-0 flex-1 truncate">{r.name}</span>
              <span className="text-xs text-muted">{r.areaM2} m²</span>
            </label>
          </li>
        ))}
      </ul>
      <Button size="sm" variant="primary" loading={busy} disabled={!chosen.length} onClick={() => void create()}>
        Create {chosen.length} {chosen.length === 1 ? "room" : "rooms"} on {level.name}
      </Button>
    </div>
  );
}
