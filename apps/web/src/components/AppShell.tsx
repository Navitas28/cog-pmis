import { useQuery } from "@tanstack/react-query";
import { Link, Outlet, useMatchRoute, useNavigate, useParams } from "@tanstack/react-router";
import { Building2, ChevronDown, LayoutGrid, LogOut, Route as RoadIcon } from "lucide-react";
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
      <div className="flex h-full">
        <aside className="flex w-60 shrink-0 flex-col border-r border-line bg-white">
          <div className="flex items-center gap-2.5 border-b border-line px-4 py-3.5">
            <div className="grid size-8 place-items-center rounded-lg bg-brand-600 text-sm font-bold text-white">C</div>
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold">Cognecto PMIS</p>
              <p className="truncate text-xs text-muted">{me?.tenant?.name}</p>
            </div>
          </div>

          <nav className="flex-1 overflow-y-auto px-3 py-3">
            <NavLink to="/" active={!!matchRoute({ to: "/" })} icon={<LayoutGrid className="size-4" />}>
              Portfolio
            </NavLink>

            {projects.data && projects.data.length > 0 && (
              <div className="mt-5">
                <p className="mb-1.5 px-2 text-[11px] font-semibold uppercase tracking-wider text-muted">{L("project")}</p>
                <div className="relative">
                  <select
                    aria-label="Switch project"
                    className="h-9 w-full appearance-none truncate rounded-lg border border-line bg-white pl-2.5 pr-8 text-[13px] font-medium focus:border-brand-500 focus:outline-none"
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
                  <ChevronDown className="pointer-events-none absolute right-2.5 top-2.5 size-4 text-muted" />
                </div>
              </div>
            )}

            {current && (
              <LabelScope vertical={current.vertical}>
                <ProjectNav projectId={current.id} />
              </LabelScope>
            )}
          </nav>

          <div className="flex items-center gap-2.5 border-t border-line px-4 py-3">
            <div className="grid size-8 shrink-0 place-items-center rounded-full bg-brand-50 text-xs font-semibold text-brand-700">
              {me?.identity?.name
                .split(" ")
                .map((w) => w[0])
                .slice(0, 2)
                .join("")}
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-[13px] font-medium">{me?.identity?.name}</p>
              <p className="truncate text-xs text-muted">{me && L(me.role)}</p>
            </div>
            <button onClick={logout} className="rounded-md p-1.5 text-muted hover:bg-slate-100 hover:text-ink" title="Sign out" aria-label="Sign out">
              <LogOut className="size-4" />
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
    <div className="mt-2 space-y-0.5">
      {PROJECT_NAV.map((item) => (
        <NavLink
          key={item.to}
          to={item.to}
          params={{ projectId }}
          active={!!matchRoute({ to: item.to, params: { projectId }, fuzzy: item.fuzzy })}
          icon={<item.icon className="size-4" />}
        >
          {item.labelKey ? L(item.labelKey, "many") : item.label}
        </NavLink>
      ))}
    </div>
  );
}

function NavLink({ to, params, active, icon, children }: { to: string; params?: Record<string, string>; active: boolean; icon: ReactNode; children: ReactNode }) {
  return (
    <Link
      to={to}
      params={params}
      className={cn(
        "flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] font-medium",
        active ? "bg-brand-50 text-brand-700" : "text-slate-600 hover:bg-slate-50 hover:text-ink",
      )}
    >
      {icon}
      <span className="truncate">{children}</span>
    </Link>
  );
}

export function VerticalIcon({ vertical, className }: { vertical: string; className?: string }) {
  return vertical === "road" ? <RoadIcon className={className} /> : <Building2 className={className} />;
}
