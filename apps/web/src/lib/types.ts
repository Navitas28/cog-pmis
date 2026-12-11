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
  doneQuantity: string;
}
