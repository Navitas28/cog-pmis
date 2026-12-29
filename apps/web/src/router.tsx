import { createRootRoute, createRoute, createRouter, lazyRouteComponent, Outlet, useLocation, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import { AppShell } from "@/components/AppShell";
import { useToastsFollowNavigation } from "@/components/overlay";
import { PageLoading } from "@/components/ui";
import { LoginPage, validateLoginSearch } from "@/features/auth/LoginPage";
import { useMe } from "@/features/auth/session";
import { validateFixSearch } from "@/lib/fix-links";
import { PortfolioPage } from "@/features/portfolio/PortfolioPage";
import { BoqPage } from "@/features/boq/BoqPage";
import { LocationsPage } from "@/features/locations/LocationsPage";
import { NewProjectPage } from "@/features/project/NewProjectPage";
import { ProjectImportPage } from "@/features/project-import/ProjectImportPage";
import { ProjectGate } from "@/features/project/ProjectGate";
import { ProjectOverviewPage } from "@/features/project/ProjectOverviewPage";
import { ObservationsPage } from "@/features/observations/ObservationsPage";
import { ItemPositionPage } from "@/features/position/ItemPositionPage";
import { PeriodsPage } from "@/features/periods/PeriodsPage";
import { ProgressPage } from "@/features/progress/ProgressPage";
import { SchedulePage } from "@/features/schedule/SchedulePage";
import { ProjectSettingsPage } from "@/features/settings/ProjectSettingsPage";
import { IntegrationsPage } from "@/features/settings/IntegrationsPage";
import { PartiesPage } from "@/features/settings/PartiesPage";
import { TenantSettingsPage } from "@/features/settings/TenantSettingsPage";
import { ApprovalPage } from "@/features/approvals/ApprovalPage";
import { ApprovalWorkflowsPage } from "@/features/settings/ApprovalWorkflowsPage";
import { HomeLayoutPage } from "@/features/settings/HomeLayoutPage";
import { ProgressStagesPage } from "@/features/settings/ProgressStagesPage";
import { RoleEditPage } from "@/features/settings/RoleEditPage";
import { RolesPage } from "@/features/settings/RolesPage";
import { UsersPage } from "@/features/settings/UsersPage";
import { DailyReportPage, validateDailyReportSearch } from "@/features/daily-report/DailyReportPage";
import { DesignFilePage } from "@/features/design/DesignFilePage";
import { DesignPage } from "@/features/design/DesignPage";
import { SnagPage } from "@/features/snags/SnagPage";
import { SnagsPage } from "@/features/snags/SnagsPage";
import { StatutoryApprovalsPage, validateStatutorySearch } from "@/features/statutory/StatutoryApprovalsPage";
import { VariationPage } from "@/features/variations/VariationPage";
import { VariationsPage } from "@/features/variations/VariationsPage";
import { BillPage } from "@/features/billing/BillPage";
import { BillsPage } from "@/features/billing/BillsPage";
import { ClientBillingPage, validateClientSearch } from "@/features/order/ClientBillingPage";
import { OrderStagePage, validateOrderSearch } from "@/features/order/OrderStagePage";
import { CashForecastPage } from "@/features/cashflow/CashForecastPage";
import { MeasurementPage } from "@/features/billing/MeasurementPage";
import { MeasurementsPage } from "@/features/billing/MeasurementsPage";
import { ProjectImportLogPage, TenantImportLogPage } from "@/features/imports/ImportLog";
import { NotificationPreferencesPage, NotificationsPage, OpenNotificationPage } from "@/features/collaboration/NotificationsPage";
import { TasksPage, validateTasksSearch } from "@/features/collaboration/TasksPage";
import { validateAnalystSearch } from "@/features/assistant/search";
import { GuidePage } from "@/features/help/GuidePage";
import { HelpPage } from "@/features/help/HelpPage";
import { TeamProgressPage } from "@/features/help/TeamProgressPage";
import { parseSpaceSearch } from "@/features/space/view-model/url-state";

function RequireAuth() {
  const { data: me, isLoading } = useMe();
  const href = useLocation({ select: (l) => l.href });
  const navigate = useNavigate();
  // Signed out on a link (an email's notification link, a shared task): back there after signing in.
  // Once only: this stays mounted while the location already moves to the login screen.
  const sent = useRef(false);
  const signedOut = !isLoading && !me;
  useEffect(() => {
    if (!signedOut || sent.current) return;
    sent.current = true;
    void navigate({ to: "/login", search: href === "/" || href.startsWith("/login") ? {} : { next: href }, replace: true });
  }, [signedOut, href, navigate]);
  if (isLoading || !me) return <PageLoading />;
  return <AppShell />;
}

/** Every screen: messages of the screen left behind are cleared on the way to the next. */
function Root() {
  useToastsFollowNavigation(useLocation({ select: (l) => l.pathname }));
  return <Outlet />;
}

const rootRoute = createRootRoute({ component: Root });
const loginRoute = createRoute({ getParentRoute: () => rootRoute, path: "/login", component: LoginPage, validateSearch: validateLoginSearch });
const appRoute = createRoute({ getParentRoute: () => rootRoute, id: "app", component: RequireAuth });
const portfolioRoute = createRoute({ getParentRoute: () => appRoute, path: "/", component: PortfolioPage });
const settingsRoute = createRoute({ getParentRoute: () => appRoute, path: "/settings", component: TenantSettingsPage });
const integrationsRoute = createRoute({ getParentRoute: () => appRoute, path: "/settings/integrations", component: IntegrationsPage });
const partiesRoute = createRoute({ getParentRoute: () => appRoute, path: "/settings/parties", component: PartiesPage });
const tasksRoute = createRoute({ getParentRoute: () => appRoute, path: "/tasks", component: TasksPage, validateSearch: validateTasksSearch });
// Cortex Analyst (ADR 0044), loaded when it is opened.
const analystRoute = createRoute({ getParentRoute: () => appRoute, path: "/analyst", component: lazyRouteComponent(() => import("@/features/assistant/AnalystPage"), "AnalystPage"), validateSearch: validateAnalystSearch });
const notificationsRoute = createRoute({ getParentRoute: () => appRoute, path: "/notifications", component: NotificationsPage });
const notificationPreferencesRoute = createRoute({ getParentRoute: () => appRoute, path: "/notifications/preferences", component: NotificationPreferencesPage });
// The link in notification emails (ADR 0022): marks the notification read and opens what it is about.
const openNotificationRoute = createRoute({ getParentRoute: () => appRoute, path: "/notifications/$notificationId", component: OpenNotificationPage });
const newProjectRoute = createRoute({ getParentRoute: () => appRoute, path: "/projects/new", component: NewProjectPage });
const projectImportRoute = createRoute({ getParentRoute: () => appRoute, path: "/project-imports/$importId", component: ProjectImportPage });
const projectRoute = createRoute({ getParentRoute: () => appRoute, path: "/projects/$projectId", component: ProjectGate });
const projectIndexRoute = createRoute({ getParentRoute: () => projectRoute, path: "/", component: ProjectOverviewPage });

// Pages a data gap links to read its filter from the search (fix links, ADR 0026).
const locationsRoute = createRoute({ getParentRoute: () => projectRoute, path: "/locations", component: LocationsPage, validateSearch: validateFixSearch("/locations") });
const boqRoute = createRoute({ getParentRoute: () => projectRoute, path: "/boq", component: BoqPage, validateSearch: validateFixSearch("/boq") });
const scheduleRoute = createRoute({ getParentRoute: () => projectRoute, path: "/schedule", component: SchedulePage, validateSearch: validateFixSearch("/schedule") });
const progressRoute = createRoute({ getParentRoute: () => projectRoute, path: "/progress", component: ProgressPage });
const observationsRoute = createRoute({ getParentRoute: () => projectRoute, path: "/observations", component: ObservationsPage });
const periodsRoute = createRoute({ getParentRoute: () => projectRoute, path: "/periods", component: PeriodsPage });
const projectSettingsRoute = createRoute({ getParentRoute: () => projectRoute, path: "/settings", component: ProjectSettingsPage, validateSearch: validateFixSearch("/settings") });
const itemPositionRoute = createRoute({ getParentRoute: () => projectRoute, path: "/item-position", component: ItemPositionPage });
const approvalRoute = createRoute({ getParentRoute: () => projectRoute, path: "/approvals/$requestId", component: ApprovalPage });
const variationsRoute = createRoute({ getParentRoute: () => projectRoute, path: "/variations", component: VariationsPage });
const statutoryRoute = createRoute({ getParentRoute: () => projectRoute, path: "/statutory", component: StatutoryApprovalsPage, validateSearch: validateStatutorySearch });
const variationRoute = createRoute({ getParentRoute: () => projectRoute, path: "/variations/$variationId", component: VariationPage });
const dailyReportRoute = createRoute({ getParentRoute: () => projectRoute, path: "/daily-report", component: DailyReportPage, validateSearch: validateDailyReportSearch });
const designRoute = createRoute({ getParentRoute: () => projectRoute, path: "/design", component: DesignPage });
const designFileRoute = createRoute({ getParentRoute: () => projectRoute, path: "/design/$fileId", component: DesignFilePage });
const snagsRoute = createRoute({ getParentRoute: () => projectRoute, path: "/snags", component: SnagsPage });
const snagRoute = createRoute({ getParentRoute: () => projectRoute, path: "/snags/$snagId", component: SnagPage });
const measurementsRoute = createRoute({ getParentRoute: () => projectRoute, path: "/measurements", component: MeasurementsPage });
const measurementRoute = createRoute({ getParentRoute: () => projectRoute, path: "/measurements/$measurementId", component: MeasurementPage });
const orderRoute = createRoute({ getParentRoute: () => projectRoute, path: "/order", component: OrderStagePage, validateSearch: validateOrderSearch });
const clientBillingRoute = createRoute({ getParentRoute: () => projectRoute, path: "/client-billing", component: ClientBillingPage, validateSearch: validateClientSearch });
const billsRoute = createRoute({ getParentRoute: () => projectRoute, path: "/bills", component: BillsPage });
const billRoute = createRoute({ getParentRoute: () => projectRoute, path: "/bills/$billId", component: BillPage });
const cashForecastRoute = createRoute({ getParentRoute: () => projectRoute, path: "/cash-forecast", component: CashForecastPage });
const approvalWorkflowsRoute = createRoute({ getParentRoute: () => appRoute, path: "/settings/approvals", component: ApprovalWorkflowsPage });
const homeLayoutRoute = createRoute({ getParentRoute: () => appRoute, path: "/settings/home", component: HomeLayoutPage });
const progressStagesRoute = createRoute({ getParentRoute: () => appRoute, path: "/settings/stages", component: ProgressStagesPage });
const usersRoute = createRoute({ getParentRoute: () => appRoute, path: "/settings/users", component: UsersPage });
const rolesRoute = createRoute({ getParentRoute: () => appRoute, path: "/settings/roles", component: RolesPage });
const roleRoute = createRoute({ getParentRoute: () => appRoute, path: "/settings/roles/$roleKey", component: RoleEditPage });
const tenantImportsRoute = createRoute({ getParentRoute: () => appRoute, path: "/settings/parties/imports", component: TenantImportLogPage });
// The 3D space loads lazily, so three.js and its add-ons stay out of the main bundle (ADR 0027).
const spaceRoute = createRoute({
  getParentRoute: () => projectRoute,
  path: "/space",
  component: lazyRouteComponent(() => import("@/features/space/SpacePage"), "SpacePage"),
  validateSearch: parseSpaceSearch,
});
// Help for testers of a test company (ADR 0028, ADR 0029); the screens say so to anyone else.
const helpRoute = createRoute({ getParentRoute: () => appRoute, path: "/help", component: HelpPage });
const helpTeamRoute = createRoute({ getParentRoute: () => appRoute, path: "/help/team", component: TeamProgressPage });
const guideRoute = createRoute({ getParentRoute: () => appRoute, path: "/help/$slug", component: GuidePage });
const projectImportsRoute = createRoute({ getParentRoute: () => projectRoute, path: "/imports", component: ProjectImportLogPage });

export const routeTree = rootRoute.addChildren([loginRoute, appRoute.addChildren([portfolioRoute, tasksRoute, analystRoute, notificationsRoute, notificationPreferencesRoute, openNotificationRoute, settingsRoute, partiesRoute, tenantImportsRoute, integrationsRoute, approvalWorkflowsRoute, homeLayoutRoute, progressStagesRoute, usersRoute, rolesRoute, roleRoute, helpRoute, helpTeamRoute, guideRoute, newProjectRoute, projectImportRoute, projectRoute.addChildren([projectIndexRoute, locationsRoute, boqRoute, scheduleRoute, progressRoute, observationsRoute, itemPositionRoute, periodsRoute, projectSettingsRoute, approvalRoute, variationsRoute, variationRoute, measurementsRoute, measurementRoute, billsRoute, billRoute, orderRoute, clientBillingRoute, cashForecastRoute, projectImportsRoute, spaceRoute, snagsRoute, snagRoute, statutoryRoute, dailyReportRoute, designRoute, designFileRoute])])]);

export const router = createRouter({ routeTree, defaultPreload: "intent" });

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
