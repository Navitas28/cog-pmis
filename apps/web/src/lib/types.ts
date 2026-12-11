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
