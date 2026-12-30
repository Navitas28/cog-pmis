/**
 * Tenant and project settings (ADR 0010). One typed model: built-in defaults, overridden per tenant, overridden
 * per project. Each top-level setting is replaced whole by an override, never merged field by field.
 */
import { z } from "zod";
import { NOTIFICATION_EMAIL_DEFAULTS, notificationEmailSetting } from "./collaboration.js";
import { categoryKey, COST_CURVES } from "./cost-curves.js";
import { DEFAULT_HOME_LAYOUT, homeLayoutSchema } from "./widgets.js";

export const WEEKDAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
export type Weekday = (typeof WEEKDAYS)[number];

/** How text dates such as 03/04/2026 are read in imports (schedules above all). ISO dates (2026-04-03) are always year first. */
export const DATE_ORDERS = ["day_first", "month_first"] as const;
export type DateOrder = (typeof DATE_ORDERS)[number];

/** Close day of a monthly period: a day of the month (1 to 28), the last day, or the last given weekday ("last_fri"). */
export const MONTH_CLOSE_DAYS = [
  ...Array.from({ length: 28 }, (_, i) => i + 1),
  "last",
  ...WEEKDAYS.map((d) => `last_${d}` as const),
] as const;
export type MonthCloseDay = (typeof MONTH_CLOSE_DAYS)[number];

const monthCloseDay = z.union([z.number().int().min(1, "Choose a day from 1 to 28").max(28, "Choose a day from 1 to 28"), z.literal("last"), z.enum(WEEKDAYS.map((d) => `last_${d}` as const))]);

/** Period kind and the day each period ends on. A new rule applies from the next period opened; periods already opened keep their dates. */
export const periodRule = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("month"), closeDay: monthCloseDay }),
  z.object({ kind: z.literal("week"), closeDay: z.enum(WEEKDAYS) }),
]);
export type PeriodRule = z.infer<typeof periodRule>;

const reasonKey = z.string().regex(/^[a-z][a-z0-9_]{0,39}$/, "Reason keys use lower case letters, digits and underscores");

/** A variance reason. The key is fixed once created and stored on reviews; the label can change. Retired reasons stay so past reviews keep their label. */
export const varianceReasonDef = z.object({
  key: reasonKey,
  label: z.string().trim().min(1, "Give the reason a name").max(60),
  active: z.boolean(),
});
export type VarianceReasonDef = z.infer<typeof varianceReasonDef>;

/**
 * Key of the built-in variance reason for work held up by something outside the team's control. Recovery actions of
 * items behind target for this reason are the project's hindrances (domain model 19). Its label can change; the key
 * cannot.
 */
export const HINDRANCE_REASON = "hindrance";

/** A category of an expense with no vendor order behind it. Same rules as variance reasons. */
export const expenseCategoryDef = varianceReasonDef.extend({ label: z.string().trim().min(1, "Give the category a name").max(60) });
export type ExpenseCategoryDef = z.infer<typeof expenseCategoryDef>;

/** Key of the built-in category under which the person names the cost themselves. Always offered, last and under its own name. */
export const OTHER_EXPENSE_CATEGORY = "other";
const OTHER_EXPENSE_CATEGORY_LABEL = "Other";

/** Why a customer certified less than claimed on a bill line (ADR 0013). Same rules as variance reasons; some need a comment. */
export const certificationReasonDef = varianceReasonDef.extend({ needsComment: z.boolean() });
export type CertificationReasonDef = z.infer<typeof certificationReasonDef>;

const calendarKey = z.string().regex(/^[a-z][a-z0-9_]{0,39}$/, "Calendar keys use lower case letters, digits and underscores");
const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date such as 2027-01-26")
  .refine((d) => !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().startsWith(d), "Not a real date");

/** A day off in a working calendar. A yearly holiday falls on the same day and month every year; otherwise only on its date. */
export const holidayDef = z.object({
  date: isoDate,
  name: z.string().trim().min(1, "Give the holiday a name").max(60),
  everyYear: z.boolean(),
});
export type HolidayDef = z.infer<typeof holidayDef>;

/** A working calendar for the schedule calculation (ADR 0014): the working weekdays and the holidays. The key is fixed once created. */
export const calendarDef = z.object({
  key: calendarKey,
  name: z.string().trim().min(1, "Give the calendar a name").max(60),
  workdays: z
    .array(z.enum(WEEKDAYS))
    .min(1, "A calendar needs at least one working day")
    .refine((d) => new Set(d).size === d.length, "Each weekday can appear once"),
  holidays: z.array(holidayDef).max(200),
});
export type CalendarDef = z.infer<typeof calendarDef>;

/** Whether two working calendars have the same working days and the same holidays (whatever their names). */
export function sameWorkingCalendar(a: Pick<CalendarDef, "workdays" | "holidays">, b: Pick<CalendarDef, "workdays" | "holidays">): boolean {
  const days = (c: Pick<CalendarDef, "workdays">) => [...c.workdays].sort().join();
  const offs = (c: Pick<CalendarDef, "holidays">) => c.holidays.map((h) => `${h.date}${h.everyYear}`).sort().join();
  return days(a) === days(b) && offs(a) === offs(b);
}

const pts = (what: string) => z.number().min(0, `${what} cannot be negative`).max(100, `${what} can be at most 100`);
const confidence = z
  .number()
  .min(0, "Confidence is from 0 to 1")
  .max(1, "Confidence is from 0 to 1")
  .refine((n) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-9, "Use at most two decimals");

const settingsFields = z.object({
  /** Reported minus AI estimate, in percentage points, from which work is flagged for a look (domain model 12.4). */
  aiVarianceThresholdPts: pts("The AI variance threshold").refine((n) => n > 0, "The AI variance threshold must be more than 0"),
  /** Observations at or above this confidence show directly as AI estimate; below go to the review queue. */
  aiConfidenceThreshold: confidence,
  period: periodRule,
  /** An item is behind when it achieved less than its target by more than this share of the target, in percent. */
  periodBehindThresholdPct: pts("The behind-target threshold"),
  /** Achieved trailing planned progress to date by more than this many points is delayed; by more than the critical one, critical. */
  statusDelayedPts: pts("The delayed threshold"),
  statusCriticalPts: pts("The critical threshold"),
  varianceReasons: z
    .array(varianceReasonDef)
    .min(1, "Keep at least one variance reason")
    .max(50)
    .refine((list) => new Set(list.map((r) => r.key)).size === list.length, "Each variance reason key can appear once")
    .refine((list) => new Set(list.map((r) => r.label.trim().toLowerCase())).size === list.length, "Two variance reasons have the same name")
    .refine((list) => list.some((r) => r.active), "Keep at least one variance reason in use"),
  /** Categories offered when recording an expense. "Other" is always one of them. */
  expenseCategories: z
    .array(expenseCategoryDef)
    .max(50)
    .refine((list) => new Set(list.map((r) => r.key)).size === list.length, "Each category key can appear once")
    .refine((list) => new Set(list.map((r) => r.label.trim().toLowerCase())).size === list.length, "Two categories have the same name")
    .refine((list) => list.some((r) => r.key === OTHER_EXPENSE_CATEGORY && r.active), "Keep the Other category in use")
    .refine((list) => list.every((r) => r.key !== OTHER_EXPENSE_CATEGORY || r.label === OTHER_EXPENSE_CATEGORY_LABEL), "The Other category cannot be renamed"),
  scheduleDateOrder: z.enum(DATE_ORDERS),
  /** Reasons a running bill line may be certified below its claim (product owner, backlog C3). */
  certificationReasons: z
    .array(certificationReasonDef)
    .min(1, "Keep at least one certification reason")
    .max(50)
    .refine((list) => new Set(list.map((r) => r.key)).size === list.length, "Each certification reason key can appear once")
    .refine((list) => new Set(list.map((r) => r.label.trim().toLowerCase())).size === list.length, "Two certification reasons have the same name")
    .refine((list) => list.some((r) => r.active), "Keep at least one certification reason in use"),
  /**
   * Cost loading curve per BOQ item category (matched ignoring case), for activities without a curve of their own.
   * Read when a baseline is frozen; frozen baselines keep the curves they were frozen with (ADR 0005).
   */
  costCurvesByCategory: z
    .record(z.string().trim().min(1, "Name the item category").max(100), z.enum(COST_CURVES))
    .refine((r) => Object.keys(r).length <= 100, "At most 100 category curves")
    .refine((r) => new Set(Object.keys(r).map(categoryKey)).size === Object.keys(r).length, "Each item category can have one curve"),
  /** Working calendars of the tenant. Schedule durations, lags and slack count working days of the project's calendar. */
  calendars: z
    .array(calendarDef)
    .min(1, "Keep at least one calendar")
    .max(20)
    .refine((list) => new Set(list.map((c) => c.key)).size === list.length, "Each calendar key can appear once")
    .refine((list) => new Set(list.map((c) => c.name.trim().toLowerCase())).size === list.length, "Two calendars have the same name"),
  /** The calendar the schedule calculation uses: a key from the calendar list. */
  scheduleCalendar: calendarKey,
  /**
   * Which notifications also go by email, per kind (ADR 0022). In-app notifications always go. Each person can choose
   * otherwise for themselves (notification preferences); this is what applies when they have not.
   */
  notificationEmail: notificationEmailSetting,
  /** Order and hidden widgets of the home screens (ADR 0023). A company setting; projects cannot override it. */
  homeLayout: homeLayoutSchema,
});

/** Effective settings: every field present and consistent. */
export const settingsSchema = settingsFields
  .refine((s) => s.statusCriticalPts > s.statusDelayedPts, {
    message: "The critical threshold must be more than the delayed threshold",
    path: ["statusCriticalPts"],
  })
  .refine((s) => s.calendars.some((c) => c.key === s.scheduleCalendar), {
    message: "Choose a calendar from the calendar list",
    path: ["scheduleCalendar"],
  });
export type Settings = z.infer<typeof settingsSchema>;
export type SettingKey = keyof Settings;
export const SETTING_KEYS = Object.keys(settingsFields.shape) as SettingKey[];

/** Overrides stored on a tenant or a project: any subset of the settings, each field replaced whole. */
export const settingsOverrides = settingsFields.partial().strict();
export type SettingsOverrides = z.infer<typeof settingsOverrides>;

/**
 * What a settings screen sends: the full set of overrides for one tenant or project (a field left out is not
 * overridden there). New variance reasons come without a key; the server assigns one from the label.
 */
export const settingsUpdateInput = settingsFields
  .extend({
    varianceReasons: z.array(varianceReasonDef.extend({ key: reasonKey.optional() })).max(50),
    certificationReasons: z.array(certificationReasonDef.extend({ key: reasonKey.optional() })).max(50),
    expenseCategories: z.array(expenseCategoryDef.extend({ key: reasonKey.optional() })).max(50),
  })
  .partial()
  .strict();
export type SettingsUpdateInput = z.infer<typeof settingsUpdateInput>;

/**
 * A change to some settings of one tenant or project (ADR 0010): `set` overrides the fields it names, `reset` makes
 * the fields it names follow the level above again, and every other override stays as it is. Settings screens send
 * this, so two people changing different settings at the same time keep both changes.
 */
export const settingsPatchInput = z
  .object({
    set: settingsUpdateInput.default({}),
    reset: z.array(z.enum(SETTING_KEYS as [SettingKey, ...SettingKey[]])).default([]),
  })
  .strict()
  .superRefine((p, ctx) => {
    const both = p.reset.filter((k) => k in p.set);
    if (both.length) ctx.addIssue({ code: "custom", path: ["reset"], message: `Set or reset a setting, not both: ${both.join(", ")}` });
  });
export type SettingsPatchInput = z.infer<typeof settingsPatchInput>;

/** The overrides after a patch, before validation: reset fields removed, set fields replaced. */
export function applySettingsPatch(overrides: SettingsOverrides, patch: SettingsPatchInput): SettingsUpdateInput {
  const out: SettingsUpdateInput = { ...overrides };
  for (const k of patch.reset) delete out[k];
  return { ...out, ...patch.set };
}

/** Built-in defaults, used where neither the tenant nor the project sets a value. */
export const DEFAULT_SETTINGS: Settings = {
  aiVarianceThresholdPts: 10,
  aiConfidenceThreshold: 0.75,
  period: { kind: "month", closeDay: "last" },
  periodBehindThresholdPct: 10,
  statusDelayedPts: 5,
  statusCriticalPts: 15,
  varianceReasons: [
    { key: "hindrance", label: "Hindrance", active: true },
    { key: "material", label: "Material", active: true },
    { key: "labour", label: "Labour", active: true },
    { key: "design", label: "Design", active: true },
    { key: "customer_hold", label: "Customer", active: true },
  ],
  expenseCategories: [
    { key: "site", label: "Site", active: true },
    { key: "travel", label: "Travel", active: true },
    { key: "transport", label: "Transport", active: true },
    { key: "labour", label: "Labour", active: true },
    { key: "tools", label: "Tools", active: true },
    { key: "fooding", label: "Fooding", active: true },
    { key: "petrol", label: "Petrol", active: true },
    { key: "diesel", label: "Diesel", active: true },
    { key: "miscellaneous", label: "Miscellaneous", active: true },
    { key: "purchase", label: "Purchase", active: true },
    { key: "fare", label: "Fare", active: true },
    { key: OTHER_EXPENSE_CATEGORY, label: OTHER_EXPENSE_CATEGORY_LABEL, active: true },
  ],
  scheduleDateOrder: "day_first",
  certificationReasons: [
    { key: "not_jointly_measured", label: "Not jointly measured", active: true, needsComment: false },
    { key: "quality_rework", label: "Quality issue or rework", active: true, needsComment: false },
    { key: "exceeds_approved_quantity", label: "Exceeds approved quantity", active: true, needsComment: false },
    { key: "rate_dispute", label: "Rate under dispute", active: true, needsComment: false },
    { key: "documents_pending", label: "Documents pending", active: true, needsComment: false },
    { key: "other", label: "Other", active: true, needsComment: true },
  ],
  costCurvesByCategory: {},
  calendars: [
    {
      key: "six_day_week",
      name: "Six-day week",
      workdays: ["mon", "tue", "wed", "thu", "fri", "sat"],
      holidays: [
        { date: "2026-01-26", name: "Republic Day", everyYear: true },
        { date: "2026-08-15", name: "Independence Day", everyYear: true },
        { date: "2026-10-02", name: "Gandhi Jayanti", everyYear: true },
      ],
    },
  ],
  scheduleCalendar: "six_day_week",
  notificationEmail: { ...NOTIFICATION_EMAIL_DEFAULTS },
  homeLayout: DEFAULT_HOME_LAYOUT,
};

/** The calendar a project's schedule is calculated on. */
export function scheduleCalendarOf(settings: Pick<Settings, "calendars" | "scheduleCalendar">): CalendarDef {
  return settings.calendars.find((c) => c.key === settings.scheduleCalendar) ?? settings.calendars[0]!;
}

/** Defaults, then tenant overrides, then project overrides. Throws when the result is inconsistent. */
export function resolveSettings(tenant: SettingsOverrides = {}, project: SettingsOverrides = {}): Settings {
  return settingsSchema.parse({ ...DEFAULT_SETTINGS, ...tenant, ...project });
}

/**
 * Reported minus AI estimate, in points, is flagged when it reaches the threshold in either direction: above means
 * possible over-reporting, below means stale site updates (domain model 12.4). Half the threshold is a warning.
 */
export function aiVarianceLevel(variance: number, settings: Pick<Settings, "aiVarianceThresholdPts">): "flag" | "warn" | "ok" {
  const v = Math.abs(variance);
  const t = settings.aiVarianceThresholdPts;
  return v >= t - 1e-9 ? "flag" : v >= t / 2 - 1e-9 ? "warn" : "ok";
}

/** Label of a variance reason key, including retired reasons; unknown keys read as words ("customer_hold" -> "Customer hold"). */
export function varianceReasonLabel(settings: Pick<Settings, "varianceReasons">, key: string): string {
  const found = settings.varianceReasons.find((r) => r.key === key);
  if (found) return found.label;
  const words = key.replace(/_/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Label of a certification reason key, including retired reasons. */
export function certificationReasonLabel(settings: Pick<Settings, "certificationReasons">, key: string): string {
  return settings.certificationReasons.find((r) => r.key === key)?.label ?? varianceReasonLabel({ varianceReasons: [] }, key);
}

/** The categories in the order they are offered: "Other" last, however late another was added. */
export function otherCategoryLast<T extends { key?: string }>(list: T[]): T[] {
  return [...list].sort((a, b) => Number(a.key === OTHER_EXPENSE_CATEGORY) - Number(b.key === OTHER_EXPENSE_CATEGORY));
}

/** What an expense's category reads as: the name typed for "Other", else the label from the list (retired ones too). */
export function expenseCategoryLabel(settings: Pick<Settings, "expenseCategories">, key: string, customName?: string | null): string {
  if (key === OTHER_EXPENSE_CATEGORY && customName) return customName;
  return settings.expenseCategories.find((c) => c.key === key)?.label ?? varianceReasonLabel({ varianceReasons: [] }, key);
}

/** A stable key for a new variance reason or calendar, from its label, not clashing with existing keys. */
export function keyFromLabel(label: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  const base = (label.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").replace(/^(?=\d)/, "r_") || "reason").slice(0, 36);
  if (!used.has(base)) return base;
  for (let i = 2; ; i++) if (!used.has(`${base}_${i}`)) return `${base}_${i}`;
}
