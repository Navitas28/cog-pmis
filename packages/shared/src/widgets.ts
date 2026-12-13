/**
 * Home screen widgets as configuration (domain model 19, ADR 0023). The catalogue lists every widget a home screen
 * can show; a tenant's home layout (a setting) orders and hides them. Widgets that show sensitive money name the tag
 * a role needs, so a role without it never gets them (ADR 0019).
 */
import { z } from "zod";
import type { SensitivityTag } from "./sensitivity.js";

/** Home screens: the director's portfolio and the project manager's project overview. */
export const HOME_SCREENS = ["portfolio", "project"] as const;
export type HomeScreen = (typeof HOME_SCREENS)[number];

/**
 * Where a widget sits. On the portfolio: across the top (full), the wide main column or the side column. On the
 * project overview: the full width or half of it.
 */
export type WidgetArea = "full" | "main" | "side" | "half";

export interface WidgetDef {
  key: string;
  /** Name on the layout screen. Domain words are {label key} placeholders, filled by withLabels. */
  title: string;
  description: string;
  area: WidgetArea;
  /** The sensitivity tag a role needs to see the widget at all. */
  needs?: SensitivityTag;
}

export const WIDGETS = {
  portfolio: [
    { key: "summary", title: "Summary", description: "{project:many} by status, {contract} value, work done and net cash", area: "full" },
    { key: "map", title: "Map", description: "Every {project} on a map, by status", area: "main" },
    { key: "projects", title: "{project:many}", description: "Progress against the baseline plan, per {project}", area: "main" },
    { key: "cash_flow", title: "{cash_flow} vs budget", description: "Cash in and out of every {project} against the baseline, by month", area: "main", needs: "contract_money" },
    { key: "attention", title: "Needs attention", description: "Status, overdue {recovery_action:many}, {period:many} to close and AI variance", area: "side" },
    { key: "approvals", title: "{approval:many} waiting", description: "Requests waiting for your decision", area: "side" },
    { key: "cost_risk", title: "Cost overrun risk", description: "Cost to date against the budget cost of the work done, per {project}", area: "side", needs: "cost" },
    { key: "money", title: "Money position", description: "Billed, certified, received, paid and net cash, from {running_bill:many} and payments", area: "side", needs: "contract_money" },
    { key: "my_tasks", title: "My {task:many}", description: "{approval:many}, {recovery_action:many} and other work assigned to you", area: "side" },
  ],
  project: [
    { key: "setup", title: "{project} setup", description: "What the {project} still lacks, by area, with a link to fix each; hidden once nothing is missing", area: "full" },
    { key: "status", title: "{project} status", description: "Value, progress and projected finish", area: "full" },
    { key: "period", title: "This {period}", description: "{target} against achieved in the latest {period}", area: "half" },
    { key: "my_tasks", title: "My {task:many}", description: "Your open {task:many} on this {project}", area: "half" },
    { key: "milestones", title: "{milestone:many}", description: "Zero-length {activity:many}: planned, projected and actual dates", area: "half" },
    { key: "hindrances", title: "{hindrance:many}", description: "Open {recovery_action:many} for work behind {target} because of a {hindrance}", area: "half" },
    { key: "spatial", title: "Map or stack", description: "Progress by {location} on the map or the stack view", area: "full" },
    { key: "s_curve", title: "Physical S-curve", description: "Planned, {target} and achieved, cumulative", area: "full" },
    { key: "cash_flow", title: "{cash_flow}", description: "Baseline, actual and forecast cash", area: "full", needs: "contract_money" },
  ],
} as const satisfies Record<HomeScreen, readonly WidgetDef[]>;

export type WidgetKey<S extends HomeScreen = HomeScreen> = (typeof WIDGETS)[S][number]["key"];

/** One screen's layout: widget order (widgets left out follow in catalogue order) and the hidden ones. */
const screenLayout = (screen: HomeScreen) => {
  const keys = WIDGETS[screen].map((w) => w.key) as [string, ...string[]];
  const key = z.enum(keys, { error: `Unknown widget on the ${screen} home screen` });
  return z
    .object({ order: z.array(key).max(keys.length), hidden: z.array(key).max(keys.length) })
    .strict()
    .refine((l) => new Set(l.order).size === l.order.length, "Each widget can appear once in the order")
    .refine((l) => new Set(l.hidden).size === l.hidden.length, "Each widget can be hidden once");
};

/** Home layout of a tenant (a setting, ADR 0023). */
export const homeLayoutSchema = z.object({ portfolio: screenLayout("portfolio"), project: screenLayout("project") }).strict();
export type HomeLayout = z.infer<typeof homeLayoutSchema>;

export const DEFAULT_HOME_LAYOUT: HomeLayout = {
  portfolio: { order: WIDGETS.portfolio.map((w) => w.key), hidden: [] },
  project: { order: WIDGETS.project.map((w) => w.key), hidden: [] },
};

/**
 * The widgets a screen shows, in order: the layout's order, then catalogue widgets it does not name (new widgets
 * appear without a layout change), without hidden ones and without those needing a tag the role does not see.
 */
export function homeWidgets<S extends HomeScreen>(layout: HomeLayout, screen: S, visible: readonly SensitivityTag[]): WidgetKey<S>[] {
  const catalogue = WIDGETS[screen] as readonly WidgetDef[];
  const { order, hidden } = layout[screen];
  const keys = [...order, ...catalogue.map((w) => w.key).filter((k) => !order.includes(k))];
  return keys.filter((k) => {
    const def = catalogue.find((w) => w.key === k);
    return def && !hidden.includes(k) && (!def.needs || visible.includes(def.needs));
  }) as WidgetKey<S>[];
}

/** A widget's definition. */
export function widgetDef(screen: HomeScreen, key: string): WidgetDef | undefined {
  return (WIDGETS[screen] as readonly WidgetDef[]).find((w) => w.key === key);
}
