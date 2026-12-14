import type { DataGap, GapArea, GapRuleKey, WidgetKey } from "@pmis/shared";

/** A period on the S-curve's target line. Values are null for a role without contract money; the percent is not. */
export interface TargetPoint {
  periodId: string;
  start: string;
  end: string;
  status: "open" | "closed";
  targetValue: number | null;
  achievedBeforeValue: number | null;
  targetCumValue: number | null;
  targetPercent: number | null;
}

/** A zero-length activity with no linked work, with the schedule forecast's dates. */
export interface Milestone {
  id: string;
  wbs: string;
  name: string;
  owner: string | null;
  plannedDate: string | null;
  projectedDate: string | null;
  actualDate: string | null;
  status: "not_started" | "in_progress" | "done";
  delayDays: number | null;
  critical: boolean;
}

/** An open recovery action for an item behind target because of a hindrance. */
export interface Hindrance {
  periodId: string;
  periodStart: string;
  periodEnd: string;
  allocationId: string;
  itemCode: string;
  itemName: string;
  locationName: string;
  recoveryAction: string;
  task: { id: string; title: string; dueDate: string | null; overdue: boolean; assigneeName: string | null };
}

/**
 * The "Project setup" widget: open data gaps by the area where each is fixed, and the visible rules with nothing open.
 * A rule that does not apply to the project yet (the baseline's value while nothing carries value) is in neither and
 * not in the total, so a check only reads as passed when it is really true.
 */
export interface ProjectSetup {
  /** The visible rules that apply to the project now: open or passed. */
  total: number;
  /** The passed ones. */
  done: number;
  groups: { area: GapArea; gaps: DataGap[] }[];
  /** The rules with nothing open, with their passed text resolved ("The project has a baseline"). */
  passed: { rule: GapRuleKey; message: string }[];
}

/** GET /projects/:projectId/home: the project overview's widgets and what no other endpoint serves (ADR 0023). */
export interface ProjectHome {
  projectId: string;
  today: string;
  widgets: WidgetKey<"project">[];
  /** Null when the role cannot view the records or the layout hides the widget. */
  setup: ProjectSetup | null;
  targets: TargetPoint[] | null;
  milestones: Milestone[] | null;
  hindrances: Hindrance[] | null;
}
