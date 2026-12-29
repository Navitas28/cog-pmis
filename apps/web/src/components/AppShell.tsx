import { useQuery } from "@tanstack/react-query";
import {
  Link,
  Outlet,
  useMatchRoute,
  useNavigate,
  useParams,
  useRouterState,
} from "@tanstack/react-router";
import {
  Building2,
  ChevronDown,
  LayoutDashboard,
  LifeBuoy,
  ListTodo,
  LogOut,
  Settings,
  Sparkles,
  PanelLeftClose,
  PanelLeftOpen,
  Route as RoadIcon,
  UserRound,
  X,
} from "lucide-react";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import logoUrl from "@/assets/cognecto-logo.svg";
import markUrl from "@/assets/cognecto-mark.svg";
import { ChatWidget } from "@/features/assistant/ChatWidget";
import { useAccess, useLogout, useMe } from "@/features/auth/session";
import { RecordThreadDrawer } from "@/features/collaboration/RecordThreadDrawer";
import { GapConflictDialog } from "@/features/gaps";
import { useHelpEnabled } from "@/features/help/hooks";
import { useSettingsTabs } from "@/features/settings/SettingsTabs";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { usePhoneWidth } from "@/lib/use-phone-width";
import { LabelScope, useLabels, useRoleLabel } from "@/lib/labels";
import type { ProjectSummary } from "@/lib/types";
import { Dropdown } from "./dropdown";
import { useImmersive } from "./immersive";
import { PROJECT_NAV, type ProjectNavItem } from "./project-nav";

export function AppShell() {
  const { data: me } = useMe();
  const { can } = useAccess();
  // The company settings open on the first section the role may view (any of them shows the link).
  const settingsHome = useSettingsTabs()[0];
  const roleLabel = useRoleLabel();
  const roleName = me ? roleLabel(me.role, me.access.role.name) : null;
  const logout = useLogout();
  const L = useLabels();
  const params = useParams({ strict: false }) as { projectId?: string };
  const projects = useQuery({
    queryKey: ["projects"],
    queryFn: () => api.get<ProjectSummary[]>("/projects"),
  });
  const current = projects.data?.find((p) => p.id === params.projectId);
  const navigate = useNavigate();
  const matchRoute = useMatchRoute();

  const [railChosen, setCollapsed] = useSidebarCollapsed();
  // On a phone the navigation is a menu that slides over the page (MobileNavContext), never an icon rail.
  const phone = usePhoneWidth();
  const collapsed = railChosen && !phone;
  // The menu belongs to the screen it was opened on: going to another screen closes it.
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const [menuOpenOn, setMenuOpenOn] = useState<string | null>(null);
  const menuOpen = phone && menuOpenOn === pathname;
  const setMenuOpen = (open: boolean) => setMenuOpenOn(open ? pathname : null);
  const openMenu = useCallback(() => setMenuOpenOn(pathname), [pathname]);
  const immersive = useImmersive();
  const helpEnabled = useHelpEnabled();

  return (
    <LabelScope tenant={me?.tenant?.labelOverrides}>
      <div className="flex h-full bg-canvas">
        {phone && menuOpen && (
          <div
            aria-hidden
            onClick={() => setMenuOpen(false)}
            className="fixed inset-0 z-30 bg-ink/30"
          />
        )}
        <aside
          aria-label="Main navigation"
          inert={phone && !menuOpen}
          className={cn(
            "flex shrink-0 flex-col border-r border-line bg-white",
            phone
              ? cn(
                  "fixed inset-y-0 left-0 z-40 w-[17.5rem] max-w-[85vw] transition-transform duration-200",
                  menuOpen ? "translate-x-0 shadow-xl" : "-translate-x-full",
                )
              : cn(
                  "transition-[width] duration-200",
                  collapsed ? "w-[4.5rem]" : "w-[17.5rem]",
                ),
            immersive && "hidden",
          )}
        >
          <div
            className={cn(
              "flex items-center pb-6 pt-7",
              collapsed ? "flex-col gap-4 px-3" : "gap-2 pl-7 pr-4",
            )}
          >
            <Link
              to="/"
              title={collapsed ? "Portfolio" : undefined}
              className={cn(
                "min-w-0",
                collapsed ? "grid place-items-center" : "flex-1",
              )}
            >
              {collapsed ? (
                <img src={markUrl} alt="Cognecto" className="size-7" />
              ) : (
                <>
                  <img src={logoUrl} alt="Cognecto" className="h-6 w-auto" />
                  <p className="mt-1.5 truncate text-xs text-muted">
                    {me?.tenant?.name}
                  </p>
                </>
              )}
            </Link>
            {phone ? (
              <button
                type="button"
                onClick={() => setMenuOpen(false)}
                aria-label="Close menu"
                title="Close menu"
                className="grid size-9 shrink-0 place-items-center rounded-xl text-slate-500 hover:bg-slate-50 hover:text-ink"
              >
                <X className="size-5" strokeWidth={1.75} />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setCollapsed(!collapsed)}
                aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
                aria-expanded={!collapsed}
                title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
                className="grid size-9 shrink-0 place-items-center rounded-xl text-slate-500 hover:bg-slate-50 hover:text-ink"
              >
                {collapsed ? (
                  <PanelLeftOpen className="size-5" strokeWidth={1.75} />
                ) : (
                  <PanelLeftClose className="size-5" strokeWidth={1.75} />
                )}
              </button>
            )}
          </div>

          <SidebarContext.Provider value={collapsed}>
            <ScrollingNav className={collapsed ? "px-3" : "px-4"}>
              <div className="space-y-1">
                <NavItem
                  to="/"
                  active={!!matchRoute({ to: "/" })}
                  icon={LayoutDashboard}
                >
                  Portfolio
                </NavItem>
                {can("tasks", "view") && (
                  <NavItem
                    to="/tasks"
                    active={!!matchRoute({ to: "/tasks" })}
                    icon={ListTodo}
                  >
                    {L("task", "many")}
                  </NavItem>
                )}
                {can("assistant", "view") && (
                  <NavItem
                    to="/analyst"
                    active={!!matchRoute({ to: "/analyst" })}
                    icon={Sparkles}
                  >
                    {L("assistant")}
                  </NavItem>
                )}
                {/* Test companies only (ADR 0028). */}
                {helpEnabled && (
                  <NavItem
                    to="/help"
                    active={!!matchRoute({ to: "/help", fuzzy: true })}
                    icon={LifeBuoy}
                  >
                    Help
                  </NavItem>
                )}
              </div>

              {projects.data &&
                projects.data.length > 0 &&
                (collapsed ? (
                  <button
                    type="button"
                    onClick={() => setCollapsed(false)}
                    aria-label={
                      current
                        ? `${L("project")}: ${current.name}. Expand sidebar to switch`
                        : `Expand sidebar to select a ${L("project").toLowerCase()}`
                    }
                    title={
                      current?.name ?? `Select a ${L("project").toLowerCase()}`
                    }
                    className="mt-6 grid h-11 w-full place-items-center rounded-xl border border-line text-brand-600 hover:border-slate-300"
                  >
                    {current ? (
                      <VerticalIcon
                        vertical={current.vertical}
                        className="size-5"
                      />
                    ) : (
                      <Building2 className="size-5 text-slate-400" />
                    )}
                  </button>
                ) : (
                  <div className="mt-6 px-1">
                    <p className="mb-2 px-2 text-xs font-semibold uppercase tracking-wider text-muted">
                      {L("project")}
                    </p>
                    <Dropdown
                      ariaLabel="Switch project"
                      size="lg"
                      placeholder={`Select a ${L("project").toLowerCase()}`}
                      value={current?.id ?? null}
                      onChange={(id) =>
                        navigate({
                          to: "/projects/$projectId",
                          params: { projectId: id },
                        })
                      }
                      options={projects.data.map((p) => ({
                        value: p.id,
                        label: p.name,
                        hint: [p.code, p.city].filter(Boolean).join(" · "),
                        icon: (
                          <VerticalIcon
                            vertical={p.vertical}
                            className="size-4"
                          />
                        ),
                      }))}
                    />
                  </div>
                ))}

              {current && (
                <LabelScope vertical={current.vertical}>
                  <ProjectNav projectId={current.id} />
                </LabelScope>
              )}
            </ScrollingNav>
          </SidebarContext.Provider>

          <div
            className={cn("border-t border-line", collapsed ? "mx-3" : "mx-7")}
          />
          <div className={cn("space-y-1 py-4", collapsed ? "px-3" : "px-4")}>
            {settingsHome && (
              <SidebarContext.Provider value={collapsed}>
                <NavItem
                  to={settingsHome.to}
                  active={!!matchRoute({ to: "/settings", fuzzy: true })}
                  icon={Settings}
                >
                  {`${L("tenant")} settings`}
                </NavItem>
              </SidebarContext.Provider>
            )}
            {/* Who is signed in, with log out beside the name, so the footer leaves the navigation room on a laptop screen. */}
            <div
              className={cn(
                "flex items-center",
                collapsed ? "flex-col gap-1" : "gap-1",
              )}
            >
              <div
                title={
                  collapsed
                    ? [me?.identity?.name, roleName].filter(Boolean).join(", ")
                    : undefined
                }
                className={cn(
                  "flex min-w-0 items-center gap-3 py-2 text-[0.9375rem] text-ink",
                  collapsed ? "justify-center" : "flex-1 pl-3",
                )}
              >
                <UserRound
                  className="size-5 shrink-0 text-slate-500"
                  strokeWidth={1.75}
                />
                {!collapsed && (
                  <div className="min-w-0">
                    <p className="truncate">{me?.identity?.name}</p>
                    <p className="truncate text-xs text-muted">{roleName}</p>
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={logout}
                aria-label="Log out"
                title={collapsed ? "Log out" : undefined}
                className={cn(
                  "flex shrink-0 items-center gap-1.5 rounded-xl text-slate-500 hover:bg-slate-50 hover:text-ink",
                  collapsed
                    ? "h-10 w-full justify-center"
                    : "h-9 px-2.5 text-[0.8125rem] font-medium",
                )}
              >
                <LogOut
                  className={collapsed ? "size-5" : "size-4"}
                  strokeWidth={1.75}
                />
                {!collapsed && "Log out"}
              </button>
            </div>
          </div>
        </aside>

        <MobileNavContext.Provider value={phone ? openMenu : null}>
          <main className="min-w-0 flex-1 overflow-y-auto">
            {current ? (
              <LabelScope vertical={current.vertical}>
                <Outlet />
                <RecordThreadDrawer />
                <GapConflictDialog />
              </LabelScope>
            ) : (
              <>
                <Outlet />
                <GapConflictDialog />
              </>
            )}
          </main>
          {/* On every screen but its own page, and not over a screen that fills the window. */}
          {can("assistant", "view") && !immersive && pathname !== "/analyst" && (
            <ChatWidget projectId={current?.id} />
          )}
        </MobileNavContext.Provider>
      </div>
    </LabelScope>
  );
}

function ProjectNav({ projectId }: { projectId: string }) {
  const matchRoute = useMatchRoute();
  const L = useLabels();
  const { can, sees } = useAccess();
  const collapsed = useContext(SidebarContext);
  const [closed, setGroupClosed] = useClosedNavGroups();
  const isActive = (item: ProjectNavItem) =>
    !!matchRoute({ to: item.to, params: { projectId }, fuzzy: item.fuzzy });
  // Screens the role cannot use are left out (ADR 0019), and so is a group left empty.
  const sections = PROJECT_NAV.map((s) => ({
    ...s,
    items: s.items.filter(
      (i) =>
        (!i.module || can(i.module, "view")) &&
        (!i.anyOf || i.anyOf.some(sees)),
    ),
  })).filter((s) => s.items.length > 0);
  // Opening a screen in a closed group, by its address or a link elsewhere, opens that group so the screen shows.
  const activeGroup = sections.find((s) => s.items.some(isActive))?.labelKey;
  useEffect(() => {
    if (activeGroup && closed.has(activeGroup))
      setGroupClosed(activeGroup, false);
  }, [activeGroup, closed, setGroupClosed]);
  return (
    <div className="mt-3">
      {sections.map((section, index) => {
        const key = section.labelKey;
        // The icon rail has no headers to toggle, so it always shows every screen.
        const open = !key || collapsed || !closed.has(key);
        const listId = key ? `project-nav-${key}` : undefined;
        return (
          <div
            key={key ?? `loose-${index}`}
            role={key ? "group" : undefined}
            aria-label={key ? L(key) : undefined}
            className={cn(index > 0 && "mt-3 [@media(max-height:1000px)]:mt-1")}
          >
            {key &&
              (collapsed ? (
                <div className="mx-2 mb-2 border-t border-line" />
              ) : (
                <button
                  type="button"
                  aria-expanded={open}
                  aria-controls={listId}
                  onClick={() => setGroupClosed(key, open)}
                  className="flex w-full items-center justify-between rounded-lg px-3 py-0.5 text-[0.6875rem] font-semibold uppercase tracking-wider text-muted outline-none hover:text-ink focus-visible:ring-2 focus-visible:ring-brand-500"
                >
                  {L(key)}
                  <ChevronDown
                    aria-hidden
                    className={cn(
                      "size-3.5 transition-transform",
                      !open && "-rotate-90",
                    )}
                    strokeWidth={2}
                  />
                </button>
              ))}
            {open && (
              <div id={listId} className="space-y-0.5 [@media(max-height:1000px)]:space-y-0">
                {section.items.map((item) => (
                  <NavItem
                    key={item.to}
                    to={item.to}
                    params={{ projectId }}
                    active={isActive(item)}
                    icon={item.icon}
                  >
                    {item.labelKey
                      ? L(item.labelKey, item.labelForm ?? "many")
                      : item.label}
                  </NavItem>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

/**
 * The navigation between the logo and the footer. On a short screen it scrolls inside its own area; white fades at its
 * edges show there is more above or below, so an item the edge cuts through fades out instead of looking clipped, and
 * the screen open is kept in view.
 */
function ScrollingNav({
  className,
  children,
}: {
  className: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLElement>(null);
  const [edges, setEdges] = useState({ above: false, below: false });
  useEffect(() => {
    const nav = ref.current;
    if (!nav) return;
    const update = () => {
      const next = {
        above: nav.scrollTop > 1,
        below: nav.scrollTop + nav.clientHeight < nav.scrollHeight - 1,
      };
      setEdges((e) =>
        e.above === next.above && e.below === next.below ? e : next,
      );
    };
    update();
    nav.addEventListener("scroll", update, { passive: true });
    const observer = new ResizeObserver(update);
    observer.observe(nav);
    for (const child of nav.children) observer.observe(child);
    return () => {
      nav.removeEventListener("scroll", update);
      observer.disconnect();
    };
  }, []);
  return (
    <div className="relative min-h-0 flex-1">
      <nav
        ref={ref}
        className={cn(
          "h-full scroll-py-4 overflow-y-auto overflow-x-hidden pb-3",
          className,
        )}
      >
        <div>{children}</div>
      </nav>
      <div
        aria-hidden
        className={cn(
          "pointer-events-none absolute inset-x-0 top-0 h-8 bg-gradient-to-b from-white from-25% to-transparent transition-opacity",
          edges.above ? "opacity-100" : "opacity-0",
        )}
      />
      <div
        aria-hidden
        className={cn(
          "pointer-events-none absolute inset-x-0 bottom-0 h-10 bg-gradient-to-t from-white from-30% to-transparent transition-opacity",
          edges.below ? "opacity-100" : "opacity-0",
        )}
      />
    </div>
  );
}

const SIDEBAR_KEY = "pmis.sidebar.collapsed";
const NAV_GROUPS_KEY = "pmis.sidebar.closedGroups";

/** The project navigation groups closed by their header. Remembered per browser, the same for every project. */
function useClosedNavGroups() {
  const [closed, setClosed] = useState<ReadonlySet<string>>(() => {
    try {
      const stored: unknown = JSON.parse(
        localStorage.getItem(NAV_GROUPS_KEY) ?? "[]",
      );
      return new Set(
        Array.isArray(stored)
          ? stored.filter((k) => typeof k === "string")
          : [],
      );
    } catch {
      return new Set();
    }
  });
  useEffect(() => {
    localStorage.setItem(NAV_GROUPS_KEY, JSON.stringify([...closed]));
  }, [closed]);
  const setGroupClosed = useCallback((key: string, isClosed: boolean) => {
    setClosed((prev) => {
      if (prev.has(key) === isClosed) return prev;
      const next = new Set(prev);
      if (isClosed) next.add(key);
      else next.delete(key);
      return next;
    });
  }, []);
  return [closed, setGroupClosed] as const;
}

/** Whether the sidebar shows as an icon rail. Remembered per browser. */
function useSidebarCollapsed() {
  const [collapsed, setCollapsed] = useState(
    () => localStorage.getItem(SIDEBAR_KEY) === "1",
  );
  useEffect(() => {
    localStorage.setItem(SIDEBAR_KEY, collapsed ? "1" : "0");
  }, [collapsed]);
  return [collapsed, setCollapsed] as const;
}

const SidebarContext = createContext(false);

/**
 * Opens the navigation menu on a phone; null on a wider screen, where the sidebar is always there. The page header
 * (Page.tsx) shows its menu button only when this is set.
 */
export const MobileNavContext = createContext<(() => void) | null>(null);

function NavItem({
  to,
  params,
  active,
  icon: Icon,
  children,
}: {
  to: string;
  params?: Record<string, string>;
  active: boolean;
  icon: typeof LayoutDashboard;
  children: ReactNode;
}) {
  const collapsed = useContext(SidebarContext);
  const ref = useRef<HTMLAnchorElement>(null);
  // The screen open stays in view when the navigation scrolls (a short screen).
  useEffect(() => {
    if (active) ref.current?.scrollIntoView({ block: "nearest" });
  }, [active]);
  return (
    <Link
      ref={ref}
      to={to}
      params={params}
      title={collapsed && typeof children === "string" ? children : undefined}
      className={cn(
        // Selected shows as the pastel fill; the outline is for keyboard focus only.
        // Tighter on a laptop-height screen, so the whole navigation still fits above the footer.
        "flex items-center gap-3 rounded-xl py-1.5 text-[0.9375rem] outline-none focus-visible:ring-2 focus-visible:ring-brand-500 [@media(max-height:1000px)]:py-[3px]",
        collapsed ? "justify-center" : "px-3",
        active
          ? "bg-brand-50 font-medium text-brand-600"
          : "text-ink hover:bg-slate-50",
      )}
    >
      <Icon
        className={cn(
          "size-5 shrink-0",
          active ? "text-brand-600" : "text-slate-500",
        )}
        strokeWidth={1.75}
      />
      <span className={cn("truncate", collapsed && "sr-only")}>{children}</span>
    </Link>
  );
}

export function VerticalIcon({
  vertical,
  className,
}: {
  vertical: string;
  className?: string;
}) {
  return vertical === "road" ? (
    <RoadIcon className={className} />
  ) : (
    <Building2 className={className} />
  );
}
