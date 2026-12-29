import type { EntityKey, ImportComparison, ImportFieldView } from "@pmis/shared";
import { AlertTriangle, GitCompare, Replace } from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import { Badge, Button } from "@/components/ui";
import { cn } from "@/lib/cn";
import { formatCount } from "@/lib/format";
import { useLabels } from "@/lib/labels";
import { cellText } from "./imports";
import { chooseMissing, missingOutcome, type RebaseChoices } from "./rebase";

export type ReplaceMode = "override" | "rebase";

/** Rows drawn at once. */
const PAGE = 200;

/** Two or more answers side by side, the chosen one filled. Nothing is filled while nothing is chosen. */
export function Choice<T extends string>({ label, value, options, onChange, disabled }: { label: string; value: T | null; options: { value: T; label: string }[]; onChange: (v: T) => void; disabled?: boolean }) {
  return (
    <span role="radiogroup" aria-label={label} className="inline-flex overflow-hidden rounded-lg border border-line bg-white">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          disabled={disabled}
          onClick={() => onChange(o.value)}
          className={cn("whitespace-nowrap border-l border-line px-2.5 py-1 text-[0.8125rem] first:border-l-0 disabled:cursor-not-allowed disabled:opacity-60", o.value === value ? "bg-brand-600 font-medium text-white" : "hover:bg-slate-50")}
        >
          {o.label}
        </button>
      ))}
    </span>
  );
}

/** The question an import asks when there are records already: override them, or settle the differences one by one. */
export function ReplaceQuestion({ comparison, many, place, mode, onChange }: { comparison: ImportComparison; many: string; place: string; mode: ReplaceMode | null; onChange: (m: ReplaceMode) => void }) {
  const n = formatCount(comparison.existing);
  const blocked = comparison.inUse.count > 0;
  const nothingMatches = comparison.missing.length === comparison.existing;
  const card = (key: ReplaceMode, icon: ReactNode, title: string, text: ReactNode, disabled = false) => (
    <button
      type="button"
      role="radio"
      aria-checked={mode === key}
      aria-label={title}
      disabled={disabled}
      onClick={() => onChange(key)}
      className={cn("flex items-start gap-3 rounded-xl border bg-white px-5 py-4 text-left text-sm disabled:cursor-not-allowed disabled:bg-slate-50", mode === key ? "border-brand-600 ring-1 ring-brand-600" : "border-line enabled:hover:border-brand-300")}
    >
      <span className={cn("mt-0.5 shrink-0", disabled ? "text-muted" : "text-brand-600")}>{icon}</span>
      <span className="min-w-0">
        <span className="block font-semibold">{title}</span>
        <span className="mt-0.5 block text-muted">{text}</span>
      </span>
    </button>
  );
  return (
    <section aria-label="Existing records" className="space-y-3">
      <p className="font-medium">
        This {place} already has {n} {many}. What should this import do?
      </p>
      <div role="radiogroup" aria-label="What this import does" className="grid gap-4 md:grid-cols-2">
        {card(
          "override",
          <Replace className="size-5" />,
          "Override",
          blocked ? (
            <>
              Not possible: {formatCount(comparison.inUse.count)} of them {comparison.inUse.count === 1 ? "is" : "are"} in use. {comparison.inUse.reasons[0]}
            </>
          ) : (
            `Remove all ${n} and use only what is in the file.`
          ),
          blocked,
        )}
        {card("rebase", <GitCompare className="size-5" />, "Rebase", `Compare the file with what is there, and choose what happens to each difference.`)}
      </div>
      {nothingMatches && (
        <p role="note" className="flex items-start gap-2 text-sm text-amber-800">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warn" />
          No code in the file matches one that is there, so everything shows as missing or new.{blocked ? "" : " Override usually fits better."}
        </p>
      )}
    </section>
  );
}

/** The records the file does not have, each to keep or remove. */
export function MissingRecords({
  entity,
  comparison,
  fields,
  choices,
  onChange,
}: {
  entity: EntityKey;
  comparison: ImportComparison;
  /** The fields to show, the business key first. */
  fields: ImportFieldView[];
  choices: RebaseChoices;
  onChange: (c: RebaseChoices) => void;
}) {
  const L = useLabels();
  const [limit, setLimit] = useState(PAGE);
  const { missing } = comparison;
  const outcome = useMemo(() => missingOutcome(choices, missing), [choices, missing]);
  return (
    <div className="space-y-3">
      <div className="max-h-[26.25rem] overflow-auto rounded-xl border border-line">
        <table className="w-full text-sm" aria-label="Missing in file">
          <thead className="sticky top-0 z-10 bg-slate-50 text-left text-[0.8125rem] text-muted">
            <tr>
              {fields.map((f) => (
                <th key={f.key} className="whitespace-nowrap px-3 py-2 font-medium">
                  {f.header}
                </th>
              ))}
              <th className="px-3 py-2 font-medium">What to do</th>
            </tr>
          </thead>
          <tbody>
            {missing.length === 0 && (
              <tr>
                <td colSpan={fields.length + 1} className="px-3 py-8 text-center text-muted">
                  Nothing is missing in the file.
                </td>
              </tr>
            )}
            {missing.slice(0, limit).map((m) => {
              const o = outcome.get(m.id)!;
              return (
                <tr key={m.id} aria-label={m.businessKey} className={cn("border-t border-line align-top", o.choice === "remove" && "bg-red-50/60")}>
                  {fields.map((f) => (
                    <td key={f.key} className="max-w-[20rem] px-3 py-2">
                      <span className={cn("block truncate", o.choice === "remove" && "text-muted line-through")}>{cellText(entity, f.key, m.values[f.key], L)}</span>
                    </td>
                  ))}
                  <td className="px-3 py-1.5">
                    {m.inUse ? (
                      <span className="flex flex-wrap items-center gap-2">
                        <Badge>Stays</Badge>
                        <span className="text-[0.8125rem] text-muted">{m.inUse}</span>
                      </span>
                    ) : (
                      <span className="flex flex-wrap items-center gap-2">
                        <Choice
                          label={`What to do with ${m.businessKey}`}
                          value={o.choice}
                          options={[
                            { value: "keep", label: "Keep" },
                            { value: "remove", label: "Remove" },
                          ]}
                          onChange={(c) => onChange(chooseMissing(choices, missing, m.id, c))}
                        />
                        {o.held && <span className="text-[0.8125rem] text-muted">Stays with what is under it</span>}
                      </span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {missing.length > limit && (
        <Button size="sm" onClick={() => setLimit((n) => n + PAGE)}>
          Show more ({formatCount(missing.length - limit)} left)
        </Button>
      )}
    </div>
  );
}
