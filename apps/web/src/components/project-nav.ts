import type { ModuleKey, SensitivityTag } from "@pmis/shared";
import { Box, NotebookText, History, Settings2, ChartSpline, CalendarRange, ShoppingCart, ClipboardCheck, FilePen, FileSpreadsheet, Gauge, Landmark, type LucideIcon, MapPinned, PencilRuler, ReceiptIndianRupee, Ruler, ScanEye, Table2, TriangleAlert, FileSignature } from "lucide-react";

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

export interface ProjectNavSection {
  /** Label key of the group header, resolved through the label helper. No header for the loose items at top and bottom. */
  labelKey?: string;
  items: ProjectNavItem[];
}

/**
 * Project sections, grouped by stage of work and in flow order within each group: what is built and when (plan), what is
 * done on site (execution), what it earns and costs (commercial). Add an entry when its screen exists.
 */
export const PROJECT_NAV: ProjectNavSection[] = [
  { items: [{ to: "/projects/$projectId", label: "Overview", icon: Gauge }] },
  {
    labelKey: "nav_plan",
    items: [
      { to: "/projects/$projectId/locations", labelKey: "location", icon: MapPinned, module: "locations" },
      { to: "/projects/$projectId/space", label: "3D view", icon: Box, module: "locations" },
      { to: "/projects/$projectId/design", labelKey: "design", labelForm: "one", icon: PencilRuler, fuzzy: true, module: "design" },
      { to: "/projects/$projectId/boq", labelKey: "boq", labelForm: "one", icon: FileSpreadsheet, module: "boq" },
      { to: "/projects/$projectId/variations", labelKey: "variation", icon: FilePen, fuzzy: true, module: "variations" },
      { to: "/projects/$projectId/schedule", labelKey: "schedule", labelForm: "one", icon: CalendarRange, module: "schedule" },
    ],
  },
  {
    labelKey: "nav_execution",
    items: [
      { to: "/projects/$projectId/progress", labelKey: "progress", labelForm: "one", icon: ClipboardCheck, module: "progress" },
      { to: "/projects/$projectId/daily-report", labelKey: "daily_report", labelForm: "one", icon: NotebookText, module: "progress" },
      { to: "/projects/$projectId/observations", labelKey: "observation", icon: ScanEye, module: "observations" },
      { to: "/projects/$projectId/measurements", labelKey: "measurement_book", icon: Ruler, fuzzy: true, module: "measurements" },
      { to: "/projects/$projectId/snags", labelKey: "snag", icon: TriangleAlert, fuzzy: true, module: "snags" },
      { to: "/projects/$projectId/statutory", labelKey: "statutory_approval", icon: Landmark, module: "statutory" },
    ],
  },
  {
    labelKey: "nav_commercial",
    items: [
      { to: "/projects/$projectId/bills", labelKey: "running_bill", icon: ReceiptIndianRupee, fuzzy: true, module: "bills", anyOf: ["contract_money"] },
      { to: "/projects/$projectId/client-billing", labelKey: "client_order", icon: FileSignature, module: "client_orders", anyOf: ["contract_money"] },
      { to: "/projects/$projectId/item-position", labelKey: "item_position", icon: Table2, module: "boq" },
      { to: "/projects/$projectId/cash-forecast", labelKey: "cash_forecast", icon: ChartSpline, module: "cash", anyOf: ["contract_money", "cost"] },
    ],
  },
  {
    labelKey: "nav_procurement",
    items: [
      { to: "/projects/$projectId/order", labelKey: "order_stage", labelForm: "one", icon: ShoppingCart, module: "vendor_orders" },
    ],
  },
  {
    items: [
      { to: "/projects/$projectId/periods", labelKey: "period_review", icon: History, module: "periods" },
      { to: "/projects/$projectId/settings", labelKey: "project_settings", labelForm: "one", icon: Settings2, module: "projects" },
    ],
  },
];
