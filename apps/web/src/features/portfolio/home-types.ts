import type { WidgetKey } from "@pmis/shared";
import type { ApprovalRequestRow, Home } from "@/lib/types";

/**
 * Portfolio cash flow vs budget, one month (GET /portfolio). Money is null for a role without its tag: inflow needs
 * contract money, outflow cost (ADR 0019).
 */
export interface PortfolioCashMonth {
  month: string;
  label: string;
  inflowBaseline: string | null;
  inflowBaselineCum: string | null;
  inflowActual: string | null;
  inflowActualCum: string | null;
  inflowForecast: string | null;
  inflowForecastCum: string | null;
  outflowBaseline: string | null;
  outflowBaselineCum: string | null;
  outflowActual: string | null;
  outflowActualCum: string | null;
  outflowForecast: string | null;
  outflowForecastCum: string | null;
}

/** Cost incurred to date against the budget cost of the work done, per project. */
export interface CostRisk {
  projectId: string;
  projectName: string;
  projectCode: string;
  budgetTotal: string | null;
  budgetOfWorkDone: string | null;
  costToDate: string | null;
  costOverrun: string | null;
  costOverrunPercent: number | null;
}

/** The director home: the portfolio with its configured widgets (ADR 0023). */
export interface PortfolioHome extends Home {
  widgets: WidgetKey<"portfolio">[];
  /** Null when the layout hides the widget. */
  approvals: ApprovalRequestRow[] | null;
  cashFlow: { currentMonth: string | null; months: PortfolioCashMonth[]; toDate: PortfolioCashMonth | null } | null;
  costRisk: CostRisk[] | null;
}
