import { useMutation, useQuery } from "@tanstack/react-query";
import { formatChainage } from "@pmis/shared";
import { Search } from "lucide-react";
import { useMemo, useState } from "react";
import { Drawer, useToast } from "@/components/overlay";
import { Button, EmptyState, Input, PageLoading } from "@/components/ui";
import { api } from "@/lib/api";
import { formatMoneyShort, formatQty } from "@/lib/format";
import { inSentence, useLabels } from "@/lib/labels";
import type { ActivityRow, AllocationRow } from "@/lib/types";

/** Picks the allocations (BOQ item at a location) an activity covers. Its planned value is their value. */
export function LinkDrawer({ projectId, activity, onClose, onDone }: { projectId: string; activity: ActivityRow; onClose: () => void; onDone: () => Promise<void> }) {
  const L = useLabels();
  const toast = useToast();
  const allocations = useQuery({ queryKey: ["allocations", projectId], queryFn: () => api.get<AllocationRow[]>(`/projects/${projectId}/allocations`) });
  const current = useQuery({ queryKey: ["activity-links", activity.id], queryFn: () => api.get<{ allocationIds: string[] }>(`/projects/${projectId}/activities/${activity.id}/allocations`) });
  // Null until the user changes something; until then the saved links are the selection.
  const [edited, setEdited] = useState<Set<string> | null>(null);
  const saved = useMemo(() => (current.data ? new Set(current.data.allocationIds) : null), [current.data]);
  const selected = edited ?? saved;
  const [search, setSearch] = useState("");

  const save = useMutation({
    mutationFn: () => api.put<{ linkCount: number }>(`/projects/${projectId}/activities/${activity.id}/allocations`, { allocationIds: [...(selected ?? [])] }),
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
  const value = (allocations.data ?? []).filter((a) => selected?.has(a.id)).reduce((s, a) => s + Number(a.quantity) * Number(a.rate ?? 0), 0);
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
      subtitle={`${activity.wbs} · ${selected?.size ?? 0} selected · ${formatMoneyShort(value)}`}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={save.isPending} disabled={selected === null} onClick={() => save.mutate()}>
            Save links
          </Button>
        </>
      }
    >
      {allocations.isLoading || current.isLoading ? (
        <PageLoading />
      ) : !allocations.data?.length ? (
        <EmptyState title="Nothing to link yet" body={`Assign ${L("boq_item", "many")} to ${inSentence(L("location", "many"))} first. ${L("activity", "many")} link to that work.`} />
      ) : (
        <div className="space-y-4">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-3 size-4 text-muted" />
            <Input className="pl-9" placeholder={`Search item or ${inSentence(L("location"))}`} value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search work" />
          </div>
          <ul className="divide-y divide-line rounded-xl border border-line">
            {rows.map((a) => (
              <li key={a.id}>
                <label className="flex cursor-pointer items-start gap-3 px-4 py-3 hover:bg-slate-50">
                  <input type="checkbox" className="mt-1 size-4 accent-brand-600" checked={selected?.has(a.id) ?? false} onChange={() => toggle(a.id)} aria-label={`${a.itemCode} at ${a.locationName}`} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">
                      {a.itemCode} {a.itemName}
                    </span>
                    <span className="block text-[0.8125rem] text-muted">
                      {a.locationName}
                      {a.layer && ` · ${L(a.layer)}`}
                      {a.fromChainage !== null && a.toChainage !== null && Number(a.toChainage) > Number(a.fromChainage) && ` · ${formatChainage(Number(a.fromChainage))} to ${formatChainage(Number(a.toChainage))}`}
                    </span>
                  </span>
                  <span className="tabular whitespace-nowrap text-right text-[0.8125rem] text-muted">
                    {formatQty(a.quantity)} {a.unit}
                    <br />
                    {formatMoneyShort(Number(a.quantity) * Number(a.rate ?? 0))}
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Drawer>
  );
}
