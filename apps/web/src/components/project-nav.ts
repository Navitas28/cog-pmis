import type { ModuleKey, SensitivityTag } from "@pmis/shared";
import { Box, CalendarCheck, Settings2, ChartSpline, CalendarRange, ClipboardCheck, FilePen, FileSpreadsheet, Gauge, type LucideIcon, MapPinned, ReceiptIndianRupee, Ruler, ScanEye, Table2 } from "lucide-react";

export interface ProjectNavItem {
  to: string;
  /** Label key resolved through the label helper, or a fixed label for screens that are not domain words. */
  labelKey?: string;
  /** Form of the label: most sections name their records ("Variations"), a few name one thing ("BOQ", "Schedule"). */
  labelForm?: "one" | "many";
  label?: string;
  icon: LucideIcon;
  fuzzy?: boolean;
  /** Shown only to roles with view on this module (ADR 0019). */
  module?: ModuleKey;
  /** Shown only to roles that see at least one of these tags: the screen is about money. */
  anyOf?: SensitivityTag[];
}

/** Project sections, in flow order. Add an entry when its screen exists. */
export const PROJECT_NAV: ProjectNavItem[] = [
  { to: "/projects/$projectId", label: "Overview", icon: Gauge },
  { to: "/projects/$projectId/locations", labelKey: "location", icon: MapPinned, module: "locations" },
  { to: "/projects/$projectId/space", label: "3D view", icon: Box, module: "locations" },
  { to: "/projects/$projectId/boq", labelKey: "boq", labelForm: "one", icon: FileSpreadsheet, module: "boq" },
  { to: "/projects/$projectId/variations", labelKey: "variation", icon: FilePen, fuzzy: true, module: "variations" },
  { to: "/projects/$projectId/schedule", labelKey: "schedule", labelForm: "one", icon: CalendarRange, module: "schedule" },
  { to: "/projects/$projectId/progress", labelKey: "progress", labelForm: "one", icon: ClipboardCheck, module: "progress" },
  { to: "/projects/$projectId/observations", labelKey: "observation", icon: ScanEye, module: "observations" },
  { to: "/projects/$projectId/measurements", labelKey: "measurement_book", icon: Ruler, fuzzy: true, module: "measurements" },
  { to: "/projects/$projectId/bills", labelKey: "running_bill", icon: ReceiptIndianRupee, fuzzy: true, module: "bills", anyOf: ["contract_money"] },
  { to: "/projects/$projectId/cash-forecast", labelKey: "cash_forecast", icon: ChartSpline, module: "cash", anyOf: ["contract_money", "cost"] },
  { to: "/projects/$projectId/item-position", labelKey: "item_position", icon: Table2, module: "boq" },
  { to: "/projects/$projectId/periods", labelKey: "period_review", icon: CalendarCheck, module: "periods" },
  { to: "/projects/$projectId/settings", labelKey: "settings", labelForm: "one", icon: Settings2, module: "projects" },
];
