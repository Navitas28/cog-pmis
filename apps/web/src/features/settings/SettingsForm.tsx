import {
  categoryKey,
  COST_CURVE_LABELS,
  COST_CURVES,
  type CostCurve,
  type DateOrder,
  MONTH_CLOSE_DAYS,
  type MonthCloseDay,
  type PeriodRule,
  type SettingKey,
  type Settings,
  type SettingsOverrides,
  settingsSchema,
  type SettingsUpdateInput,
  WEEKDAYS,
  type Weekday,
} from "@pmis/shared";
import { Plus, RotateCcw, Save } from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import { Badge, Button, Card, CardBody, CardHeader, Input, Segmented, Select } from "@/components/ui";
import { cn } from "@/lib/cn";
import { inSentence, useLabels } from "@/lib/labels";
import { monthCloseDayName, weekdayName } from "@/lib/period-rule";

interface ReasonDraft {
  /** Local id for React; the key once the server has assigned one. */
  id: string;
  key?: string;
  label: string;
  active: boolean;
}

interface CurveDraft {
  id: string;
  category: string;
  curve: CostCurve;
}

/** Form values. Numbers stay text while typed so a half-typed value is not lost. */
interface Draft {
  aiVarianceThresholdPts: string;
  aiConfidenceThreshold: string;
  period: PeriodRule;
  periodBehindThresholdPct: string;
  statusDelayedPts: string;
  statusCriticalPts: string;
  varianceReasons: ReasonDraft[];
  scheduleDateOrder: DateOrder;
  costCurvesByCategory: CurveDraft[];
}

const NUMBER_KEYS = ["aiVarianceThresholdPts", "aiConfidenceThreshold", "periodBehindThresholdPct", "statusDelayedPts", "statusCriticalPts"] as const;

let nextId = 0;
const toDraft = (s: Settings): Draft => ({
  aiVarianceThresholdPts: String(s.aiVarianceThresholdPts),
  aiConfidenceThreshold: String(s.aiConfidenceThreshold),
  period: s.period,
  periodBehindThresholdPct: String(s.periodBehindThresholdPct),
  statusDelayedPts: String(s.statusDelayedPts),
  statusCriticalPts: String(s.statusCriticalPts),
  varianceReasons: s.varianceReasons.map((r) => ({ ...r, id: `r${nextId++}` })),
  scheduleDateOrder: s.scheduleDateOrder,
  // By name: the stored object does not keep the order rows were added in.
  costCurvesByCategory: Object.entries(s.costCurvesByCategory)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([category, curve]) => ({ id: `c${nextId++}`, category, curve })),
});

/** One setting's value from the draft, as the API takes it. */
function valueOf<K extends SettingKey>(draft: Draft, key: K): SettingsUpdateInput[K] {
  if ((NUMBER_KEYS as readonly string[]).includes(key)) {
    const text = draft[key as (typeof NUMBER_KEYS)[number]].trim();
    return (text === "" ? Number.NaN : Number(text)) as SettingsUpdateInput[K];
  }
  if (key === "varianceReasons") return draft.varianceReasons.map(({ key: k, label, active }) => (k ? { key: k, label: label.trim(), active } : { label: label.trim(), active })) as SettingsUpdateInput[K];
  if (key === "costCurvesByCategory") return Object.fromEntries(draft.costCurvesByCategory.map((c) => [c.category.trim(), c.curve])) as SettingsUpdateInput[K];
  return draft[key as "period" | "scheduleDateOrder"] as SettingsUpdateInput[K];
}

/**
 * Settings form for one scope (ADR 0010). Each setting either follows the level above (the built-in default for
 * the company, the company setting for a project) or is set here. Saving sends the full set of overrides.
 */
export function SettingsForm({
  scope,
  inherited,
  overrides,
  canEdit,
  saving,
  onSave,
  periodNote,
  categories = [],
}: {
  scope: "tenant" | "project";
  /** What applies where this scope sets nothing. */
  inherited: Settings;
  overrides: SettingsOverrides;
  canEdit: boolean;
  saving: boolean;
  onSave: (input: SettingsUpdateInput) => void;
  /** Extra line under the period settings, such as the next period's dates. */
  periodNote?: ReactNode;
  /** Item categories to suggest for cost loading curves. */
  categories?: string[];
}) {
  const L = useLabels();
  const inheritLabel = scope === "tenant" ? "Built-in default" : `${L("tenant")} setting`;
  const [own, setOwn] = useState<Set<SettingKey>>(() => new Set(Object.keys(overrides) as SettingKey[]));
  const [draft, setDraft] = useState<Draft>(() => toDraft({ ...inherited, ...overrides }));

  const shown = (key: SettingKey) => own.has(key);
  const toggle = (key: SettingKey, setHere: boolean) => {
    setOwn((o) => {
      const n = new Set(o);
      if (setHere) n.add(key);
      else n.delete(key);
      return n;
    });
    // Start from what applies now, and show the inherited value again when inheriting.
    const fresh = toDraft(inherited);
    setDraft((d) => ({ ...d, [key]: fresh[key] }));
  };
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft((d) => ({ ...d, [key]: value }));

  const input: SettingsUpdateInput = useMemo(() => Object.fromEntries([...own].map((k) => [k, valueOf(draft, k)])), [own, draft]);
  const errors = useMemo(() => {
    // Check the result as a whole. New reasons get a placeholder key; the server assigns the real one.
    const reasons = (input.varianceReasons ?? inherited.varianceReasons).map((r, i) => ({ ...r, key: r.key ?? `new_${i}` }));
    const r = settingsSchema.safeParse({ ...inherited, ...input, varianceReasons: reasons });
    const out: Partial<Record<SettingKey, string>> = {};
    if (!r.success) for (const i of r.error.issues) out[i.path[0] as SettingKey] ??= i.message.replace(/^Invalid input: expected number, received NaN$/, "Enter a number");
    // Two rows with the same category would collapse into one when sent; say so instead.
    if (own.has("costCurvesByCategory")) {
      const keys = draft.costCurvesByCategory.map((c) => categoryKey(c.category));
      if (keys.some((k) => !k)) out.costCurvesByCategory = "Name the item category";
      else if (new Set(keys).size !== keys.length) out.costCurvesByCategory = "Each item category can have one curve";
    }
    return out;
  }, [input, inherited, own, draft.costCurvesByCategory]);
  const saved = useMemo(() => {
    const d = toDraft({ ...inherited, ...overrides });
    return JSON.stringify(Object.fromEntries((Object.keys(overrides) as SettingKey[]).map((k) => [k, valueOf(d, k)])));
  }, [inherited, overrides]);
  const dirty = JSON.stringify(input) !== saved;
  const valid = Object.keys(errors).length === 0;

  const row = (key: SettingKey, label: string, description: string, control: ReactNode, inheritedText: string) => (
    <SettingRow
      key={key}
      label={label}
      description={description}
      // Shown on inherited rows too: a value set elsewhere can clash with one set here.
      error={errors[key]}
      setHere={shown(key)}
      canEdit={canEdit}
      inheritLabel={inheritLabel}
      inheritedText={inheritedText}
      onSetHere={(v) => toggle(key, v)}
    >
      {control}
    </SettingRow>
  );
  const disabled = (key: SettingKey) => !canEdit || !shown(key);
  const numberInput = (key: (typeof NUMBER_KEYS)[number], unit: string, step = "1") => (
    <div className="flex items-center gap-2">
      <Input
        aria-label={key}
        type="number"
        inputMode="decimal"
        step={step}
        min={0}
        value={draft[key]}
        disabled={disabled(key)}
        onChange={(e) => set(key, e.target.value)}
        className="w-28 text-right tabular"
      />
      <span className="text-sm text-muted">{unit}</span>
    </div>
  );

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader title={`${L("observation", "many")} and ${L("ai_estimate")}`} subtitle="When AI results show directly, and when reported work is flagged against them." />
        <CardBody className="divide-y divide-line pt-0">
          {row(
            "aiConfidenceThreshold",
            "Confidence threshold",
            `${L("observation", "many")} at or above this confidence show as ${inSentence(L("ai_estimate"))}; below it they wait for review. From 0 to 1.`,
            numberInput("aiConfidenceThreshold", "", "0.05"),
            inherited.aiConfidenceThreshold.toFixed(2),
          )}
          {row(
            "aiVarianceThresholdPts",
            "Variance flag",
            `Flag work where reported progress and the ${inSentence(L("ai_estimate"))} differ by this much or more.`,
            numberInput("aiVarianceThresholdPts", "points"),
            `${inherited.aiVarianceThresholdPts} points`,
          )}
        </CardBody>
      </Card>

      <Card>
        <CardHeader title={L("period_review")} subtitle={periodNote ?? `A changed ${inSentence(L("period"))} applies from the next one opened. ${L("period", "many")} already opened keep their dates.`} />
        <CardBody className="divide-y divide-line pt-0">
          {row(
            "period",
            L("period"),
            `How often progress is reviewed against ${inSentence(L("target", "many"))}, and the day each ${inSentence(L("period"))} closes.`,
            <PeriodControl value={draft.period} disabled={disabled("period")} onChange={(v) => set("period", v)} />,
            inherited.period.kind === "week" ? `Weekly, on ${weekdayName(inherited.period.closeDay)}` : `Monthly, on ${monthCloseDayName(inherited.period.closeDay)}`,
          )}
          {row(
            "periodBehindThresholdPct",
            `Behind ${inSentence(L("target"))}`,
            `An item is behind when it falls short of its ${inSentence(L("target"))} by more than this share. Closed ${inSentence(L("period", "many"))} keep the threshold they closed with.`,
            numberInput("periodBehindThresholdPct", `% of ${inSentence(L("target"))}`),
            `${inherited.periodBehindThresholdPct}%`,
          )}
          {row(
            "varianceReasons",
            L("variance_reason", "many"),
            `Offered when recording why an item fell behind. Retire a reason to stop offering it; past reviews keep it.`,
            <ReasonsEditor reasons={draft.varianceReasons} disabled={disabled("varianceReasons")} onChange={(v) => set("varianceReasons", v)} />,
            inherited.varianceReasons
              .filter((r) => r.active)
              .map((r) => r.label)
              .join(", "),
          )}
        </CardBody>
      </Card>

      <Card>
        <CardHeader title={`${L("project")} status`} subtitle="How far achieved progress may trail planned progress to date." />
        <CardBody className="divide-y divide-line pt-0">
          {row("statusDelayedPts", L("delayed"), "Delayed when achieved trails planned by more than this.", numberInput("statusDelayedPts", "points"), `${inherited.statusDelayedPts} points`)}
          {row("statusCriticalPts", L("critical"), "Critical when achieved trails planned by more than this. Must be more than delayed.", numberInput("statusCriticalPts", "points"), `${inherited.statusCriticalPts} points`)}
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="Schedule import" subtitle="How text dates in Excel programmes are read. Real Excel dates and dates such as 2026-10-21 are always read correctly." />
        <CardBody className="divide-y divide-line pt-0">
          {row(
            "scheduleDateOrder",
            "Text dates",
            "Which number comes first in a date written as text, such as 03/04/2026.",
            <Segmented
              value={draft.scheduleDateOrder}
              onChange={(v) => !disabled("scheduleDateOrder") && set("scheduleDateOrder", v)}
              className={cn(disabled("scheduleDateOrder") && "pointer-events-none opacity-60")}
              options={[
                { value: "day_first", label: "Day first (21/10/2026)" },
                { value: "month_first", label: "Month first (10/21/2026)" },
              ]}
            />,
            inherited.scheduleDateOrder === "day_first" ? "Day first" : "Month first",
          )}
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="Cost loading" subtitle={`How planned value is spread over ${inSentence(L("activity"))} dates. Read when a ${inSentence(L("baseline"))} is frozen; frozen ${inSentence(L("baseline", "many"))} never change.`} />
        <CardBody className="divide-y divide-line pt-0">
          {row(
            "costCurvesByCategory",
            "Curve per category",
            `How the value of each ${inSentence(L("boq_item"))} category is spread over its ${inSentence(L("activity"))} dates, unless the ${inSentence(L("activity"))} has its own curve. Other categories load linearly.`,
            <CurvesEditor rows={draft.costCurvesByCategory} categories={categories} disabled={disabled("costCurvesByCategory")} onChange={(v) => set("costCurvesByCategory", v)} />,
            Object.keys(inherited.costCurvesByCategory).length
              ? Object.entries(inherited.costCurvesByCategory)
                  .map(([c, v]) => `${c}: ${COST_CURVE_LABELS[v].toLowerCase()}`)
                  .join(", ")
              : "linear for every category",
          )}
        </CardBody>
      </Card>

      {canEdit && (
        <div className="sticky bottom-0 -mx-8 flex items-center justify-end gap-3 border-t border-line bg-white/95 px-8 py-4 backdrop-blur">
          {!valid && <span className="mr-auto text-sm text-bad">Fix the settings marked in red.</span>}
          <Button
            disabled={!dirty || saving}
            onClick={() => {
              setOwn(new Set(Object.keys(overrides) as SettingKey[]));
              setDraft(toDraft({ ...inherited, ...overrides }));
            }}
          >
            <RotateCcw className="size-4" /> Discard changes
          </Button>
          <Button variant="primary" disabled={!dirty || !valid} loading={saving} onClick={() => onSave(input)}>
            <Save className="size-4" /> Save settings
          </Button>
        </div>
      )}
    </div>
  );
}

function SettingRow({
  label,
  description,
  error,
  setHere,
  canEdit,
  inheritLabel,
  inheritedText,
  onSetHere,
  children,
}: {
  label: string;
  description: string;
  error?: string;
  setHere: boolean;
  canEdit: boolean;
  inheritLabel: string;
  inheritedText: string;
  onSetHere: (v: boolean) => void;
  children: ReactNode;
}) {
  return (
    <div role="group" aria-label={label} className="grid gap-x-10 gap-y-3 py-5 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
      <div>
        <div className="flex items-center gap-2">
          <h3 className="font-medium text-ink">{label}</h3>
          {setHere ? <Badge tone="brand">Set here</Badge> : <Badge tone="neutral">{inheritLabel}</Badge>}
        </div>
        <p className="mt-1 text-[0.8125rem] text-muted">{description}</p>
      </div>
      <div className="min-w-0">
        {children}
        {error && <p className="mt-1.5 text-[0.8125rem] text-bad">{error}</p>}
        {canEdit && (
          <label className="mt-3 flex w-fit cursor-pointer items-center gap-2 text-[0.8125rem] text-muted">
            <input type="checkbox" className="size-4 accent-brand-600" checked={!setHere} onChange={(e) => onSetHere(!e.target.checked)} />
            Use the {inheritLabel.charAt(0).toLowerCase() + inheritLabel.slice(1)} ({inheritedText})
          </label>
        )}
      </div>
    </div>
  );
}

function PeriodControl({ value, disabled, onChange }: { value: PeriodRule; disabled: boolean; onChange: (v: PeriodRule) => void }) {
  return (
    <div className={cn("flex flex-wrap items-center gap-3", disabled && "opacity-60")}>
      <Segmented
        value={value.kind}
        className={cn(disabled && "pointer-events-none")}
        onChange={(kind) => onChange(kind === "week" ? { kind, closeDay: "sun" } : { kind, closeDay: "last" })}
        options={[
          { value: "month", label: "Monthly" },
          { value: "week", label: "Weekly" },
        ]}
      />
      <span className="text-sm text-muted">closing on</span>
      {value.kind === "week" ? (
        <Select aria-label="Close day" className="w-44" disabled={disabled} value={value.closeDay} onChange={(e) => onChange({ kind: "week", closeDay: e.target.value as Weekday })}>
          {WEEKDAYS.map((d) => (
            <option key={d} value={d}>
              {weekdayName(d)}
            </option>
          ))}
        </Select>
      ) : (
        <Select
          aria-label="Close day"
          className="w-52"
          disabled={disabled}
          value={String(value.closeDay)}
          onChange={(e) => {
            const v = e.target.value;
            onChange({ kind: "month", closeDay: (/^\d+$/.test(v) ? Number(v) : v) as MonthCloseDay });
          }}
        >
          {MONTH_CLOSE_DAYS.map((d) => (
            <option key={String(d)} value={String(d)}>
              {monthCloseDayName(d).replace(/^the /, "").replace(/^./, (c) => c.toUpperCase())}
            </option>
          ))}
        </Select>
      )}
    </div>
  );
}

function ReasonsEditor({ reasons, disabled, onChange }: { reasons: ReasonDraft[]; disabled: boolean; onChange: (v: ReasonDraft[]) => void }) {
  const update = (id: string, patch: Partial<ReasonDraft>) => onChange(reasons.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  return (
    <div className={cn("space-y-2", disabled && "opacity-60")}>
      <ul className="space-y-2">
        {reasons.map((r, i) => (
          <li key={r.id} className="flex items-center gap-2">
            <Input aria-label={`Reason ${i + 1}`} value={r.label} maxLength={60} disabled={disabled || !r.active} onChange={(e) => update(r.id, { label: e.target.value })} className={cn("max-w-80", !r.active && "line-through")} />
            {!r.active && <Badge tone="neutral">Retired</Badge>}
            {!disabled &&
              (r.key ? (
                <Button size="sm" variant="ghost" onClick={() => update(r.id, { active: !r.active })}>
                  {r.active ? "Retire" : "Bring back"}
                </Button>
              ) : (
                <Button size="sm" variant="ghost" onClick={() => onChange(reasons.filter((x) => x.id !== r.id))}>
                  Remove
                </Button>
              ))}
          </li>
        ))}
      </ul>
      {!disabled && (
        <Button size="sm" onClick={() => onChange([...reasons, { id: `r${nextId++}`, label: "", active: true }])}>
          <Plus className="size-4" /> Add a reason
        </Button>
      )}
    </div>
  );
}

function CurvesEditor({ rows, categories, disabled, onChange }: { rows: CurveDraft[]; categories: string[]; disabled: boolean; onChange: (v: CurveDraft[]) => void }) {
  const update = (id: string, patch: Partial<CurveDraft>) => onChange(rows.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  const unused = categories.filter((c) => !rows.some((r) => categoryKey(r.category) === categoryKey(c)));
  return (
    <div className={cn("space-y-2", disabled && "opacity-60")}>
      {rows.length > 0 && (
        <ul className="space-y-2">
          {rows.map((r, i) => (
            <li key={r.id} className="flex items-center gap-2">
              <Input aria-label={`Category ${i + 1}`} list="cost-curve-categories" placeholder="Category" value={r.category} maxLength={100} disabled={disabled} onChange={(e) => update(r.id, { category: e.target.value })} className="max-w-56 [&::-webkit-calendar-picker-indicator]:opacity-0" />
              <Select aria-label={`Curve ${i + 1}`} className="w-44" value={r.curve} disabled={disabled} onChange={(e) => update(r.id, { curve: e.target.value as CostCurve })}>
                {COST_CURVES.map((c) => (
                  <option key={c} value={c}>
                    {COST_CURVE_LABELS[c]}
                  </option>
                ))}
              </Select>
              {!disabled && (
                <Button size="sm" variant="ghost" onClick={() => onChange(rows.filter((x) => x.id !== r.id))}>
                  Remove
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      <datalist id="cost-curve-categories">
        {unused.map((c) => (
          <option key={c} value={c} />
        ))}
      </datalist>
      {!disabled && (
        <Button size="sm" onClick={() => onChange([...rows, { id: `c${nextId++}`, category: unused[0] ?? "", curve: "front_loaded" }])}>
          <Plus className="size-4" /> Add a category curve
        </Button>
      )}
    </div>
  );
}
