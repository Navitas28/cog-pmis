import type { BoqPairingView, ImportBatchView } from "@pmis/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronUp, Link2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useToast } from "@/components/overlay";
import { Badge, Button, Segmented, Select } from "@/components/ui";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { formatQty, formatRate } from "@/lib/format";
import { inSentence, useLabels } from "@/lib/labels";
import { candidateRows, initialChoices, type PairChoices, pairsToSave, undecidedPairs } from "./boq-pairing";

type Filter = "all" | "check" | "none";

/**
 * The pairing step of a BOQ import (plan C7, shortcut 91), shown under the checked rows: draft BOQ items whose codes
 * came from a schedule (a project import) are paired with rows of the file, proposed by name and confirmed here.
 * Confirming saves the pairs on the batch and checks the file again, so the rows above show the paired rows as
 * updates of their drafts. Shows nothing when there is nothing to pair.
 * While pairs wait for a decision the import waits too: `onBlockChange` gets the reason (null once decided), and
 * "Import without pairing" (`onImportWithoutPairing`) imports as confirmed so far, after saying what that does.
 */
export function BoqPairingPanel({
  batchId,
  onBlockChange,
  onImportWithoutPairing,
  importing,
}: {
  batchId: string;
  onBlockChange?: (reason: string | null) => void;
  onImportWithoutPairing?: () => void;
  importing?: boolean;
}) {
  const L = useLabels();
  const toast = useToast();
  const qc = useQueryClient();
  const items = inSentence(L("boq_item", "many"));
  const view = useQuery({ queryKey: ["boq-pairs", batchId], queryFn: () => api.get<BoqPairingView>(`/imports/batches/${batchId}/boq-pairs`) });
  const v = view.data;
  const [choices, setChoices] = useState<PairChoices>({});
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState<Filter>("all");
  // Fresh pairs from the server start the choices again (React's "adjust state when a prop changes").
  const [from, setFrom] = useState<BoqPairingView | undefined>(undefined);
  if (v && v !== from) {
    setFrom(v);
    setChoices(initialChoices(v));
  }

  const save = useMutation({
    mutationFn: (pairs: { key: string; recordId: string }[]) => api.put<{ batch: ImportBatchView; pairing: BoqPairingView }>(`/imports/batches/${batchId}/boq-pairs`, { pairs }),
    onSuccess: async (res) => {
      qc.setQueryData(["boq-pairs", batchId], res.pairing);
      qc.setQueryData(["import-batch", batchId], res.batch);
      await qc.invalidateQueries({ queryKey: ["import-rows", batchId] });
      const n = res.pairing.counts.confirmed;
      toast("ok", `${n} ${n === 1 ? "pair" : "pairs"} confirmed. The rows above show what they change.`);
    },
    onError: (e) => toast("error", e.message),
  });

  const draftById = useMemo(() => new Map((v?.drafts ?? []).map((d) => [d.id, d])), [v]);
  const fileByKey = useMemo(() => new Map((v?.file ?? []).map((r) => [r.key, r])), [v]);
  const depthOf = useMemo(() => {
    const depth = new Map<string, number>();
    for (const d of v?.drafts ?? []) {
      let n = 0;
      for (let p = d.parentId; p && n < 20; p = draftById.get(p)?.parentId ?? null) n++;
      depth.set(d.id, n);
    }
    return depth;
  }, [v, draftById]);

  const undecided = v ? undecidedPairs(v, choices) : { count: 0, rows: 0 };
  const byCodeCount = v ? v.pairs.filter((p) => p.by === "code").length : 0;
  const nothingToPair = !v || v.drafts.length - byCodeCount === 0 || v.file.length - byCodeCount === 0;
  const blockReason = nothingToPair || undecided.count === 0 ? null : `${undecided.count} ${undecided.count === 1 ? "pair is" : "pairs are"} not confirmed yet. Confirm them, or import without pairing.`;
  useEffect(() => {
    onBlockChange?.(blockReason);
  }, [blockReason, onBlockChange]);
  useEffect(() => () => onBlockChange?.(null), [onBlockChange]);

  if (!v) return null;
  const byCode = new Map(v.pairs.filter((p) => p.by === "code").map((p) => [p.draftId, p]));
  // Nothing to pair: every draft item or every row is matched by code already.
  if (v.drafts.length - byCode.size === 0 || v.file.length - byCode.size === 0) return null;

  const pairOf = new Map(v.pairs.map((p) => [p.draftId, p]));
  const tiedFor = new Map<string, string[]>();
  for (const a of v.ambiguous) for (const d of a.draftIds) tiedFor.set(d, [...(tiedFor.get(d) ?? []), a.fileKey]);
  const { pairs, twice } = pairsToSave(v, choices);
  const saved = new Set(v.pairs.filter((p) => p.confirmed).map((p) => `${p.draftId}\n${p.fileKey}`));
  const dirty = pairs.length !== saved.size || pairs.some((p) => !saved.has(`${p.recordId}\n${p.key}`));
  const status = (draftId: string) => {
    if (byCode.has(draftId)) return "code" as const;
    const chosen = choices[draftId];
    const p = pairOf.get(draftId);
    if (!chosen) return tiedFor.has(draftId) ? ("tie" as const) : ("none" as const);
    if (p && p.fileKey === chosen) return p.confirmed ? ("confirmed" as const) : ("proposed" as const);
    return "changed" as const;
  };
  const toCheck = v.drafts.filter((d) => ["proposed", "tie", "changed"].includes(status(d.id))).length;
  const notPaired = v.drafts.filter((d) => ["none", "tie"].includes(status(d.id))).length;
  const shown = v.drafts.filter((d) => {
    const s = status(d.id);
    return filter === "all" || (filter === "check" ? ["proposed", "tie", "changed"].includes(s) : s === "none" || s === "tie");
  });
  const draftCount = v.drafts.length - byCode.size;

  return (
    <section aria-label={`Pair rows with draft ${items}`} className="overflow-hidden rounded-xl border border-line">
      <div className="flex flex-wrap items-start gap-4 bg-tile-lavender px-5 py-4">
        <div className="grid size-9 shrink-0 place-items-center rounded-full bg-white text-brand-600">
          <Link2 className="size-4" />
        </div>
        <div className="min-w-0 flex-1 text-sm">
          <p className="font-medium">
            {draftCount} draft {draftCount === 1 ? inSentence(L("boq_item", "one")) : items} {draftCount === 1 ? "has" : "have"} codes the file does not use
          </p>
          <p className="mt-1 text-muted">
            Pair them with rows of the file: a paired {inSentence(L("boq_item", "one"))} keeps its code and name and gets the row's unit, quantity and rate. Rows left unpaired become new {items}, and draft {items} left unpaired stay as they
            are. Proposed pairs apply only once you confirm them.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Badge tone="ok">{v.counts.confirmed} confirmed</Badge>
            <Badge tone="brand">{v.counts.proposed} proposed</Badge>
            {v.ambiguous.length > 0 && <Badge tone="warn">{v.ambiguous.length} rows tie</Badge>}
            <Badge>{notPaired} not paired</Badge>
            {byCode.size > 0 && <Badge>{byCode.size} same code</Badge>}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Button variant="pill" size="sm" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
            {open ? <ChevronUp className="size-4" /> : <ChevronDown className="size-4" />} {open ? "Hide pairs" : "Review pairs"}
          </Button>
          {dirty ? (
            <Button variant="primary" size="sm" disabled={twice.length > 0} loading={save.isPending} onClick={() => save.mutate(pairs)}>
              {pairs.length ? `Confirm ${pairs.length} ${pairs.length === 1 ? "pair" : "pairs"}` : "Confirm no pairs"}
            </Button>
          ) : (
            saved.size > 0 && (
              // Nothing new to confirm: the pairs on the batch are the ones chosen.
              <span role="status" className="inline-flex h-8 items-center gap-1.5 px-1 text-[0.8125rem] font-medium text-ok">
                <CheckCircle2 className="size-4" />
                {`${saved.size} ${saved.size === 1 ? "pair" : "pairs"} confirmed`}
              </span>
            )
          )}
        </div>
      </div>
      {blockReason && (
        <div role="note" aria-label="Pairs to decide" className="flex flex-wrap items-center gap-x-4 gap-y-3 border-t border-amber-200 bg-amber-50 px-5 py-3 text-sm text-amber-900">
          <AlertTriangle className="size-4 shrink-0 text-warn" />
          <p className="min-w-0 flex-1">
            <span className="font-medium">{blockReason}</span>{" "}
            {undecided.rows > 0
              ? `Without pairing, ${undecided.rows === 1 ? "the row" : `the ${undecided.rows} rows`} proposed for draft ${items} ${undecided.rows === 1 ? "becomes a new" : "become new"} ${undecided.rows === 1 ? inSentence(L("boq_item", "one")) : items} beside ${undecided.rows === 1 ? "its draft" : "their drafts"}, which ${undecided.rows === 1 ? "stays" : "stay"} as ${undecided.rows === 1 ? "it is" : "they are"}.`
              : "Without pairing, the pairs confirmed so far apply and the rest stay as saved."}
          </p>
          {onImportWithoutPairing && (
            <Button size="sm" className="shrink-0" loading={importing} disabled={save.isPending} onClick={onImportWithoutPairing}>
              Import without pairing
            </Button>
          )}
        </div>
      )}
      {open && (
        <div className="space-y-3 px-5 py-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Segmented
              value={filter}
              onChange={setFilter}
              options={[
                { value: "all" as const, label: `All (${v.drafts.length})` },
                { value: "check" as const, label: `To check (${toCheck})` },
                { value: "none" as const, label: `Not paired (${notPaired})` },
              ]}
            />
            {twice.length > 0 && (
              <span className="flex items-center gap-2 text-sm text-warn" role="alert">
                <AlertTriangle className="size-4" /> {twice.join(", ")} {twice.length === 1 ? "is" : "are"} chosen twice; pair each row once.
              </span>
            )}
          </div>
          <div className="max-h-[26.25rem] overflow-auto rounded-xl border border-line">
            <table className="w-full text-sm" aria-label="Pairs">
              <thead className="sticky top-0 z-10 bg-slate-50 text-left text-[0.8125rem] text-muted">
                <tr>
                  <th className="px-3 py-2 font-medium">Draft {inSentence(L("boq_item", "one"))}</th>
                  <th className="px-3 py-2 font-medium">Row in the file</th>
                  <th className="px-3 py-2 font-medium">Match</th>
                  <th className="px-3 py-2 font-medium">Why</th>
                </tr>
              </thead>
              <tbody>
                {shown.length === 0 && (
                  <tr>
                    <td colSpan={4} className="px-3 py-8 text-center text-muted">
                      No {items} here.
                    </td>
                  </tr>
                )}
                {shown.map((d) => {
                  const s = status(d.id);
                  const p = pairOf.get(d.id);
                  const chosen = s === "code" ? byCode.get(d.id)!.fileKey : (choices[d.id] ?? "");
                  const row = fileByKey.get(chosen);
                  const options = candidateRows(v, d.id, choices);
                  return (
                    <tr key={d.id} aria-label={d.code} className="border-t border-line align-top">
                      <td className="max-w-[18rem] px-3 py-2" style={{ paddingLeft: `${0.75 + (depthOf.get(d.id) ?? 0) * 1}rem` }}>
                        <span className="tabular block text-[0.8125rem] text-muted">{d.code}</span>
                        <span className="block truncate" title={d.name}>
                          {d.name}
                        </span>
                      </td>
                      <td className="min-w-[18rem] px-3 py-2">
                        {s === "code" ? (
                          <span className="block truncate" title={row?.name}>
                            {chosen}: {row?.name}
                          </span>
                        ) : (
                          <Select aria-label={`Row for ${d.code}`} value={chosen} onChange={(e) => setChoices((c) => ({ ...c, [d.id]: e.target.value }))} className={cn(s === "tie" && "border-amber-400")}>
                            <option value="">Not paired</option>
                            {options.map((r) => (
                              <option key={r.key} value={r.key}>
                                {r.code}: {r.name.length > 70 ? `${r.name.slice(0, 70)}...` : r.name}
                                {tiedFor.get(d.id)?.includes(r.key) ? " (tie)" : ""}
                              </option>
                            ))}
                          </Select>
                        )}
                        {row && (row.unit || row.quantity || row.rate) && (
                          <span className="tabular mt-1 block text-[0.8125rem] text-muted">
                            {[row.quantity && formatQty(row.quantity), row.unit].filter(Boolean).join(" ") || "No quantity"}
                            {row.rate ? ` at ${formatRate(row.rate)}` : ""}
                          </span>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2">
                        {s === "code" && <Badge>Same code</Badge>}
                        {s === "confirmed" && <Badge tone="ok">Confirmed</Badge>}
                        {s === "proposed" && <Badge tone="brand">{Math.round((p?.score ?? 0) * 100)}% match</Badge>}
                        {s === "changed" && <Badge tone="brand">Your choice</Badge>}
                        {s === "tie" && <Badge tone="warn">Tie</Badge>}
                        {s === "none" && <span className="text-muted">-</span>}
                      </td>
                      <td className="min-w-[14rem] px-3 py-2 text-[0.8125rem] text-muted">
                        {s === "tie"
                          ? `Equally good: ${tiedFor.get(d.id)!.join(", ")}. Choose the row.`
                          : p && p.fileKey === chosen
                            ? p.reasons.join(". ")
                            : ""}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}
