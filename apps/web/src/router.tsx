import { createRootRoute, createRoute, createRouter, Navigate, Outlet } from "@tanstack/react-router";
import { AppShell } from "@/components/AppShell";
import { PageLoading } from "@/components/ui";
import { LoginPage } from "@/features/auth/LoginPage";
import { useMe } from "@/features/auth/session";
import { PortfolioPage } from "@/features/portfolio/PortfolioPage";
import { ProjectOverviewPage } from "@/features/project/ProjectOverviewPage";

function RequireAuth() {
  const { data: me, isLoading } = useMe();
  if (isLoading) return <PageLoading />;
  if (!me) return <Navigate to="/login" />;
  return <AppShell />;
}

const rootRoute = createRootRoute({ component: () => <Outlet /> });
const loginRoute = createRoute({ getParentRoute: () => rootRoute, path: "/login", component: LoginPage });
const appRoute = createRoute({ getParentRoute: () => rootRoute, id: "app", component: RequireAuth });
const portfolioRoute = createRoute({ getParentRoute: () => appRoute, path: "/", component: PortfolioPage });
const projectRoute = createRoute({ getParentRoute: () => appRoute, path: "/projects/$projectId", component: () => <Outlet /> });
const projectIndexRoute = createRoute({ getParentRoute: () => projectRoute, path: "/", component: ProjectOverviewPage });

export const routeTree = rootRoute.addChildren([loginRoute, appRoute.addChildren([portfolioRoute, projectRoute.addChildren([projectIndexRoute])])]);

export const router = createRouter({ routeTree, defaultPreload: "intent" });

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
