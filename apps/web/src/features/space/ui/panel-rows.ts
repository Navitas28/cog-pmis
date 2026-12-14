import { decimal, type NodeSummary, type NodeSummaryActivity, resolveLabel } from "@pmis/shared";
import type { Labeler } from "@/features/project/progress-colors";
import { aiVarianceText, aiVarianceTone } from "@/lib/ai-variance";
import { formatDate, formatMoneyShort, formatPercent, formatQty } from "@/lib/format";
import type { SpaceColorSettings } from "../view-model/types";

export type PanelTone = "ok" | "warn" | "neutral";

/** What the signed-in role may see beside progress: a section it may not see says so instead of looking empty. */
export interface PanelAccess {
  boq: boolean;
  schedule: boolean;
  observations: boolean;
  /** Hindrances and their recovery actions (periods:view). */
  hindrances: boolean;
  /** The comment count (locations:view). */
  comments: boolean;
  /** Every open task on the node (tasks:view and locations:view); without it the count is the caller's own. */
  allTasks: boolean;
}

export interface PanelOptions {
  access: PanelAccess;
  settings: SpaceColorSettings;
  /** The label of the site team ("Site"), for "Site 6.0 pts below AI". */
  siteLabel: string;
  /** Names a label key ("on_plan"): `useLabels()` in the panel, so a company's own words show. */
  label?: Labeler;
}

export interface PanelFigure {
  /** 0-100, null when there is nothing to measure. */
  percent: number | null;
  text: string;
}

/** A section's state: rows to show, nothing to show, or not shown to this role. */
export type SectionState = "ready" | "empty" | "hidden";

export interface BoqRow {
  id: string;
  code: string;
  name: string;
  unit: string | null;
  /** Layer key (roads), resolved to its label by the panel. */
  layer: string | null;
  /** The location the work is allocated to, when it is below the node; null on the node itself. */
  location: string | null;
  allocated: string;
  done: string;
  /** What is still to do, never below zero. */
  left: string;
  /** Work done past the allocated quantity; null when within it. */
  overrun: string | null;
  percent: number | null;
  /** Null when the role does not see contract money. */
  amount: string | null;
}

export interface ActivityRow {
  id: string;
  code: string;
  name: string;
  /** The activity's status key; the panel names and colours it. */
  status: NodeSummaryActivity["status"];
  /** Actual dates once known, else planned. */
  start: string;
  finish: string;
  projectedFinish: string;
  /** Working days it can slip; null once done. */
  slack: string | null;
  /** Against the baseline finish, as on the schedule screen; null without a baseline. */
  delay: { text: string; tone: PanelTone } | null;
  critical: boolean;
}

export interface ObservationRow {
  id: string;
  /** The day the frame was captured. */
  when: string;
  work: string;
  estimate: string;
  confidence: string;
  note: string | null;
}

/** An open recovery action for work behind target because of a hindrance. */
export interface ActionRow {
  id: string;
  title: string;
  work: string;
  due: string | null;
  overdue: boolean;
}

export interface PanelView {
  figures: {
    reported: PanelFigure;
    planned: PanelFigure;
    /** Reported minus planned, in points; null without both. */
    variance: { points: number; text: string; tone: PanelTone } | null;
    /** The latest AI estimate, and where reported progress stands against it; null without one. */
    ai: { percent: number; text: string; note: string; tone: PanelTone } | null;
  };
  /** The node's value, achieved and planned; null when the role does not see contract money. */
  money: { value: string; achieved: string; planned: string; left: string } | null;
  boq: { state: SectionState; rows: BoqRow[]; showAmount: boolean; totalAmount: string | null };
  /** `critical`: how many of the activities are on the critical path. */
  schedule: { state: SectionState; rows: ActivityRow[]; critical: number };
  /** `openCount`: open observations in the subtree; `rows`: the latest few. */
  photon: { state: SectionState; openCount: number; rows: ObservationRow[] };
  /** `mineOnly`: the open task count is the caller's own. `comments`: null when the role does not see the count. */
  tasks: { openTasks: number; mineOnly: boolean; comments: number | null; actionsState: SectionState; actions: ActionRow[] };
}

/**
 * The panel of one node as display rows: the big figures, BOQ, schedule, Photon and task sections with their empty or
 * hidden states, and money only when the role sees it. The same colour rules as the stack view and the schedule screen:
 * behind plan by more than the company's delayed threshold is amber, late work is amber, early work green.
 */
export function panelRows(summary: NodeSummary, { access, settings, siteLabel, label = (key) => resolveLabel(key) }: PanelOptions): PanelView {
  const p = summary.progress;
  const o = summary.observations;
  const points = varianceOf(p.percent, p.plannedPercent);
  return {
    figures: {
      reported: figure(p.percent),
      planned: figure(p.plannedPercent),
      variance:
        points === null
          ? null
          : { points, text: points === 0 ? label("on_plan") : `${signedPoints(points)} pts`, tone: varianceTone(points, settings.statusDelayedPts) },
      ai: p.ai && {
        percent: p.ai.percent,
        text: formatPercent(p.ai.percent),
        note: aiVarianceText(p.ai.variance, siteLabel),
        tone: aiVarianceTone(p.ai.variance, settings),
      },
    },
    money:
      p.value !== null && p.achievedValue !== null && p.plannedValue !== null
        ? {
            value: formatMoneyShort(p.value),
            achieved: formatMoneyShort(p.achievedValue),
            planned: formatMoneyShort(p.plannedValue),
            left: formatMoneyShort(nonNegative(decimal.sub(p.value, p.achievedValue))),
          }
        : null,
    boq: boqSection(summary, access.boq),
    schedule: {
      state: stateOf(access.schedule, summary.activities.length),
      rows: summary.activities.map(activityRow),
      critical: summary.activities.filter((a) => a.critical).length,
    },
    photon: {
      state: stateOf(access.observations, o.open + o.latest.length),
      openCount: o.open,
      rows: o.latest.map((r) => ({
        id: r.id,
        when: formatDate(r.capturedAt),
        work: r.workName,
        estimate: formatPercent(r.estimatedPercent, 0),
        confidence: formatPercent(r.confidence * 100, 0),
        note: r.note,
      })),
    },
    tasks: {
      actionsState: stateOf(access.hindrances, summary.hindrances.length),
      openTasks: summary.counts.openTasks,
      mineOnly: !access.allTasks,
      comments: access.comments ? summary.counts.comments : null,
      actions: summary.hindrances.map((h) => ({
        id: h.id,
        title: h.title,
        work: `${h.itemCode} ${h.itemName}`,
        due: h.dueDate && formatDate(h.dueDate),
        overdue: h.overdue,
      })),
    },
  };
}

const figure = (percent: number | null): PanelFigure => ({ percent, text: formatPercent(percent) });
/** A decimal string, or zero when it is below zero. */
const nonNegative = (v: string) => (decimal.cmp(v, "0") < 0 ? "0" : v);
const stateOf = (allowed: boolean, count: number): SectionState => (!allowed ? "hidden" : count ? "ready" : "empty");

/** Reported minus planned in points, to one decimal; null without both. Shared by the panel, the table and the slider. */
export function varianceOf(percent: number | null, plannedPercent: number | null): number | null {
  return percent !== null && plannedPercent !== null ? Math.round((percent - plannedPercent) * 10) / 10 : null;
}

/**
 * Tone of a variance, as on the stack view: amber past the company's delayed threshold behind plan, green on or ahead
 * of plan, plain in between.
 */
export function varianceTone(points: number, delayedPts: number): PanelTone {
  return points < -delayedPts - 1e-9 ? "warn" : points >= 0 ? "ok" : "neutral";
}

/** Points with a sign and one decimal: "+3.0", "-12.4", "0.0". */
export function signedPoints(points: number): string {
  return `${points > 0 ? "+" : points < 0 ? "-" : ""}${Math.abs(points).toFixed(1)}`;
}

function boqSection(summary: NodeSummary, allowed: boolean): PanelView["boq"] {
  const rows: BoqRow[] = summary.allocations.map((a) => ({
    id: a.id,
    code: a.itemCode,
    name: a.itemName,
    unit: a.unit,
    layer: a.layer,
    location: a.locationId === summary.node.id ? null : a.locationName,
    allocated: formatQty(a.allocatedQuantity),
    done: formatQty(a.doneQuantity),
    left: formatQty(nonNegative(a.leftQuantity)),
    overrun: decimal.cmp(a.leftQuantity, "0") < 0 ? formatQty(decimal.neg(a.leftQuantity)) : null,
    percent: a.percent,
    amount: a.amount === null ? null : formatMoneyShort(a.amount),
  }));
  const showAmount = summary.allocations.some((a) => a.amount !== null);
  const total = decimal.sum(summary.allocations.flatMap((a) => (a.amount === null ? [] : [a.amount])));
  return { state: stateOf(allowed, rows.length), rows, showAmount, totalAmount: showAmount ? formatMoneyShort(total) : null };
}

const days = (n: number) => `${n} ${n === 1 ? "day" : "days"}`;

function activityRow(a: NodeSummaryActivity): ActivityRow {
  const d = a.delayDays;
  return {
    id: a.id,
    code: a.code,
    name: a.name,
    status: a.status,
    start: formatDate(a.actualStart ?? a.plannedStart),
    finish: formatDate(a.actualFinish ?? a.plannedFinish),
    projectedFinish: formatDate(a.projectedFinish),
    slack: a.slackDays === null ? null : days(a.slackDays),
    delay:
      d === null
        ? null
        : d > 0
          ? { text: `${days(d)} late`, tone: "warn" }
          : d < 0
            ? { text: `${days(-d)} early`, tone: "ok" }
            : { text: "On time", tone: "neutral" },
    critical: a.critical,
  };
}
