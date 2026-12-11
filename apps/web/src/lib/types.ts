import type { RoleKey } from "@pmis/shared";

export interface Me {
  identity: { id: string; name: string; email: string } | null;
  tenant: { id: string; code: string; name: string; labelOverrides: Record<string, { one?: string; many?: string; short?: string }> } | null;
  role: RoleKey;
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
}

export interface Project {
  id: string;
  code: string;
  name: string;
  vertical: "building" | "road";
  city: string | null;
  startDate: string | null;
  endDate: string | null;
  labelOverrides: Record<string, { one?: string; many?: string; short?: string }>;
  periodKind: string;
  aiConfidenceThreshold: string;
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
  quantity: string | null;
  rate: string | null;
  amount: string;
  budgetQuantity: string | null;
  budgetRate: string | null;
  budgetAmount: string;
  allocatedQuantity: string;
  doneQuantity: string;
  doneAmount: string;
  allocationCount: number;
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
  wbs: string;
  name: string;
  depth: number;
  isSummary: boolean;
  plannedStart: string | null;
  plannedFinish: string | null;
  baselineStart: string | null;
  baselineFinish: string | null;
  actualStart: string | null;
  actualFinish: string | null;
  owner: string | null;
  predecessors: string[];
  linkCount: number;
  value: string;
  plannedPercent: number | null;
  donePercent: number | null;
}

export interface Baseline {
  id: string;
  name: string;
  active: boolean;
  frozenAt: string;
  frozenBy: string | null;
  plannedValue: string;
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
  totalPlanned: string;
  totalAllocated: string;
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
  layer: string | null;
  workDate: string;
  source: string;
  note: string | null;
  createdAt: string;
  author: string | null;
  itemCode: string;
  itemName: string;
  unit: string | null;
  locationId: string;
  locationName: string;
  locationCode: string;
  photos: { id: string; fileName: string }[];
}
