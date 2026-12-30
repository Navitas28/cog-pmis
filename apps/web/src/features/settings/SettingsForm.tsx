import {
  categoryKey,
  COST_CURVE_LABELS,
  COST_CURVES,
  type CostCurve,
  type CalendarDef,
  type DateOrder,
  MONTH_CLOSE_DAYS,
  type MonthCloseDay,
  NOTIFICATION_KINDS,
  OTHER_EXPENSE_CATEGORY,
  otherCategoryLast,
  type NotificationEmailSetting,
  type NotificationKind,
  type PeriodRule,
  keyFromLabel,
  type SettingKey,
  type Settings,
  type SettingsOverrides,
  settingsSchema,
  type SettingsPatchInput,
  type SettingsUpdateInput,
  WEEKDAYS,
  type Weekday,
} from "@pmis/shared";
import { Plus, RotateCcw, Save, Trash2 } from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import { useToastClearance } from "@/components/overlay";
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
  /** Certification reasons only: a comment is required when the reason is chosen. */
  needsComment?: boolean;
}

interface CurveDraft {
  id: string;
  category: string;
  curve: CostCurve;
}

interface HolidayDraft {
  id: string;
  date: string;
  name: string;
  everyYear: boolean;
}

interface CalendarDraft {
  /** Local id for React and for the calendar choice; the key once saved. */
  id: string;
  key?: string;
  name: string;
  workdays: Weekday[];
  holidays: HolidayDraft[];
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
  certificationReasons: ReasonDraft[];
  expenseCategories: ReasonDraft[];
  scheduleDateOrder: DateOrder;
  costCurvesByCategory: CurveDraft[];
  calendars: CalendarDraft[];
  /** Local id of the chosen calendar. */
  scheduleCalendar: string;
  notificationEmail: NotificationEmailSetting;
  /** Edited on its own screen (HomeLayoutPage); kept here so this form sends it unchanged. */
  homeLayout: Settings["homeLayout"];
}

const NUMBER_KEYS = ["aiVarianceThresholdPts", "aiConfidenceThreshold", "periodBehindThresholdPct", "statusDelayedPts", "statusCriticalPts"] as const;

let nextId = 0;
const toCalendarDrafts = (list: CalendarDef[]): CalendarDraft[] =>
  list.map((c) => ({ ...c, id: c.key, workdays: [...c.workdays], holidays: c.holidays.map((h) => ({ ...h, id: `h${nextId++}` })) }));
export const toDraft = (s: Settings): Draft => ({
  aiVarianceThresholdPts: String(s.aiVarianceThresholdPts),
  aiConfidenceThreshold: String(s.aiConfidenceThreshold),
  period: s.period,
  periodBehindThresholdPct: String(s.periodBehindThresholdPct),
  statusDelayedPts: String(s.statusDelayedPts),
  statusCriticalPts: String(s.statusCriticalPts),
  varianceReasons: s.varianceReasons.map((r) => ({ ...r, id: `r${nextId++}` })),
  certificationReasons: s.certificationReasons.map((r) => ({ ...r, id: `r${nextId++}` })),
  expenseCategories: otherCategoryLast(s.expenseCategories).map((r) => ({ ...r, id: `r${nextId++}` })),
  scheduleDateOrder: s.scheduleDateOrder,
  // By name: the stored object does not keep the order rows were added in.
  costCurvesByCategory: Object.entries(s.costCurvesByCategory)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([category, curve]) => ({ id: `c${nextId++}`, category, curve })),
  calendars: toCalendarDrafts(s.calendars),
  scheduleCalendar: s.scheduleCalendar,
  notificationEmail: { ...s.notificationEmail },
  homeLayout: s.homeLayout,
});

/** What a notification kind is about, in the tenant's words. */
function notificationKindName(kind: NotificationKind, L: ReturnType<typeof useLabels>): string {
  switch (kind) {
    case "mention":
      return "Mentions";
    case "task_assigned":
      return `New ${inSentence(L("task", "many"))}`;
    case "task_reminder":
      return `Overdue ${inSentence(L("task"))} reminders`;
    case "gst_lookup_done":
      return `GST details fetched for imported ${inSentence(L("party", "many"))}`;
    case "statutory_document_submitted":
      return `${L("statutory_document", "many")} to verify`;
    case "statutory_document_reviewed":
      return `${L("statutory_document", "many")} verified or rejected`;
    case "statutory_approved":
      return `${L("statutory_approval", "many")} granted`;
  }
}

/** Keys of the drafted calendars: saved ones keep theirs, new ones get one from their name. */
function calendarKeys(calendars: CalendarDraft[]): Map<string, string> {
  const taken = new Set(calendars.flatMap((c) => (c.key ? [c.key] : [])));
  return new Map(
    calendars.map((c) => {
      const key = c.key ?? keyFromLabel(c.name || "calendar", taken);
      taken.add(key);
      return [c.id, key];
    }),
  );
}

/** One setting's value from the draft, as the API takes it. */
function valueOf<K extends SettingKey>(draft: Draft, key: K): SettingsUpdateInput[K] {
  if ((NUMBER_KEYS as readonly string[]).includes(key)) {
    const text = draft[key as (typeof NUMBER_KEYS)[number]].trim();
    return (text === "" ? Number.NaN : Number(text)) as SettingsUpdateInput[K];
  }
  if (key === "varianceReasons" || key === "expenseCategories") return draft[key as "varianceReasons" | "expenseCategories"].map(({ key: k, label, active }) => (k ? { key: k, label: label.trim(), active } : { label: label.trim(), active })) as SettingsUpdateInput[K];
  if (key === "certificationReasons") {
    return draft.certificationReasons.map(({ key: k, label, active, needsComment }) => ({ ...(k ? { key: k } : {}), label: label.trim(), active, needsComment: Boolean(needsComment) })) as SettingsUpdateInput[K];
  }
  if (key === "costCurvesByCategory") return Object.fromEntries(draft.costCurvesByCategory.map((c) => [c.category.trim(), c.curve])) as SettingsUpdateInput[K];
  if (key === "calendars") {
    const keys = calendarKeys(draft.calendars);
    return draft.calendars.map((c) => ({
      key: keys.get(c.id)!,
      name: c.name.trim(),
      workdays: [...c.workdays].sort((a, b) => WEEKDAYS.indexOf(a) - WEEKDAYS.indexOf(b)),
      holidays: c.holidays.map((h) => ({ date: h.date, name: h.name.trim(), everyYear: h.everyYear })),
    })) as SettingsUpdateInput[K];
  }
  if (key === "scheduleCalendar") return (calendarKeys(draft.calendars).get(draft.scheduleCalendar) ?? draft.scheduleCalendar) as SettingsUpdateInput[K];
  return draft[key as "period" | "scheduleDateOrder" | "notificationEmail" | "homeLayout"] as SettingsUpdateInput[K];
}

/** What the server holds for this scope: the level above, and what is set here. */
export interface Snapshot {
  inherited: Settings;
  overrides: SettingsOverrides;
}

/**
 * The form values one setting takes from when it is set here, or follows the level above again: setting here starts
 * from what was saved here, if anything; following shows the inherited value.
 */
export function draftOnToggle({ inherited, overrides }: Snapshot, setHere: boolean): Draft {
  return toDraft(setHere ? { ...inherited, ...overrides } : inherited);
}

/** One setting as the server holds it: whether it is set here, and its value as the form would send it. */
function serverSide(snap: Snapshot, draft: Draft, key: SettingKey): string {
  return JSON.stringify([key in snap.overrides, valueOf(draft, key)]);
}

/** The saved value without the keys the server gave to rows that were sent without one. */
function withoutNewKeys(sent: unknown, saved: unknown): unknown {
  if (!Array.isArray(sent) || !Array.isArray(saved)) return saved;
  return saved.map((row: Record<string, unknown>, i) => {
    const mine = sent[i] as Record<string, unknown> | undefined;
    if (!mine || typeof mine !== "object" || "key" in mine) return row;
    const { key: _assigned, ...rest } = row;
    return rest;
  });
}

/**
 * Brings the form up to date with what the server now holds, keeping the edits in progress (ADR 0010).
 * A setting the person has not touched takes the new saved state. A touched one keeps the edit; when the saved
 * state under it changed too, and the edit is not already the same, it is reported as a clash.
 */
export function rebase(
  local: { own: Set<SettingKey>; draft: Draft; clashes: Set<SettingKey> },
  before: Snapshot,
  after: Snapshot,
): { own: Set<SettingKey>; draft: Draft; clashes: Set<SettingKey> } {
  const beforeDraft = toDraft({ ...before.inherited, ...before.overrides });
  const afterDraft = toDraft({ ...after.inherited, ...after.overrides });
  const own = new Set(local.own);
  const draft = { ...local.draft };
  const clashes = new Set(local.clashes);
  for (const key of Object.keys(afterDraft) as SettingKey[]) {
    const mine = JSON.stringify([local.own.has(key), local.own.has(key) ? valueOf(local.draft, key) : valueOf(beforeDraft, key)]);
    const was = serverSide(before, beforeDraft, key);
    const now = serverSide(after, afterDraft, key);
    const savedMine = local.own.has(key) && key in after.overrides && mine === JSON.stringify([true, withoutNewKeys(valueOf(local.draft, key), valueOf(afterDraft, key))]);
    if (mine === was || mine === now || savedMine) {
      // Untouched, or the saved state now matches the edit: follow the server.
      if (key in after.overrides) own.add(key);
      else own.delete(key);
      (draft as Record<SettingKey, unknown>)[key] = afterDraft[key];
      clashes.delete(key);
    } else if (was !== now) {
      clashes.add(key);
    }
  }
  return { own, draft, clashes };
}

/**
 * Settings form for one scope (ADR 0010). Each setting either follows the level above (the built-in default for
 * the company, the company setting for a project) or is set here. Saving sends only what changed: the settings set
 * here with a new value, and the ones that follow the level above again. So two people saving different settings at
 * the same time keep both changes. When the saved settings change while the form is open, untouched settings follow
 * them and edits in progress are kept (`rebase`).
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
  importLog,
}: {
  scope: "tenant" | "project";
  /** What applies where this scope sets nothing. */
  inherited: Settings;
  overrides: SettingsOverrides;
  canEdit: boolean;
  saving: boolean;
  onSave: (patch: SettingsPatchInput) => void;
  /** Extra line under the period settings, such as the next period's dates. */
  periodNote?: ReactNode;
  /** Item categories to suggest for cost loading curves. */
  categories?: string[];
  /** Link to the import log of this scope, in the Imports card's header. */
  importLog?: ReactNode;
}) {
  const L = useLabels();
  // Messages sit above the save bar, never over it.
  const saveBar = useToastClearance<HTMLDivElement>();
  const inheritLabel = scope === "tenant" ? "Built-in default" : `${L("tenant")} setting`;
  const [own, setOwn] = useState<Set<SettingKey>>(() => new Set(Object.keys(overrides) as SettingKey[]));
  const [draft, setDraft] = useState<Draft>(() => toDraft({ ...inherited, ...overrides }));
  /** Settings edited here whose saved value someone else changed meanwhile. */
  const [clashes, setClashes] = useState<Set<SettingKey>>(() => new Set());
  // The saved settings the form last caught up with. Fresh ones are folded in during render, before anything shows.
  const [base, setBase] = useState<Snapshot>({ inherited, overrides });
  if (base.inherited !== inherited || base.overrides !== overrides) {
    const after = { inherited, overrides };
    if (JSON.stringify(base) !== JSON.stringify(after)) {
      const next = rebase({ own, draft, clashes }, base, after);
      setOwn(next.own);
      setDraft(next.draft);
      setClashes(next.clashes);
    }
    setBase(after);
  }
  /** Drops the edit of one setting and shows what is saved. */
  const takeSaved = (key: SettingKey) => {
    const saved = toDraft({ ...inherited, ...overrides });
    setOwn((o) => {
      const n = new Set(o);
      if (key in overrides) n.add(key);
      else n.delete(key);
      return n;
    });
    setDraft((d) => ({ ...d, [key]: saved[key] }));
    setClashes((c) => new Set([...c].filter((k) => k !== key)));
  };

  const shown = (key: SettingKey) => own.has(key);
  const toggle = (key: SettingKey, setHere: boolean) => {
    setOwn((o) => {
      const n = new Set(o);
      if (setHere) n.add(key);
      else n.delete(key);
      return n;
    });
    const fresh = draftOnToggle({ inherited, overrides }, setHere);
    setDraft((d) => ({ ...d, [key]: fresh[key] }));
  };
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft((d) => ({ ...d, [key]: value }));

  const input: SettingsUpdateInput = useMemo(() => Object.fromEntries([...own].map((k) => [k, valueOf(draft, k)])), [own, draft]);
  const errors = useMemo(() => {
    // Check the result as a whole. New reasons get a placeholder key; the server assigns the real one.
    const reasons = (input.varianceReasons ?? inherited.varianceReasons).map((r, i) => ({ ...r, key: r.key ?? `new_${i}` }));
    const certificationReasons = (input.certificationReasons ?? inherited.certificationReasons).map((r, i) => ({ ...r, key: r.key ?? `new_${i}` }));
    const expenseCategories = (input.expenseCategories ?? inherited.expenseCategories).map((r, i) => ({ ...r, key: r.key ?? `new_${i}` }));
    const r = settingsSchema.safeParse({ ...inherited, ...input, varianceReasons: reasons, certificationReasons, expenseCategories });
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
  /** The saved overrides as the form would send them, to tell what the user changed. */
  const saved = useMemo(() => {
    const d = toDraft({ ...inherited, ...overrides });
    return new Map((Object.keys(overrides) as SettingKey[]).map((k) => [k, JSON.stringify(valueOf(d, k))]));
  }, [inherited, overrides]);
  const patch: SettingsPatchInput = useMemo(
    () => ({
      set: Object.fromEntries(Object.entries(input).filter(([k, v]) => saved.get(k as SettingKey) !== JSON.stringify(v))),
      reset: [...saved.keys()].filter((k) => !own.has(k)),
    }),
    [input, saved, own],
  );
  const dirty = Object.keys(patch.set).length > 0 || patch.reset.length > 0;
  const valid = Object.keys(errors).length === 0;

  const row = (key: SettingKey, label: string, description: string, control: ReactNode, inheritedText: string) => (
    <SettingRow
      key={key}
      label={label}
      description={description}
      // Shown on inherited rows too: a value set elsewhere can clash with one set here.
      error={errors[key]}
      clash={clashes.has(key)}
      onTakeSaved={() => takeSaved(key)}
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
        <CardHeader title={L("running_bill", "many")} subtitle={`Why the ${inSentence(L("customer"))} certified less than claimed on a bill line. Uncertified quantity is claimed again on the next bill.`} />
        <CardBody className="divide-y divide-line pt-0">
          {row(
            "certificationReasons",
            L("certification_reason", "many"),
            "Offered when recording a certification below the claim. Retire a reason to stop offering it; past bills keep it.",
            <ReasonsEditor name="Certification reason" reasons={draft.certificationReasons} withComment disabled={disabled("certificationReasons")} onChange={(v) => set("certificationReasons", v)} />,
            inherited.certificationReasons
              .filter((r) => r.active)
              .map((r) => r.label)
              .join(", "),
          )}
        </CardBody>
      </Card>

      <Card>
        <CardHeader title={L("expense", "many")} subtitle={`Costs with no ${inSentence(L("vendor_order"))} behind them.`} />
        <CardBody className="divide-y divide-line pt-0">
          {row(
            "expenseCategories",
            `${L("expense")} ${inSentence(L("category", "many"))}`,
            `Offered when recording an ${inSentence(L("expense"))}. "Other" is always offered and asks for a name. Retire a category to stop offering it; past ${inSentence(L("expense", "many"))} keep it.`,
            <ReasonsEditor
              name={L("category")}
              addLabel={`Add a ${inSentence(L("category"))}`}
              fixedKey={OTHER_EXPENSE_CATEGORY}
              reasons={draft.expenseCategories}
              disabled={disabled("expenseCategories")}
              onChange={(v) => set("expenseCategories", v)}
            />,
            otherCategoryLast(inherited.expenseCategories)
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
        <CardHeader
          title="Imports"
          subtitle="How text dates in imported files, such as Excel programmes, are read. Real Excel dates and dates such as 2026-10-21 are always read correctly."
          actions={importLog}
        />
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
        <CardHeader title={L("notification", "many")} subtitle="Every notification shows in the app. These also go by email, unless a person chooses otherwise for themselves." />
        <CardBody className="divide-y divide-line pt-0">
          {row(
            "notificationEmail",
            "By email",
            "Which notifications are also sent by email.",
            <div className="flex flex-wrap gap-x-5 gap-y-2">
              {NOTIFICATION_KINDS.map((k) => (
                <label key={k} className="flex cursor-pointer items-center gap-1.5 text-sm">
                  <input
                    type="checkbox"
                    className="size-4 accent-brand-600"
                    checked={draft.notificationEmail[k]}
                    disabled={disabled("notificationEmail")}
                    onChange={(e) => set("notificationEmail", { ...draft.notificationEmail, [k]: e.target.checked })}
                  />
                  {notificationKindName(k, L)}
                </label>
              ))}
            </div>,
            NOTIFICATION_KINDS.filter((k) => inherited.notificationEmail[k])
              .map((k) => notificationKindName(k, L))
              .join(", ") || "none",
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

      <Card>
        <CardHeader title="Working calendar" subtitle={`Schedule durations, lags and slack count working days. The forecast never puts work on a day off.`} />
        <CardBody className="divide-y divide-line pt-0">
          {row(
            "scheduleCalendar",
            "Calendar",
            scope === "tenant" ? `The calendar ${inSentence(L("project", "many"))} use unless they choose another.` : `The calendar this ${inSentence(L("project"))}'s schedule is calculated on.`,
            <Select aria-label="Calendar" className="w-64" disabled={disabled("scheduleCalendar")} value={draft.scheduleCalendar} onChange={(e) => set("scheduleCalendar", e.target.value)}>
              {draft.calendars.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name || "Unnamed calendar"}
                </option>
              ))}
            </Select>,
            inherited.calendars.find((c) => c.key === inherited.scheduleCalendar)?.name ?? inherited.scheduleCalendar,
          )}
          {scope === "tenant" &&
            row(
              "calendars",
              "Calendars",
              "Working weekdays and holidays. A yearly holiday falls on the same day every year; others only on their date.",
              <CalendarsEditor
                calendars={draft.calendars}
                chosen={draft.scheduleCalendar}
                disabled={disabled("calendars")}
                onChange={(v) => set("calendars", v)}
              />,
              inherited.calendars.map((c) => c.name).join(", "),
            )}
        </CardBody>
      </Card>

      {canEdit && (
        <div ref={saveBar} className="sticky bottom-0 -mx-8 flex items-center justify-end gap-3 border-t border-line bg-white/95 px-8 py-4 backdrop-blur">
          {!valid && <span className="mr-auto text-sm text-bad">Fix the settings marked in red.</span>}
          <Button
            disabled={!dirty || saving}
            onClick={() => {
              setOwn(new Set(Object.keys(overrides) as SettingKey[]));
              setDraft(toDraft({ ...inherited, ...overrides }));
              setClashes(new Set());
            }}
          >
            <RotateCcw className="size-4" /> Discard changes
          </Button>
          <Button variant="primary" disabled={!dirty || !valid} loading={saving} onClick={() => onSave(patch)}>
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
  clash,
  onTakeSaved,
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
  /** Someone else saved this setting while it was being edited here. */
  clash: boolean;
  onTakeSaved: () => void;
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
        {clash && (
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg bg-amber-50 px-3 py-2 text-[0.8125rem] text-amber-800">
            <span>Someone else saved this setting while you were editing it. Saving replaces their value with yours.</span>
            <button type="button" className="font-medium underline underline-offset-2 hover:text-amber-900" onClick={onTakeSaved}>
              Use the saved value
            </button>
          </div>
        )}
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

function ReasonsEditor({
  name = "Reason",
  reasons,
  withComment = false,
  addLabel = "Add a reason",
  fixedKey,
  disabled,
  onChange,
}: {
  /** Accessible name of each row, numbered. */
  name?: string;
  reasons: ReasonDraft[];
  /** Offer "Needs a comment" per reason. */
  withComment?: boolean;
  addLabel?: string;
  /** A built-in row that keeps its name and cannot be retired. */
  fixedKey?: string;
  disabled: boolean;
  onChange: (v: ReasonDraft[]) => void;
}) {
  const update = (id: string, patch: Partial<ReasonDraft>) => onChange(reasons.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  return (
    <div className={cn("space-y-2", disabled && "opacity-60")}>
      <ul className="space-y-2">
        {reasons.map((r, i) => (
          <li key={r.id} className="flex items-center gap-2">
            <Input aria-label={`${name} ${i + 1}`} value={r.label} maxLength={60} disabled={disabled || !r.active || (!!fixedKey && r.key === fixedKey)} onChange={(e) => update(r.id, { label: e.target.value })} className={cn("max-w-80", !r.active && "line-through")} />
            {withComment && (
              <label className="flex shrink-0 cursor-pointer items-center gap-1.5 text-sm text-muted">
                <input type="checkbox" className="size-4 accent-brand-600" checked={Boolean(r.needsComment)} disabled={disabled || !r.active} onChange={(e) => update(r.id, { needsComment: e.target.checked })} />
                Needs a comment
              </label>
            )}
            {!r.active && <Badge tone="neutral">Retired</Badge>}
            {!disabled &&
              !(fixedKey && r.key === fixedKey) &&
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
        <Button
          size="sm"
          onClick={() => {
            const added = { id: `r${nextId++}`, label: "", active: true, ...(withComment ? { needsComment: false } : {}) };
            // A new row goes above the built-in one, which stays last.
            const at = fixedKey ? reasons.findIndex((r) => r.key === fixedKey) : -1;
            onChange(at < 0 ? [...reasons, added] : [...reasons.slice(0, at), added, ...reasons.slice(at)]);
          }}
        >
          <Plus className="size-4" /> {addLabel}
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

function CalendarsEditor({ calendars, chosen, disabled, onChange }: { calendars: CalendarDraft[]; chosen: string; disabled: boolean; onChange: (v: CalendarDraft[]) => void }) {
  const update = (id: string, patch: Partial<CalendarDraft>) => onChange(calendars.map((c) => (c.id === id ? { ...c, ...patch } : c)));
  return (
    <div className={cn("space-y-3", disabled && "opacity-60")}>
      {calendars.map((c, ci) => {
        const setHoliday = (hid: string, patch: Partial<HolidayDraft>) => update(c.id, { holidays: c.holidays.map((h) => (h.id === hid ? { ...h, ...patch } : h)) });
        return (
          <div key={c.id} role="group" aria-label={`Calendar ${ci + 1}`} className="space-y-4 rounded-xl border border-line p-4">
            <div className="flex items-center gap-2">
              <Input aria-label="Calendar name" value={c.name} maxLength={60} disabled={disabled} onChange={(e) => update(c.id, { name: e.target.value })} className="max-w-72" />
              {c.id === chosen && <Badge tone="brand">In use</Badge>}
              {!disabled && calendars.length > 1 && c.id !== chosen && (
                <Button size="sm" variant="ghost" className="ml-auto" onClick={() => onChange(calendars.filter((x) => x.id !== c.id))} aria-label={`Remove ${c.name || "calendar"}`}>
                  <Trash2 className="size-4" /> Remove
                </Button>
              )}
            </div>
            <div>
              <p className="mb-2 text-[0.8125rem] text-muted">Working days</p>
              <div className="flex flex-wrap gap-1.5">
                {WEEKDAYS.map((d) => {
                  const on = c.workdays.includes(d);
                  return (
                    <button
                      key={d}
                      type="button"
                      disabled={disabled}
                      aria-pressed={on}
                      onClick={() => update(c.id, { workdays: on ? c.workdays.filter((x) => x !== d) : [...c.workdays, d] })}
                      className={cn(
                        "h-8 w-12 rounded-full border text-[0.8125rem] font-medium transition-colors",
                        on ? "border-brand-600 bg-brand-600 text-white" : "border-line bg-white text-ink hover:bg-slate-50",
                        disabled && "pointer-events-none",
                      )}
                    >
                      {weekdayName(d).slice(0, 3)}
                    </button>
                  );
                })}
              </div>
            </div>
            <div>
              <p className="mb-2 text-[0.8125rem] text-muted">Holidays</p>
              {c.holidays.length > 0 && (
                <ul className="mb-2 space-y-2">
                  {c.holidays.map((h, hi) => (
                    <li key={h.id} className="flex flex-wrap items-center gap-2">
                      <Input aria-label={`Holiday ${hi + 1} date`} type="date" value={h.date} disabled={disabled} onChange={(e) => setHoliday(h.id, { date: e.target.value })} className="w-44" />
                      <Input aria-label={`Holiday ${hi + 1} name`} value={h.name} maxLength={60} disabled={disabled} onChange={(e) => setHoliday(h.id, { name: e.target.value })} className="w-60" />
                      <label className="flex cursor-pointer items-center gap-2 text-[0.8125rem] text-muted">
                        <input type="checkbox" className="size-4 accent-brand-600" disabled={disabled} checked={h.everyYear} onChange={(e) => setHoliday(h.id, { everyYear: e.target.checked })} />
                        Every year
                      </label>
                      {!disabled && (
                        <Button size="sm" variant="ghost" onClick={() => update(c.id, { holidays: c.holidays.filter((x) => x.id !== h.id) })} aria-label={`Remove holiday ${hi + 1}`}>
                          Remove
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {!disabled && (
                <Button size="sm" onClick={() => update(c.id, { holidays: [...c.holidays, { id: `h${nextId++}`, date: "", name: "", everyYear: false }] })}>
                  <Plus className="size-4" /> Add a holiday
                </Button>
              )}
            </div>
          </div>
        );
      })}
      {!disabled && (
        <Button size="sm" onClick={() => onChange([...calendars, { id: `c${nextId++}`, name: "", workdays: ["mon", "tue", "wed", "thu", "fri", "sat"], holidays: [] }])}>
          <Plus className="size-4" /> Add a calendar
        </Button>
      )}
    </div>
  );
}
