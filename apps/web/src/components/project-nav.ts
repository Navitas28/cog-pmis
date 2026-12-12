import { CalendarCheck, Settings2, ChartSpline, CalendarRange, ClipboardCheck, FilePen, FileSpreadsheet, Gauge, type LucideIcon, MapPinned, ReceiptIndianRupee, Ruler, ScanEye, Table2 } from "lucide-react";

export interface ProjectNavItem {
  to: string;
  /** Label key resolved through the label helper, or a fixed label for screens that are not domain words. */
  labelKey?: string;
  label?: string;
  icon: LucideIcon;
  fuzzy?: boolean;
}

/** Project sections, in flow order. Add an entry when its screen exists. */
export const PROJECT_NAV: ProjectNavItem[] = [
  { to: "/projects/$projectId", label: "Overview", icon: Gauge },
  { to: "/projects/$projectId/locations", labelKey: "location", icon: MapPinned },
  { to: "/projects/$projectId/boq", label: "BOQ", icon: FileSpreadsheet },
  { to: "/projects/$projectId/variations", labelKey: "variation", icon: FilePen, fuzzy: true },
  { to: "/projects/$projectId/schedule", label: "Schedule", icon: CalendarRange },
  { to: "/projects/$projectId/progress", label: "Progress", icon: ClipboardCheck },
  { to: "/projects/$projectId/observations", labelKey: "observation", icon: ScanEye },
  { to: "/projects/$projectId/measurements", labelKey: "measurement_book", icon: Ruler, fuzzy: true },
  { to: "/projects/$projectId/bills", labelKey: "running_bill", icon: ReceiptIndianRupee, fuzzy: true },
  { to: "/projects/$projectId/cash-forecast", labelKey: "cash_forecast", icon: ChartSpline },
  { to: "/projects/$projectId/item-position", labelKey: "item_position", icon: Table2 },
  { to: "/projects/$projectId/periods", labelKey: "period_review", icon: CalendarCheck },
  { to: "/projects/$projectId/settings", label: "Settings", icon: Settings2 },
];
