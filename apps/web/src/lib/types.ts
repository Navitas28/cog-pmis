import type { Access, ApprovalRequestStatus, ModuleKey, ApprovalStepDef, ApprovalStepStatus, AttentionKind, CostCurve, ForecastBasis, GapRuleKey, HealthReason, MediaSummary, PeriodRule, Permissions, ProjectHealth, RangeAction, RoleKey, SensitivityTag, Settings, Side, SettingsOverrides, TaskManager, TaskStatus, VarianceReasonDef } from "@pmis/shared";
import type { FeatureCollection, Geometry, LineString } from "geojson";

export interface Me {
  identity: { id: string; name: string; email: string } | null;
  tenant: {
    id: string;
    code: string;
    name: string;
    labelOverrides: Record<string, { one?: string; many?: string; short?: string }>;
    demo: boolean;
    /** A test company (ADR 0028): its users see the help module. Set only from the command line. */
    test: boolean;
  } | null;
  role: RoleKey;
  /** What the role allows (ADR 0019). Use useAccess() rather than reading it directly. */
  access: Access;
}

export interface ProjectSummary {
  id: string;
  code: string;
  name: string;
  vertical: "building" | "road";
  city: string | null;
  status: string;
  startDate: string | null;
  endDate: string | null;
  customerName: string | null;
  groupName: string | null;
  locationCount: number;
  boqValue: string;
  allocatedValue: string;
  achievedValue: string;
  progressPercent: number;
  /** [lon, lat] for map pins: a point on the site, else the middle of the alignment. */
  position: [number, number] | null;
}

export interface Project {
  id: string;
  code: string;
  name: string;
  vertical: "building" | "road";
  city: string | null;
  /** "archived" once its project import was reverted (domain model 20.5); ProjectGate shows that instead of its screens. */
  status: string;
  startDate: string | null;
  endDate: string | null;
  /** The party of the upstream contract, the one running bills go to; null until set. */
  customerPartyId: string | null;
  labelOverrides: Record<string, { one?: string; many?: string; short?: string }>;
  /** Effective settings: tenant defaults with this project's overrides (ADR 0010). */
  settings: Settings;
}

export interface LocationRow {
  id: string;
  parentId: string | null;
  nodeType: string;
  code: string;
  name: string;
  sort: number;
  depth: number;
  fromChainage: string | null;
  toChainage: string | null;
  side: string | null;
  allocationCount: number;
  /** The gap rules that count this location (ADR 0026), for the fix-link filter. */
  gaps: GapRuleKey[];
}

export interface BoqRow {
  id: string;
  parentId: string | null;
  code: string;
  name: string;
  description: string | null;
  category: string | null;
  unit: string | null;
  depth: number;
  isLeaf: boolean;
  status: string;
  /** Current quantity and rate: original plus approved variations. */
  quantity: string | null;
  rate: string | null;
  originalQuantity: string | null;
  originalRate: string | null;
  nonTendered: boolean;
  /** Net quantity change waiting on submitted variations. */
  pendingQuantity: string;
  amount: string;
  budgetQuantity: string | null;
  budgetRate: string | null;
  budgetAmount: string;
  allocatedQuantity: string;
  doneQuantity: string;
  doneAmount: string;
  allocationCount: number;
  /** The gap rules about items that count this one and that the role sees (ADR 0026), for the fix-link filter. */
  gaps: GapRuleKey[];
}

export interface AllocationRow {
  id: string;
  boqItemId: string;
  locationNodeId: string;
  quantity: string;
  fromChainage: string | null;
  toChainage: string | null;
  side: string | null;
  layer: string | null;
  locationCode: string;
  locationName: string;
  nodeType: string;
  itemCode: string;
  itemName: string;
  unit: string | null;
  rate: string | null;
  category: string | null;
  doneQuantity: string;
}

export interface ActivityRow {
  id: string;
  parentId: string | null;
  /** The business key imports match by (for a Primavera P6 WBS summary its stable key, "WBS:5001"). */
  wbs: string;
  /** The code people see: the WBS, or a P6 WBS summary's WBS code ("TWR-01.SUB"). */
  code: string;
  name: string;
  depth: number;
  isSummary: boolean;
  plannedStart: string | null;
  plannedFinish: string | null;
  baselineStart: string | null;
  baselineFinish: string | null;
  /** From progress on linked work (ADR 0014). */
  actualStart: string | null;
  actualFinish: string | null;
  status: ActivityStatus;
  projectedStart: string | null;
  projectedFinish: string | null;
  /** Working days the activity can slip without moving the projected finish. Null once done. */
  slackDays: number | null;
  critical: boolean;
  /** Calendar days the projected finish is after the baseline finish. */
  delayDays: number | null;
  owner: string | null;
  predecessors: string[];
  linkCount: number;
  /** Curve for the next baseline; null follows the item category's curve. */
  costCurve: CostCurve | null;
  value: string;
  plannedPercent: number | null;
  /** What plannedPercent weighs: linked value, or the share of the activity's dates gone by when it has no value. */
  plannedBasis: "value" | "time" | null;
  /** The code of the predecessor whose link pushed this work past its plan; null when none did. */
  pushedBy: string | null;
  donePercent: number | null;
  /** The gap rules that count this activity (ADR 0026), for the fix-link filter. */
  gaps: GapRuleKey[];
  /** From the schedule file (ADR 0025): the P6 Activity ID, the task's id in the file, its activity codes (by code type, the value's code) and UDFs. */
  sourceActivityId: string | null;
  externalId: string | null;
  sourceFields: { codes: Record<string, string>; udfs: Record<string, string | number | boolean | null>; wbsCode?: string } | null;
  /** The location and BOQ items it is meant for, as imported; pending linked work while they have no allocation. */
  linkLocation: string | null;
  linkItems: string | null;
}

/** An activity's links with their weights, its curve, and where else each allocation of the project is linked. */
export interface ActivityLinks {
  allocationIds: string[];
  costCurve: CostCurve | null;
  links: { allocationId: string; weight: number }[];
  elsewhere: Record<string, { activities: number; weight: number }>;
}

export type ActivityStatus = "not_started" | "in_progress" | "done";

/** Schedule forecast of a project (ADR 0014). */
export interface ScheduleForecast {
  dataDate: string;
  calendar: { key: string; name: string };
  projectedFinish: string | null;
  baselineFinish: string | null;
  delayDays: number | null;
  criticalCount: number;
  loopActivityIds: string[];
}

export interface Baseline {
  id: string;
  name: string;
  active: boolean;
  frozenAt: string;
  frozenBy: string | null;
  /** Null when the role does not see contract money (ADR 0019). */
  plannedValue: string | null;
  start: string | null;
  finish: string | null;
}

export interface CurveMonth {
  month: string;
  planned: string;
  plannedCum: string;
  plannedPercent: number | null;
  achieved: string | null;
  achievedCum: string | null;
  achievedPercent: number | null;
}

export interface ProgressCurve {
  asOf: string;
  basis: "value";
  baseline: { id: string; name: string; frozenAt: string } | null;
  /** Null when the role does not see contract money (ADR 0019); so are the monthly values. */
  totalPlanned: string | null;
  totalAllocated: string | null;
  unplannedValue: string | null;
  plannedPercentToDate: number | null;
  achievedPercentToDate: number | null;
  currentMonth: string | null;
  months: CurveMonth[];
}

export interface LocationProgress {
  id: string;
  parentId: string | null;
  nodeType: string;
  code: string;
  name: string;
  depth: number;
  sort: number;
  fromChainage: string | null;
  toChainage: string | null;
  value: string;
  achievedValue: string;
  plannedValue: string;
  percent: number | null;
  plannedPercent: number | null;
  /** Reported vs AI estimate over the work the AI has an estimate for. */
  ai: { value: string; percent: number; reportedPercent: number; variance: number } | null;
}

export interface LocationProgressResponse {
  asOf: string;
  basis: "value";
  hasPlan: boolean;
  locations: LocationProgress[];
}

export interface ProgressEntryRow {
  id: string;
  allocationId: string;
  quantity: string;
  stage: string | null;
  fromChainage: string | null;
  toChainage: string | null;
  side: string | null;
  /** For a range entry: "add" covers the stretch, "remove" is a range correction that takes it out again. */
  action: RangeAction | null;
  layer: string | null;
  workDate: string;
  source: string;
  note: string | null;
  /** The accepted AI observation behind an entry with source ai_accepted. */
  observationId: string | null;
  createdAt: string;
  author: string | null;
  itemCode: string;
  itemName: string;
  unit: string | null;
  locationId: string;
  locationName: string;
  /** Parent of the location, to tell apart places with the same name. */
  locationParent: string | null;
  locationCode: string;
  photos: MediaSummary[];
}

export interface ObservationRow {
  id: string;
  status: "pending_review" | "shown" | "accepted" | "rejected";
  /** Open but overtaken by later site progress or a newer observation: can only be rejected. */
  stale: boolean;
  /** The work observed: an allocation, an activity, or an allocation of that activity. */
  allocationId: string | null;
  activityId: string | null;
  activityWbs: string | null;
  activityName: string | null;
  itemCode: string | null;
  itemName: string | null;
  unit: string | null;
  locationId: string;
  locationName: string;
  locationCode: string;
  allocationLocationName: string | null;
  layer: string | null;
  stage: string | null;
  fromChainage: string | null;
  toChainage: string | null;
  /** Side of the observed allocation, for linear work. */
  side: Side | null;
  /** Estimated and reported percent are of the chainage range (100 done, 0 not done), not of the work (ADR 0006 revision 2). */
  percentOfRange: boolean;
  /** For a range observation: the site's coverage of the range already matches it, so accepting records nothing. */
  rangeAgrees: boolean | null;
  estimatedPercent: number;
  /** Null for an observation of an activity alone: there is no site figure for it to compare. */
  reportedPercent: number | null;
  variance: number | null;
  confidence: number;
  modelName: string;
  modelVersion: string;
  captureDeviceId: string | null;
  /** Where the frame was taken (WGS84), when Photon sent it. */
  position: { lat: number; lng: number; accuracyM: number | null } | null;
  capturedAt: string;
  evidence: { kind: string; url: string }[];
  note: string | null;
  rejectReason: string | null;
  reviewer: string | null;
  reviewedAt: string | null;
}

/** Cash flow amounts are exact decimal strings (ADR 0015). */
export interface CashFlowValues {
  baseline: string;
  baselineCum: string;
  actual: string | null;
  actualCum: string | null;
  forecast: string;
  forecastCum: string;
}


export interface CashFlowPeriod {
  key: string;
  label: string;
  firstMonth: string;
  lastMonth: string;
  inflow: CashFlowValues;
  outflow: CashFlowValues;
  net: CashFlowValues;
  /** Inflow forecast of the period: received so far, and the rest by forecast basis. */
  inflowForecastByBasis: Record<"actual" | ForecastBasis, string>;
}

export interface CashForecastSummary {
  dataDate: string;
  completion: string;
  completionSource: "projected" | "planned" | "today";
  totals: { inflow: Record<ForecastBasis, string>; outflow: string };
}

export interface CashFlow {
  granularity: "month" | "quarter" | "year";
  inflowBasis: "billed" | "certified" | "received";
  outflowBasis: "committed" | "invoiced" | "paid";
  fyStartMonth: number;
  asOf: string;
  currentMonth: string;
  baseline: { id: string; name: string } | null;
  forecast: CashForecastSummary;
  periods: CashFlowPeriod[];
}

export type ForecastSource = { kind: "measured" } | { kind: "reported" } | { kind: "activity"; activityId: string } | { kind: "unscheduled" };

/** One cash forecast line (ADR 0015). */
export interface ForecastLine {
  direction: "in" | "out";
  basis: ForecastBasis;
  kind: "bill" | "future_bill" | "retention_release" | "work_cost";
  source: ForecastSource | null;
  billId: string | null;
  billNumber: number | null;
  workMonth: string | null;
  billDate: string | null;
  certificationDate: string | null;
  releaseEvent: "completion" | "defect_liability_end" | null;
  date: string;
  overdue: boolean;
  terms: "bill" | "contract" | null;
  certificationDays: number | null;
  creditDays: number | null;
  gross: string;
  retention: string;
  advanceRecovery: string;
  received: string;
  amount: string;
}

export interface CashForecast extends CashForecastSummary {
  currentTerms: PaymentTerms | null;
  activities: Record<string, { wbs: string; name: string }>;
  lines: ForecastLine[];
}

/** Measured (measurement book), claimed and certified (running bills), ADR 0013. */
interface BillingFigures {
  measuredQuantity: number | null;
  claimedQuantity: number | null;
  certifiedQuantity: number | null;
  certifiedOverMeasured: boolean;
}

interface WorkFigures extends BillingFigures {
  plannedPercent: number | null;
  reportedPercent: number | null;
  aiPercent: number | null;
  aiVariance: number | null;
}

export interface ItemPositionItem extends WorkFigures {
  id: string;
  parentId: string | null;
  code: string;
  name: string;
  unit: string | null;
  depth: number;
  isLeaf: boolean;
  status: string;
  rate: number | null;
  nonTendered: boolean;
  originalQuantity: number | null;
  currentQuantity: number | null;
  approvedVariationQuantity: number | null;
  pendingQuantity: number | null;
  aheadQuantity: number | null;
  aheadOfApproval: boolean;
  allocatedQuantity: number | null;
  unallocatedQuantity: number | null;
  plannedQuantity: number | null;
  reportedQuantity: number | null;
  aiQuantity: number | null;
  aiCoveredQuantity: number | null;
  value: number;
  plannedValue: number;
  reportedValue: number;
  certifiedValue: number;
}

export interface ItemPositionAllocation extends WorkFigures {
  id: string;
  boqItemId: string;
  quantity: number;
  plannedQuantity: number;
  reportedQuantity: number;
  aiQuantity: number | null;
  certifiedValue: number;
  locationId: string;
  locationName: string;
  /** Parent of the location, to tell apart places with the same name. */
  locationParent: string | null;
  locationCode: string;
  layer: string | null;
  fromChainage: number | null;
  toChainage: number | null;
  side: string | null;
  aiConfidence: number | null;
  aiCapturedAt: string | null;
}

export interface ItemPosition {
  asOf: string;
  hasPlan: boolean;
  items: ItemPositionItem[];
  allocations: ItemPositionAllocation[];
}

export interface LinearFeatureProps {
  kind: "work" | "done";
  allocationId: string;
  layer: string | null;
  from: number;
  to: number;
  lane?: "lhs" | "rhs";
  side?: string | null;
  itemCode?: string;
  itemName?: string;
  locationName?: string;
  percent?: number;
  aiPercent?: number | null;
}

export interface LinearMap {
  alignment: { id: string; name: string; startChainage: number; endChainage: number; geometry: LineString } | null;
  layers: string[];
  features: FeatureCollection<Geometry, LinearFeatureProps>;
}

export interface PeriodTotals {
  planValue: number;
  targetValue: number;
  achievedValue: number;
  behind: number;
}

export interface PeriodItem {
  id: string;
  kind: string;
  start: string;
  end: string;
  status: "open" | "closed";
  closedAt: string | null;
  /** The behind-target threshold frozen at close; null while open. */
  behindThresholdPct: number | null;
  summary: PeriodTotals;
}

export interface PeriodList {
  kind: string;
  /** The period rule the next period opens with. */
  rule: PeriodRule;
  today: string;
  next: { start: string; end: string; canOpen: boolean; blockedBy: string | null };
  periods: PeriodItem[];
}

export interface TaskRef {
  id: string;
  title: string;
  status: string;
  dueDate: string | null;
  allocationId: string | null;
  assigneeId: string | null;
  assigneeName: string | null;
}

/** Where an item stands against its target: work done with a target of zero is unplanned. */
export type PeriodRowStatus = "behind" | "on_target" | "ahead" | "unplanned" | "none";

export interface PeriodReviewRow {
  allocationId: string;
  itemCode: string;
  itemName: string;
  unit: string | null;
  locationName: string;
  locationTrail: string;
  locationOrder: number;
  layer: string | null;
  fromChainage: number | null;
  toChainage: number | null;
  side: string | null;
  allocated: number;
  rate: number | null;
  plan: number;
  planCumulative: number;
  /** Planned before the period and not done by its start. */
  carriedOver: number;
  /** The stored target, else the proposed one: plan plus carried-over work, capped at the work left. */
  target: number;
  /** False when no target was stored and the proposed one applies. */
  targetSet: boolean;
  achieved: number;
  cumulative: number;
  aiPercent: number | null;
  /** Approved measurement book quantity by period end; null on periods closed before it was frozen. */
  measured: number | null;
  /** Achieved less target. */
  variance: number;
  status: PeriodRowStatus;
  behind: boolean;
  reason: string | null;
  recoveryAction: string | null;
  task: TaskRef | null;
}

export interface PeriodReview {
  period: PeriodItem;
  thresholdPct: number;
  /** Every variance reason, retired ones included so past reviews keep their label. */
  reasons: VarianceReasonDef[];
  rows: PeriodReviewRow[];
  carriedActions: TaskRef[];
  previousPeriodId: string | null;
}

export interface Member {
  id: string;
  name: string;
  role: RoleKey;
  /** Name of a custom role; null for system roles, which their label names. */
  roleName: string | null;
}

export interface TaskRow {
  id: string;
  title: string;
  status: TaskStatus;
  dueDate: string | null;
  overdue: boolean;
  projectId: string | null;
  projectName: string | null;
  projectCode: string | null;
  assigneeId: string | null;
  assigneeName: string | null;
  entityType: string | null;
  entityId: string | null;
  periodId: string | null;
  /** The feature that keeps the task in step (approval, period, snag), so it never changes by hand. */
  managedBy: TaskManager | null;
}

export interface HomeProject extends ProjectSummary {
  plannedPercent: number | null;
  health: ProjectHealth;
  /** Why health is no_value: the first missing step. Null for the other states. */
  healthReason: HealthReason | null;
  /** The active baseline's name, null without one. */
  baselineName: string | null;
  /** Earliest planned start and latest planned finish of the project's activities, null without dated activities. */
  scheduleStart: string | null;
  scheduleFinish: string | null;
  aiFlags: number;
  pendingReview: number;
  overdueActions: number;
  period: { id: string; kind: string; start: string; end: string; status: "open" | "closed"; targetValue: number; achievedValue: number; behind: number } | null;
}

export interface Home {
  today: string;
  projects: HomeProject[];
  money: { contractValue: number; workDone: number; billed: number; certified: number; received: number; paid: number; receivable: number; retentionHeld: number; netCash: number };
  attention: { kind: AttentionKind; projectId: string; projectName: string; count: number; periodId?: string }[];
}

export interface TenantSettings {
  overrides: SettingsOverrides;
  effective: Settings;
}

export interface ProjectSettings {
  overrides: SettingsOverrides;
  /** What the project gets from the tenant where it does not override. */
  inherited: Settings;
  effective: Settings;
}

/** An adapter API key as listed; the key itself is shown only once, at creation. */
export interface ApiKeyRow {
  id: string;
  name: string;
  prefix: string;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

// ---------- Approvals (ADR 0011) ----------

export type ApproverView = { kind: "role"; role: RoleKey; name?: string } | { kind: "person"; identityId: string; name?: string };

export interface ApprovalStepRow {
  position: number;
  name: string;
  approver: ApproverView;
  minAmount: string | null;
  status: ApprovalStepStatus;
  decidedBy: { id: string; name: string } | null;
  decidedAt: string | null;
  comment: string | null;
}

export interface ApprovalRequestRow {
  id: string;
  projectId: string;
  projectName: string;
  recordType: string;
  labelKey: string;
  recordId: string;
  title: string;
  amount: string | null;
  status: ApprovalRequestStatus;
  note: string | null;
  submittedBy: { id: string; name: string };
  submittedAt: string;
  decidedAt: string | null;
  steps: ApprovalStepRow[];
  canDecide: boolean;
  cannotDecideReason: string | null;
  /** On a single request: who can decide the pending step now, without the submitter. */
  waitingOn?: { id: string; name: string }[];
}

export interface ApprovalWorkflowRow {
  recordType: string;
  labelKey: string;
  /** Module whose approve action lets a role decide these records (ADR 0019). */
  module: ModuleKey;
  steps: (Omit<ApprovalStepDef, "approver"> & { approver: ApproverView })[];
  isDefault: boolean;
  defaultSteps: ApprovalStepDef[];
}

/** Variations (ADR 0012). */
export interface VariationLine {
  id: string;
  sort: number;
  kind: "quantity" | "rate" | "new_item" | "cancel";
  status: "proposed" | "approved" | "rejected";
  boqItemId: string | null;
  itemCode: string | null;
  itemName: string | null;
  unit: string | null;
  parentItemId: string | null;
  effectiveDate: string | null;
  note: string | null;
  proposedQuantity: string | null;
  proposedRate: string | null;
  approvedQuantity: string | null;
  approvedRate: string | null;
  beforeQuantity: string | null;
  beforeRate: string | null;
  afterQuantity: string | null;
  afterRate: string | null;
  value: string | null;
  approvedValue: string | null;
  problem: string | null;
}

export interface VariationSummaryRow {
  id: string;
  projectId: string;
  number: number;
  code: string;
  title: string;
  reason: string;
  customerReference: string | null;
  description: string | null;
  status: "draft" | "submitted" | "approved" | "partly_approved" | "rejected";
  source: "manual" | "import" | "migration";
  createdBy: { id: string; name: string } | null;
  createdAt: string;
  submittedAt: string | null;
  decidedAt: string | null;
  value: string;
  approvedValue: string | null;
  lineCount: number;
}

export interface VariationDetail extends VariationSummaryRow {
  lines: VariationLine[];
}

export interface ContractValues {
  original: string;
  approved: string;
  pending: string;
  rejected: string;
  revised: string;
}

// ---------- Measurement book and running bills (ADR 0013) ----------

export interface MeasurementRow {
  description?: string;
  nos?: string;
  length?: string;
  breadth?: string;
  height?: string;
  quantity?: string;
}

export interface Measurement {
  id: string;
  number: number;
  code: string;
  allocationId: string;
  boqItemId: string;
  itemCode: string;
  itemName: string;
  unit: string | null;
  rate: string | null;
  locationName: string;
  locationParent: string | null;
  layer: string | null;
  measuredOn: string;
  rows: MeasurementRow[];
  quantity: string;
  fromChainage: string | null;
  toChainage: string | null;
  note: string | null;
  status: "draft" | "submitted" | "approved" | "rejected";
  createdBy: { id: string; name: string } | null;
  createdAt: string;
  submittedAt: string | null;
  decidedAt: string | null;
}

/** Reported quantity not in the measurement book yet, at one allocation (domain model 13). */
export interface ReadyToMeasure {
  allocationId: string;
  itemCode: string;
  itemName: string;
  unit: string | null;
  locationName: string;
  locationParent: string | null;
  layer: string | null;
  fromChainage: string | null;
  toChainage: string | null;
  reportedQuantity: string;
  measuredQuantity: string;
  /** In drafts and measurements waiting for the checker. */
  waitingQuantity: string;
  readyQuantity: string;
  lastWorkDate: string;
}

export interface PaymentTerms {
  certificationDays: number;
  creditDays: number;
  retentionPercent: string;
  retentionRelease: { percent: string; event: "completion" | "defect_liability_end" }[];
  defectLiabilityMonths: number;
  advanceAmount: string;
  advanceRecoveryPercent: string;
}

export type BillStatus = "draft" | "submitted" | "claimed" | "certified";

export interface BillSummary {
  id: string;
  number: number;
  status: BillStatus;
  billDate: string;
  measuredUpTo: string;
  claimedOn: string | null;
  certifiedOn: string | null;
  certificationReference: string | null;
  dueDate: string | null;
  terms: PaymentTerms;
  claimedAmount: string;
  certifiedAmount: string | null;
  previousAmount: string;
  thisBillClaimed: string;
  thisBillCertified: string | null;
  retention: string;
  /** Of that retention, what has been received back. */
  retentionReleased: string;
  advanceRecovery: string;
  netPayable: string;
  received: string;
  outstanding: string;
  lineCount: number;
}

export interface BillLine {
  id: string;
  allocationId: string;
  boqItemId: string;
  itemCode: string;
  itemName: string;
  unit: string | null;
  locationName: string;
  locationParent: string | null;
  layer: string | null;
  itemApprovedQuantity: string | null;
  measuredQuantity: string;
  previousQuantity: string;
  previousAmount: string;
  claimedQuantity: string;
  claimedAmount: string;
  certifiedQuantity: string | null;
  certifiedAmount: string | null;
  uncertifiedQuantity: string | null;
  reason: string | null;
  reasonLabel: string | null;
  comment: string | null;
}

export interface Receipt {
  id: string;
  billId: string | null;
  amount: string;
  receivedOn: string;
  reference: string | null;
  note: string | null;
  createdAt: string;
  /** Set on the negative entry that takes a payment back. */
  reversalOf: string | null;
  /** True on a payment that was taken back. */
  reversed: boolean;
  /** Set on the entries that deduct a negative bill from a later one: the other bill of the pair. */
  setOffBillId: string | null;
  /** Set on retention received back: the bill it was held on. */
  retentionBillId: string | null;
}

export interface BillDetail extends BillSummary {
  lines: BillLine[];
  receipts: Receipt[];
}

/** A role as the role settings list it (ADR 0019). */
export interface RoleView {
  key: string;
  /** Null for system roles: their label names them. */
  name: string | null;
  description: string | null;
  system: boolean;
  /** The admin role cannot change. */
  locked: boolean;
  allProjects: boolean;
  permissions: Permissions;
  fields: SensitivityTag[];
  memberCount: number;
}

export interface MemberView {
  id: string;
  identityId: string;
  name: string;
  email: string;
  /** E.164; they sign in with a one-time code sent to it. */
  phone: string | null;
  role: string;
  active: boolean;
  projectCount: number;
  projectIds: string[];
}
