import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { formatChainage, getPack, parseChainage, typedNumber } from "@pmis/shared";
import { Trash2 } from "lucide-react";
import { type FormEvent, useMemo, useState } from "react";
import { ConfirmButton, Drawer, useToast } from "@/components/overlay";
import {
  Button,
  Field,
  Input,
  ProgressBar,
  Segmented,
  Select,
  TreeSelect,
} from "@/components/ui";
import { useAccess } from "@/features/auth/session";
import { CommentsPanel } from "@/features/collaboration/CommentsPanel";
import { ExportButton } from "@/features/exports/ExportButton";
import { api } from "@/lib/api";
import { formatQty } from "@/lib/format";
import { inSentence, useLabels } from "@/lib/labels";
import type { AllocationRow, BoqRow, LocationRow, Project } from "@/lib/types";

/**
 * Assign a leaf BOQ item's quantity to locations (domain model 10.4). Assigning needs create on the BOQ and removing
 * needs delete, as the API checks; a role with neither sees the assignments read-only.
 */
export function AllocationDrawer({
  project,
  item,
  onClose,
  onChanged,
}: {
  project: Project;
  item: BoqRow;
  onClose: () => void;
  onChanged: () => Promise<void>;
}) {
  const L = useLabels();
  const qc = useQueryClient();
  const toast = useToast();
  const { can } = useAccess();
  const [canAssign, canRemove] = [can("boq", "create"), can("boq", "delete")];
  const pack = getPack(project.vertical);
  const isRoad = pack.layers.length > 0;
  const allocs = useQuery({
    queryKey: ["allocations", project.id, item.id],
    queryFn: () =>
      api.get<AllocationRow[]>(
        `/projects/${project.id}/allocations?boqItemId=${item.id}`,
      ),
  });
  const locations = useQuery({
    queryKey: ["locations", project.id],
    queryFn: () => api.get<LocationRow[]>(`/projects/${project.id}/locations`),
  });
  const [mode, setMode] = useState<"spread" | "single">("spread");
  const [tab, setTab] = useState<"assign" | "comments">("assign");

  const qty = Number(item.quantity ?? 0);
  const allocated = (allocs.data ?? []).reduce(
    (a, r) => a + Number(r.quantity),
    0,
  );
  const remaining = Math.max(0, qty - allocated);
  // The layer the item's name names as a word ("Wet mix macadam (WMM)"), if any.
  const words = new Set(item.name.toLowerCase().split(/[^a-z0-9]+/));
  const guessLayer =
    pack.layers.find(
      (l) =>
        words.has(l.key) ||
        L(l.key)
          .toLowerCase()
          .split(/\s+/)
          .every((w) => words.has(w)),
    )?.key ?? "";

  const refresh = async () => {
    await qc.invalidateQueries({
      queryKey: ["allocations", project.id, item.id],
    });
    await qc.invalidateQueries({ queryKey: ["locations", project.id] });
    await onChanged();
  };
  const remove = useMutation({
    mutationFn: (id: string) =>
      api.del(`/projects/${project.id}/allocations/${id}`),
    onSuccess: refresh,
    onError: (e) => toast("error", e.message),
  });

  return (
    <Drawer
      open
      onClose={onClose}
      title={`${item.code} ${item.name}`}
      subtitle={
        tab === "assign"
          ? canAssign
            ? `Assign the quantity to ${inSentence(L("location", "many"))}`
            : "Where the quantity is assigned"
          : L("boq_item")
      }
    >
      <Segmented
        className="mb-6"
        value={tab}
        onChange={setTab}
        options={[
          { value: "assign", label: L("location", "many") },
          { value: "comments", label: L("comment", "many") },
        ]}
      />
      {tab === "comments" ? (
        <CommentsPanel
          projectId={project.id}
          entityType="boq_item"
          entityId={item.id}
        />
      ) : (
        <div className="space-y-7">
          <div className="rounded-xl bg-tile-lavender px-5 py-4">
            <div className="mb-2 flex justify-between text-sm">
              <span className="text-muted">Assigned</span>
              <span className="tabular font-medium">
                {formatQty(allocated)} of {formatQty(qty)} {item.unit}
              </span>
            </div>
            <ProgressBar value={qty > 0 ? (allocated / qty) * 100 : 0} />
            <p className="mt-2 text-[0.8125rem] text-muted">
              {remaining > 1e-6
                ? `${formatQty(remaining)} ${item.unit ?? ""} still to assign`
                : "Fully assigned"}
            </p>
          </div>

          {canAssign && remaining > 1e-6 && locations.data && (
            <div>
              <Segmented
                value={mode}
                onChange={setMode}
                options={[
                  { value: "spread", label: "Spread over many" },
                  {
                    value: "single",
                    label: `One ${inSentence(L("location"))}`,
                  },
                ]}
              />
              <div className="mt-4">
                {mode === "spread" ? (
                  <SpreadForm
                    project={project}
                    locations={locations.data}
                    remaining={remaining}
                    unit={item.unit}
                    itemId={item.id}
                    defaultLayer={guessLayer}
                    onDone={refresh}
                  />
                ) : (
                  <SingleForm
                    project={project}
                    locations={locations.data}
                    remaining={remaining}
                    itemId={item.id}
                    defaultLayer={guessLayer}
                    onDone={refresh}
                  />
                )}
              </div>
            </div>
          )}

          <div>
            <div className="mb-3 flex items-center justify-between gap-3">
              <p className="text-[0.9375rem] font-semibold">
                Current assignments
              </p>
              {!!allocs.data?.length && (
                <ExportButton
                  entity="allocation"
                  path={`/projects/${project.id}/allocations/export`}
                  filters={{ boqItemId: item.id }}
                  size="sm"
                />
              )}
            </div>
            {allocs.data && allocs.data.length === 0 && (
              <p className="text-sm text-muted">Nothing assigned yet.</p>
            )}
            {!!allocs.data?.length && (
              <div className="divide-y divide-line rounded-xl border border-line">
                {allocs.data?.map((a) => (
                  <div
                    key={a.id}
                    className="flex items-center gap-3 px-4 py-3 text-sm"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium">{a.locationParent ? `${a.locationParent} · ${a.locationName}` : a.locationName}</p>
                      <p className="truncate text-[0.8125rem] text-muted">
                        {a.locationCode}
                        {isRoad &&
                          a.fromChainage !== null &&
                          ` · ${formatChainage(Number(a.fromChainage))} to ${formatChainage(Number(a.toChainage))}`}
                        {a.layer && ` · ${L(a.layer)}`}
                      </p>
                    </div>
                    <div className="text-right">
                      <p className="tabular font-medium">
                        {formatQty(a.quantity)} {a.unit}
                      </p>
                      <p className="tabular text-[0.8125rem] text-muted">
                        {Number(a.quantity) > 0
                          ? `${((Number(a.doneQuantity) / Number(a.quantity)) * 100).toFixed(0)}% done`
                          : ""}
                      </p>
                    </div>
                    {canRemove && (
                      <ConfirmButton
                        confirmLabel="Yes, remove it"
                        warning="The assignment is removed. This cannot be undone."
                        onConfirm={() => remove.mutate(a.id)}
                        trigger={(ask) => (
                          <button
                            className="rounded-lg p-1.5 text-slate-500 hover:bg-red-50 hover:text-bad disabled:opacity-30"
                            title={
                              Number(a.doneQuantity) > 0
                                ? `${L("progress")} reported, cannot remove`
                                : "Remove"
                            }
                            disabled={
                              Number(a.doneQuantity) > 0 || remove.isPending
                            }
                            onClick={ask}
                            aria-label="Remove assignment"
                          >
                            <Trash2 className="size-4" />
                          </button>
                        )}
                      />
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </Drawer>
  );
}

function SpreadForm({
  project,
  locations,
  remaining,
  unit,
  itemId,
  defaultLayer,
  onDone,
}: {
  project: Project;
  locations: LocationRow[];
  remaining: number;
  unit: string | null;
  itemId: string;
  defaultLayer: string;
  onDone: () => Promise<void>;
}) {
  const L = useLabels();
  const toast = useToast();
  const pack = getPack(project.vertical);
  const parents = locations.filter(
    (l) =>
      (pack.nodeTypes.find((t) => t.key === l.nodeType)?.children.length ?? 0) >
      0,
  );
  const [parentId, setParentId] = useState(parents[0]?.id ?? "");
  const parent = locations.find((l) => l.id === parentId);
  const descendantTypes = useMemo(() => {
    if (!parent) return [];
    const ids = new Set([parent.id]);
    const types = new Set<string>();
    for (const l of locations) {
      if (l.parentId && ids.has(l.parentId)) {
        ids.add(l.id);
        types.add(l.nodeType);
      }
    }
    return getPack(project.vertical)
      .nodeTypes.map((t) => t.key)
      .filter((k) => types.has(k));
  }, [parent, locations, project.vertical]);
  const [nodeType, setNodeType] = useState("");
  const effectiveType = descendantTypes.includes(nodeType)
    ? nodeType
    : (descendantTypes[descendantTypes.length - 1] ?? "");
  const [layer, setLayer] = useState(defaultLayer);
  const run = useMutation({
    mutationFn: () =>
      api.post<{ created: number }>(
        `/projects/${project.id}/allocations/distribute`,
        {
          boqItemId: itemId,
          parentNodeId: parentId,
          nodeType: effectiveType,
          layer: layer || undefined,
        },
      ),
    onSuccess: async (r) => {
      toast(
        "ok",
        `Spread over ${r.created} ${inSentence(L(effectiveType, r.created === 1 ? "one" : "many"))}`,
      );
      await onDone();
    },
    onError: (e) => toast("error", e.message),
  });
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        run.mutate();
      }}
    >
      <Field label="Under">
        <TreeSelect
          value={parentId}
          onChange={setParentId}
          options={parents.map((p) => ({
            value: p.id,
            label: p.name,
            depth: p.depth,
          }))}
        />
      </Field>
      <Field
        label="Spread over every"
        hint={
          pack.layers.length
            ? `Split by ${inSentence(L("chainage"))} length`
            : "Split equally"
        }
      >
        <Select
          value={effectiveType}
          onChange={(e) => setNodeType(e.target.value)}
          disabled={!descendantTypes.length}
        >
          {descendantTypes.length === 0 && (
            <option>No {inSentence(L("location", "many"))} inside</option>
          )}
          {descendantTypes.map((t) => (
            <option key={t} value={t}>
              {L(t)}
            </option>
          ))}
        </Select>
      </Field>
      {pack.layers.length > 0 && (
        <Field label={L("layer")}>
          <Select value={layer} onChange={(e) => setLayer(e.target.value)}>
            <option value="">None</option>
            {pack.layers.map((l) => (
              <option key={l.key} value={l.key}>
                {L(l.key)}
              </option>
            ))}
          </Select>
        </Field>
      )}
      <Button
        type="submit"
        variant="primary"
        loading={run.isPending}
        disabled={!effectiveType}
      >
        Spread {formatQty(remaining)} {unit ?? ""}
      </Button>
    </form>
  );
}

function SingleForm({
  project,
  locations,
  remaining,
  itemId,
  defaultLayer,
  onDone,
}: {
  project: Project;
  locations: LocationRow[];
  remaining: number;
  itemId: string;
  defaultLayer: string;
  onDone: () => Promise<void>;
}) {
  const L = useLabels();
  const toast = useToast();
  const pack = getPack(project.vertical);
  const [nodeId, setNodeId] = useState(locations[0]?.id ?? "");
  const node = locations.find((l) => l.id === nodeId);
  const [quantity, setQuantity] = useState(
    String(Math.round(remaining * 1000) / 1000),
  );
  const [layer, setLayer] = useState(defaultLayer);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const run = useMutation({
    mutationFn: () => {
      const body: Record<string, unknown> = {
        boqItemId: itemId,
        locationNodeId: nodeId,
        quantity: typedNumber(quantity),
        layer: layer || undefined,
      };
      if (from || to) {
        body.fromChainage = parseChainage(from);
        body.toChainage = parseChainage(to);
      }
      return api.post(`/projects/${project.id}/allocations`, body);
    },
    onSuccess: async () => {
      toast("ok", "Assigned");
      await onDone();
    },
    onError: (e) => toast("error", e.message),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    run.mutate();
  };
  return (
    <form className="space-y-4" onSubmit={submit}>
      <Field label={L("location")}>
        <TreeSelect
          value={nodeId}
          onChange={setNodeId}
          options={locations.map((p) => ({
            value: p.id,
            label: p.name,
            depth: p.depth,
          }))}
        />
      </Field>
      <Field label="Quantity" hint={`Up to ${formatQty(remaining)}`}>
        <Input
          inputMode="decimal"
          value={quantity}
          onChange={(e) => setQuantity(e.target.value)}
        />
      </Field>
      {pack.layers.length > 0 && (
        <>
          <Field label={L("layer")}>
            <Select value={layer} onChange={(e) => setLayer(e.target.value)}>
              <option value="">None</option>
              {pack.layers.map((l) => (
                <option key={l.key} value={l.key}>
                  {L(l.key)}
                </option>
              ))}
            </Select>
          </Field>
          {node?.fromChainage !== null &&
            node?.fromChainage !== node?.toChainage && (
              <div className="grid grid-cols-2 gap-4">
                <Field
                  label={`From ${inSentence(L("chainage"))}`}
                  hint={`Default ${formatChainage(Number(node?.fromChainage))}`}
                >
                  <Input
                    value={from}
                    onChange={(e) => setFrom(e.target.value)}
                    placeholder={formatChainage(Number(node?.fromChainage))}
                  />
                </Field>
                <Field
                  label={`To ${inSentence(L("chainage"))}`}
                  hint={`Default ${formatChainage(Number(node?.toChainage))}`}
                >
                  <Input
                    value={to}
                    onChange={(e) => setTo(e.target.value)}
                    placeholder={formatChainage(Number(node?.toChainage))}
                  />
                </Field>
              </div>
            )}
        </>
      )}
      <Button
        type="submit"
        variant="primary"
        loading={run.isPending}
        disabled={!(typedNumber(quantity) > 0)}
      >
        Assign
      </Button>
    </form>
  );
}
