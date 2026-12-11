import { useQuery } from "@tanstack/react-query";
import { Link, Outlet, useMatchRoute, useNavigate, useParams } from "@tanstack/react-router";
import { Building2, ChevronDown, LayoutDashboard, LogOut, Route as RoadIcon, UserRound } from "lucide-react";
import type { ReactNode } from "react";
import { useLogout, useMe } from "@/features/auth/session";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { LabelScope, useLabels } from "@/lib/labels";
import type { ProjectSummary } from "@/lib/types";
import { PROJECT_NAV } from "./project-nav";

export function AppShell() {
  const { data: me } = useMe();
  const logout = useLogout();
  const L = useLabels();
  const params = useParams({ strict: false }) as { projectId?: string };
  const projects = useQuery({ queryKey: ["projects"], queryFn: () => api.get<ProjectSummary[]>("/projects") });
  const current = projects.data?.find((p) => p.id === params.projectId);
  const navigate = useNavigate();
  const matchRoute = useMatchRoute();

  return (
    <LabelScope tenant={me?.tenant?.labelOverrides}>
      <div className="flex h-full bg-canvas">
        <aside className="flex w-[280px] shrink-0 flex-col border-r border-line bg-white">
          <Link to="/" className="flex items-center gap-3 px-7 pb-6 pt-7">
            <div className="grid size-9 place-items-center rounded-xl bg-brand-600 text-base font-bold text-white">C</div>
            <div className="min-w-0">
              <p className="truncate text-[19px] font-semibold leading-tight text-brand-600">Cognecto PMIS</p>
              <p className="truncate text-xs text-muted">{me?.tenant?.name}</p>
            </div>
          </Link>

          <nav className="flex-1 overflow-y-auto px-4">
            <NavItem to="/" active={!!matchRoute({ to: "/" })} icon={LayoutDashboard}>
              Portfolio
            </NavItem>

            {projects.data && projects.data.length > 0 && (
              <div className="mt-6 px-1">
                <p className="mb-2 px-2 text-xs font-semibold uppercase tracking-wider text-muted">{L("project")}</p>
                <div className="relative">
                  <select
                    aria-label="Switch project"
                    className="h-11 w-full appearance-none truncate rounded-xl border border-line bg-white pl-3.5 pr-9 text-[15px] font-medium focus:border-brand-500 focus:outline-none focus:ring-3 focus:ring-brand-100"
                    value={current?.id ?? ""}
                    onChange={(e) => e.target.value && navigate({ to: "/projects/$projectId", params: { projectId: e.target.value } })}
                  >
                    {!current && <option value="">Select a project</option>}
                    {projects.data.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                  <ChevronDown className="pointer-events-none absolute right-3 top-3.5 size-4 text-muted" />
                </div>
              </div>
            )}

            {current && (
              <LabelScope vertical={current.vertical}>
                <ProjectNav projectId={current.id} />
              </LabelScope>
            )}
          </nav>

          <div className="mx-7 border-t border-line" />
          <div className="space-y-1 px-4 py-5">
            <div className="flex items-center gap-3 px-3 py-2.5 text-[15px] text-ink">
              <UserRound className="size-5 text-slate-500" strokeWidth={1.75} />
              <div className="min-w-0">
                <p className="truncate">{me?.identity?.name}</p>
                <p className="truncate text-xs text-muted">{me && L(me.role)}</p>
              </div>
            </div>
            <button onClick={logout} className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-[15px] text-ink hover:bg-slate-50">
              <LogOut className="size-5 text-slate-500" strokeWidth={1.75} />
              Log out
            </button>
          </div>
        </aside>

        <main className="min-w-0 flex-1 overflow-y-auto">
          {current ? (
            <LabelScope vertical={current.vertical}>
              <Outlet />
            </LabelScope>
          ) : (
            <Outlet />
          )}
        </main>
      </div>
    </LabelScope>
  );
}

function ProjectNav({ projectId }: { projectId: string }) {
  const matchRoute = useMatchRoute();
  const L = useLabels();
  return (
    <div className="mt-3 space-y-1">
      {PROJECT_NAV.map((item) => (
        <NavItem
          key={item.to}
          to={item.to}
          params={{ projectId }}
          active={!!matchRoute({ to: item.to, params: { projectId }, fuzzy: item.fuzzy })}
          icon={item.icon}
        >
          {item.labelKey ? L(item.labelKey, "many") : item.label}
        </NavItem>
      ))}
    </div>
  );
}

function NavItem({ to, params, active, icon: Icon, children }: { to: string; params?: Record<string, string>; active: boolean; icon: typeof LayoutDashboard; children: ReactNode }) {
  return (
    <Link
      to={to}
      params={params}
      className={cn(
        "flex items-center gap-3 rounded-xl px-3 py-2.5 text-[15px]",
        active ? "bg-brand-50 font-medium text-brand-600" : "text-ink hover:bg-slate-50",
      )}
    >
      <Icon className={cn("size-5", active ? "text-brand-600" : "text-slate-500")} strokeWidth={1.75} />
      <span className="truncate">{children}</span>
    </Link>
  );
}

export function VerticalIcon({ vertical, className }: { vertical: string; className?: string }) {
  return vertical === "road" ? <RoadIcon className={className} /> : <Building2 className={className} />;
}
