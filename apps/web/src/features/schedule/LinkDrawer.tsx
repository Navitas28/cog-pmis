import { useMutation, useQuery } from "@tanstack/react-query";
import { COST_CURVE_HINTS, COST_CURVE_LABELS, COST_CURVES, type CostCurve, formatChainage } from "@pmis/shared";
import { Search } from "lucide-react";
import { useMemo, useState } from "react";
import { Drawer, useToast } from "@/components/overlay";
import { Button, EmptyState, Field, Input, PageLoading, Select } from "@/components/ui";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { formatMoneyShort, formatQty } from "@/lib/format";
import { useAccess } from "@/features/auth/session";
import { inSentence, useLabels } from "@/lib/labels";
import type { ActivityLinks, ActivityRow, AllocationRow } from "@/lib/types";

/** A weight as typed: a positive number, or null while it is not one. */
const parseWeight = (text: string) => {
  const n = Number(text);
  return text.trim() !== "" && Number.isFinite(n) && n >= 0.0001 ? n : null;
};

/**
 * Picks the allocations (BOQ item at a location) an activity covers, and how its value is loaded (C6): the curve the
 * value follows over the activity's dates, and for work also linked to other activities, this link's weight.
 * Its planned value is their value, split by weight. Changes reach the plan at the next baseline freeze.
 */
export function LinkDrawer({ projectId, activity, onClose, onDone }: { projectId: string; activity: ActivityRow; onClose: () => void; onDone: () => Promise<void> }) {
  const L = useLabels();
  const seesValue = useAccess().sees("contract_money");
  const toast = useToast();
  const allocations = useQuery({ queryKey: ["allocations", projectId], queryFn: () => api.get<AllocationRow[]>(`/projects/${projectId}/allocations`) });
  const current = useQuery({ queryKey: ["activity-links", activity.id], queryFn: () => api.get<ActivityLinks>(`/projects/${projectId}/activities/${activity.id}/allocations`) });
  // Null until the user changes something; until then the saved links, weights and curve are the choice.
  const [edited, setEdited] = useState<Set<string> | null>(null);
  const saved = useMemo(() => (current.data ? new Set(current.data.allocationIds) : null), [current.data]);
  const selected = edited ?? saved;
  const [weightEdits, setWeightEdits] = useState<Record<string, string>>({});
  const savedWeights = useMemo(() => Object.fromEntries((current.data?.links ?? []).map((l) => [l.allocationId, String(l.weight)])), [current.data]);
  const weightText = (id: string) => weightEdits[id] ?? savedWeights[id] ?? "1";
  const [curveEdit, setCurveEdit] = useState<CostCurve | "" | null>(null);
  const curve = curveEdit ?? current.data?.costCurve ?? "";
  const [search, setSearch] = useState("");
  const elsewhere = current.data?.elsewhere ?? {};

  const ids = [...(selected ?? [])];
  const badWeight = ids.some((id) => elsewhere[id] && parseWeight(weightText(id)) === null);
  const changed = edited !== null || Object.keys(weightEdits).length > 0 || curveEdit !== null;

  const save = useMutation({
    mutationFn: () =>
      api.put<{ linkCount: number }>(`/projects/${projectId}/activities/${activity.id}/allocations`, {
        allocationIds: ids,
        weights: Object.fromEntries(ids.filter((id) => weightEdits[id] !== undefined).map((id) => [id, parseWeight(weightEdits[id]!) ?? 1])),
        costCurve: curve || null,
      }),
    onSuccess: async (r) => {
      toast("ok", `${activity.name}: ${r.linkCount} linked`);
      await onDone();
      onClose();
    },
    onError: (e) => toast("error", e.message),
  });

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = allocations.data ?? [];
    const match = (a: AllocationRow) => !q || [a.itemCode, a.itemName, a.locationName, a.locationCode, a.layer ?? ""].some((t) => t.toLowerCase().includes(q));
    // Linked rows first, so the current choice is always visible.
    return list.filter((a) => selected?.has(a.id) || match(a)).sort((x, y) => Number(selected?.has(y.id) ?? 0) - Number(selected?.has(x.id) ?? 0));
  }, [allocations.data, search, selected]);
  /** Share of an allocation this activity plans: its weight over all the allocation's link weights. */
  const shareOf = (id: string) => {
    const other = elsewhere[id];
    if (!other) return 1;
    const w = parseWeight(weightText(id)) ?? 0;
    return w + other.weight > 0 ? w / (w + other.weight) : 0;
  };
  const value = (allocations.data ?? []).filter((a) => selected?.has(a.id)).reduce((s, a) => s + Number(a.quantity) * Number(a.rate ?? 0) * shareOf(a.id), 0);
  const toggle = (id: string) =>
    setEdited(() => {
      const n = new Set(selected);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  return (
    <Drawer
      open
      onClose={onClose}
      title={`Link work to ${activity.name}`}
      subtitle={`${activity.code} · ${selected?.size ?? 0} selected${seesValue ? ` · ${formatMoneyShort(value)}` : ""}`}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={save.isPending} disabled={!changed || badWeight} onClick={() => save.mutate()}>
            Save links
          </Button>
        </>
      }
    >
      {allocations.isLoading || current.isLoading ? (
        <PageLoading />
      ) : (
        <div className="space-y-5">
          <Field label="Cost loading curve" hint={`${curve ? COST_CURVE_HINTS[curve] : `The curve of each ${inSentence(L("boq_item"))} category, set in the ${inSentence(L("project"))} settings; linear otherwise`}. Applies from the next ${inSentence(L("baseline"))} frozen.`}>
            <Select value={curve} onChange={(e) => setCurveEdit(e.target.value as CostCurve | "")}>
              <option value="">Follow the {inSentence(L("boq_item"))} category</option>
              {COST_CURVES.map((c) => (
                <option key={c} value={c}>
                  {COST_CURVE_LABELS[c]}
                </option>
              ))}
            </Select>
          </Field>
          {!allocations.data?.length ? (
            <EmptyState title="Nothing to link yet" body={`Assign ${L("boq_item", "many")} to ${inSentence(L("location", "many"))} first. ${L("activity", "many")} link to that work.`} />
          ) : (
            <>
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-3 size-4 text-muted" />
                <Input className="pl-9" placeholder={`Search item or ${inSentence(L("location"))}`} value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search work" />
              </div>
              <ul className="divide-y divide-line rounded-xl border border-line">
                {rows.map((a) => {
                  const on = selected?.has(a.id) ?? false;
                  const other = elsewhere[a.id];
                  const bad = on && other && parseWeight(weightText(a.id)) === null;
                  return (
                    <li key={a.id}>
                      <label className="flex cursor-pointer items-start gap-3 px-4 py-3 hover:bg-slate-50">
                        <input type="checkbox" className="mt-1 size-4 accent-brand-600" checked={on} onChange={() => toggle(a.id)} aria-label={`${a.itemCode} at ${a.locationName}`} />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium">
                            {a.itemCode} {a.itemName}
                          </span>
                          <span className="block text-[0.8125rem] text-muted">
                            {a.locationParent ? `${a.locationParent} · ${a.locationName}` : a.locationName}
                            {a.layer && ` · ${L(a.layer)}`}
                            {a.fromChainage !== null && a.toChainage !== null && Number(a.toChainage) > Number(a.fromChainage) && ` · ${formatChainage(Number(a.fromChainage))} to ${formatChainage(Number(a.toChainage))}`}
                            {other && !on && ` · on ${other.activities} other ${other.activities === 1 ? inSentence(L("activity")) : inSentence(L("activity", "many"))}`}
                          </span>
                        </span>
                        <span className="tabular whitespace-nowrap text-right text-[0.8125rem] text-muted">
                          {formatQty(a.quantity)} {a.unit}
                          {seesValue && (
                            <>
                              <br />
                              {formatMoneyShort(Number(a.quantity) * Number(a.rate ?? 0))}
                            </>
                          )}
                        </span>
                      </label>
                      {on && other && (
                        <div className="-mt-1 space-y-2 px-4 pb-3 pl-11 text-[0.8125rem] text-muted">
                          <p>
                            Also on {other.activities} other {other.activities === 1 ? inSentence(L("activity")) : inSentence(L("activity", "many"))} (weight {formatQty(String(other.weight))}). Weights split its value.
                          </p>
                          <div className="flex items-center gap-2">
                            Weight here
                            <Input
                              aria-label={`Weight of ${a.itemCode} at ${a.locationName}`}
                              type="number"
                              inputMode="decimal"
                              min={0}
                              step="any"
                              value={weightText(a.id)}
                              onChange={(e) => setWeightEdits((w) => ({ ...w, [a.id]: e.target.value }))}
                              className="h-8 w-20 text-right tabular"
                            />
                            <span className={cn("ml-1", bad ? "text-bad" : "font-medium text-ink")}>{bad ? "Enter a weight of at least 0.0001" : `${Math.round(shareOf(a.id) * 100)}% planned here`}</span>
                          </div>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </div>
      )}
    </Drawer>
  );
}
