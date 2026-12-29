import { type LayerRole, LAYER_ROLES, type MappingInput, type MappingResult, type PlacementView, suggestMapping } from "@pmis/shared";
import { useMemo, useState } from "react";
import { Modal, useToast } from "@/components/overlay";
import { Button, ErrorNote, Field, Input, Select } from "@/components/ui";
import { useMapping, useRemoveRegion, useSaveMapping, useSpaceModel } from "@/features/space/hooks/useSpace";
import { type CreatedRoom, FindRoomsPanel } from "./FindRoomsPanel";
import { PickInsidePanel } from "./PickInsidePanel";
import { inSentence, useLabels } from "@/lib/labels";

const ROLE_NAME: Record<LayerRole, string> = { regions: "Rooms", reference: "Backdrop only", hidden: "Hidden" };

/**
 * Maps a placed plan's regions to location nodes (plan slice 6, ADR 0039): which layers hold the rooms, a name pattern,
 * and for each placed level which node each region becomes. Names are matched for the person to confirm; saving writes
 * the shapes the 3D view draws under the level. A region left blank stays a backdrop.
 */
export function MappingModal({ projectId, placement, regionTypeLabel, levelKey, onClose }: { projectId: string; placement: PlacementView; regionTypeLabel: string; levelKey: string; onClose: () => void }) {
  const L = useLabels();
  const toast = useToast();
  const [roles, setRoles] = useState<Record<string, LayerRole>>({});
  const view = useMapping(projectId, placement.id, roles);
  const save = useSaveMapping(projectId, placement.id);
  const removeRegion = useRemoveRegion(projectId, placement.id);
  const [pickOpen, setPickOpen] = useState(false);
  const [findOpen, setFindOpen] = useState(false);
  const model = useSpaceModel(projectId);
  const [pattern, setPattern] = useState<string | null>(null);
  const [levelId, setLevelId] = useState<string | null>(null);
  // What the person chose, by level and region key; a blank "" leaves a region out, a missing key takes the match.
  const [choice, setChoice] = useState<Record<string, Record<string, string>>>({});
  const [result, setResult] = useState<MappingResult | null>(null);
  // Levels picked from the list; the first one is on screen from the start.
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  const data = view.data;

  const currentPattern = pattern ?? data?.pattern ?? "{label}";
  const level = data?.levels.find((l) => l.id === (levelId ?? data.levels[0]?.id));
  // The matches of every level by the pattern as typed now: nodes and regions already saved are left alone.
  const matchesOf = useMemo(() => {
    const out = new Map<string, Map<string, string>>();
    for (const l of data?.levels ?? []) {
      const taken = new Set(Object.values(l.mapped).filter(Boolean) as string[]);
      const open = (data?.regions ?? []).filter((r) => !(r.key in l.mapped));
      out.set(l.id, suggestMapping(open, l.candidates.filter((c) => !taken.has(c.id)), currentPattern, { name: l.name, code: l.code }));
    }
    return out;
  }, [data, currentPattern]);
  const matches = (level && matchesOf.get(level.id)) || new Map<string, string>();

  if (view.error) return <Modal open onClose={onClose} title="Map regions"><ErrorNote error={view.error} /></Modal>;
  const valueOf = (regionKey: string): string => {
    if (!level) return "";
    const picked = choice[level.id]?.[regionKey];
    if (picked !== undefined) return picked;
    const saved = level.mapped[regionKey];
    if (saved !== undefined) return saved ?? "";
    return matches.get(regionKey) ?? "";
  };
  const set = (regionKey: string, nodeId: string) => level && setChoice((c) => ({ ...c, [level.id]: { ...c[level.id], [regionKey]: nodeId } }));

  const body = (): MappingInput | null => {
    if (!data) return null;
    const regions: MappingInput["regions"] = [];
    for (const l of data.levels) {
      const taken = new Set<string>();
      for (const r of data.regions) {
        const picked = choice[l.id]?.[r.key];
        const saved = l.mapped[r.key];
        // The person confirms every match (ADR 0039): a level never on screen gets no suggestion saved.
        const suggestion = l.id === data.levels[0]?.id || opened.has(l.id) ? matchesOf.get(l.id)?.get(r.key) : undefined;
        const node = picked !== undefined ? picked || null : saved !== undefined ? saved : (suggestion ?? null);
        if (node && taken.has(node)) continue;
        if (node) taken.add(node);
        if (node || picked !== undefined || saved !== undefined) regions.push({ levelNodeId: l.id, regionKey: r.key, nodeId: node });
      }
    }
    return { pattern: currentPattern, layerRoles: Object.fromEntries(data.layers.map((l) => [l.name, roles[l.name] ?? l.role])), regions };
  };
  const apply = () => {
    const input = body();
    if (!input) return;
    save.mutate(input, { onSuccess: (r) => { setResult(r); toast("ok", `${r.written} ${inSentence(regionTypeLabel)} shaped`); }, onError: (e) => toast("error", e.message) });
  };
  // The rooms just made are saved with everything already chosen, so they are drawn at once.
  const saveCreated = (rooms: CreatedRoom[]) => {
    const input = body();
    if (!input) return;
    const fresh = new Set(rooms.map((r) => `${r.levelNodeId}:${r.regionKey}`));
    const regions = [...input.regions.filter((r) => !fresh.has(`${r.levelNodeId}:${r.regionKey}`)), ...rooms];
    save.mutate({ ...input, regions }, { onSuccess: (r) => { setResult(r); setFindOpen(false); toast("ok", `${r.written} ${inSentence(regionTypeLabel)} shaped`); }, onError: (e) => toast("error", e.message) });
  };
  const mappedHere = data && level ? data.regions.filter((r) => valueOf(r.key)).length : 0;

  return (
    <Modal
      open
      onClose={onClose}
      size="xl"
      title="Map the regions of this plan"
      subtitle={`Each room outline can become the shape of a ${inSentence(regionTypeLabel)} on the level, so it shows in the 3D view and takes that ${inSentence(regionTypeLabel)}'s progress.`}
      footer={
        <>
          <Button onClick={onClose}>Close</Button>
          <Button variant="primary" loading={save.isPending} disabled={!data} onClick={apply}>
            Save and draw the shapes
          </Button>
        </>
      }
    >
      {data && level && model.data && (
        <details className="mb-2 rounded-lg border border-line px-3 py-2" open={findOpen} onToggle={(e) => setFindOpen((e.target as HTMLDetailsElement).open)}>
          <summary className="cursor-pointer text-sm font-medium">Find rooms from their names on the plan</summary>
          <p className="my-2 text-xs text-muted">Each room found becomes a location on {level.name} and takes its own progress. Check the list first.</p>
          {findOpen && <FindRoomsPanel projectId={projectId} placement={placement} model={model.data} level={level} onCreated={saveCreated} />}
        </details>
      )}
      {data && (
        <details className="mb-4 rounded-lg border border-line px-3 py-2" open={pickOpen} onToggle={(e) => setPickOpen((e.target as HTMLDetailsElement).open)}>
          <summary className="cursor-pointer text-sm font-medium">Pick rooms by clicking inside them{data.regions.some((r) => r.manual) ? ` (${data.regions.filter((r) => r.manual).length} picked)` : ""}</summary>
          <p className="my-2 text-xs text-muted">For plans where the rooms are drawn as loose wall lines and not as closed outlines. A picked room is listed below like any other.</p>
          {pickOpen && <PickInsidePanel projectId={projectId} placement={placement} picked={data.regions.filter((r) => r.manual)} />}
        </details>
      )}
      {!data ? (
        <p className="py-8 text-center text-sm text-muted">Reading the drawing</p>
      ) : (
        <div className="grid gap-5 lg:grid-cols-[18rem_1fr]">
          <div className="min-w-0 space-y-4 text-sm">
            <Field label="Name pattern" hint="{label} is the text in the room, {level} the number in the level's name. For example {level}{label} turns 01 on Floor 3 into 301.">
              <Input aria-label="Name pattern" value={currentPattern} onChange={(e) => setPattern(e.target.value)} />
            </Field>
            {/* A fieldset is as wide as its longest line unless told otherwise, and would cover the table. */}
            <fieldset className="min-w-0 space-y-1.5">
              <legend className="mb-1 text-xs font-semibold">Layers with outlines</legend>
              {data.layers.map((l) => (
                <label key={l.name} className="flex items-center gap-2">
                  <span className="size-3 shrink-0 rounded-sm border border-line" style={{ background: l.color === "#ffffff" ? "#222" : l.color }} />
                  <span className="min-w-0 flex-1" title={l.name}>
                    <span className="block truncate">{l.name}</span>
                    <span className="block truncate text-xs text-muted">{l.regions} outlines, {l.labelled} named</span>
                  </span>
                  <select aria-label={`Role of ${l.name}`} className="h-7 shrink-0 rounded border border-line bg-white px-1 text-xs" value={roles[l.name] ?? l.role} onChange={(e) => setRoles((r) => ({ ...r, [l.name]: e.target.value as LayerRole }))}>
                    {LAYER_ROLES.map((r) => (
                      <option key={r} value={r}>
                        {ROLE_NAME[r]}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </fieldset>
            {data.regionTotal > data.regionLimit && <p className="text-xs text-muted">The {data.regionLimit} biggest of {data.regionTotal} outlines are listed.</p>}
          </div>
          <div className="min-w-0 space-y-3">
            <Field label={L(levelKey)}>
              <Select aria-label="Level" value={level?.id ?? ""} onChange={(e) => { setLevelId(e.target.value); setOpened((s) => new Set(s).add(e.target.value)); }}>
                {data.levels.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </Select>
            </Field>
            <p className="text-xs text-muted">{mappedHere} of {data.regions.length} outlines matched on this level.{data.levels.length > 1 && " New matches are saved only for levels you have opened."}</p>
            <div className="max-h-[44vh] overflow-auto rounded-lg border border-line">
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-slate-50 text-left text-xs text-muted">
                  <tr>
                    <th className="px-3 py-1.5">Outline</th>
                    <th className="px-3 py-1.5">Area</th>
                    <th className="px-3 py-1.5">Becomes</th>
                  </tr>
                </thead>
                <tbody>
                  {data.regions.map((r) => (
                    <tr key={r.key} className="border-t border-line">
                      <td className="px-3 py-1.5">
                        {r.label ?? <span className="text-muted">(no name)</span>}
                        {r.manual && (
                          <button type="button" aria-label={`Remove picked room ${r.label ?? r.key}`} className="ml-2 text-xs text-muted hover:text-bad hover:underline" onClick={() => removeRegion.mutate(r.key)}>
                            Remove
                          </button>
                        )}
                      </td>
                      <td className="px-3 py-1.5 tabular text-muted">{r.areaM2} m²</td>
                      <td className="px-3 py-1.5">
                        <select aria-label={`Node for ${r.label ?? r.key}`} className="h-7 w-full rounded border border-line bg-white px-1 text-xs" value={valueOf(r.key)} onChange={(e) => set(r.key, e.target.value)}>
                          <option value="">Backdrop only</option>
                          {level?.candidates.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name}
                            </option>
                          ))}
                        </select>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {data.removed.length > 0 && (
              <div role="status" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                Not in this version of the drawing any more: {data.removed.map((r) => `${r.nodeName ?? r.regionKey} (${r.levelName})`).join(", ")}.
              </div>
            )}
            {result && result.skipped.length > 0 && (
              <div role="status" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                Not drawn: {result.skipped.map((s) => `${s.nodeName} (${s.reason})`).join("; ")}.
              </div>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
}
