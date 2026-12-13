import { type HomeLayout, type HomeScreen, homeWidgets, SENSITIVITY_TAGS, WIDGETS, type WidgetDef, widgetDef, withLabels } from "@pmis/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, Lock } from "lucide-react";
import { useState } from "react";
import { Page } from "@/components/Page";
import { useToast } from "@/components/overlay";
import { Badge, Button, Card, CardBody, CardHeader, ErrorNote, PageLoading } from "@/components/ui";
import { useAccess } from "@/features/auth/session";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { inSentence, useLabels } from "@/lib/labels";
import type { TenantSettings } from "@/lib/types";
import { SettingsTabs } from "./SettingsTabs";

const TAG_TEXT = { contract_money: "contract money", cost: "cost", margin: "margin" } as const;

/**
 * Home screens section of the company settings (ADR 0023): the order of the widgets on the portfolio and the project
 * overview, and which are hidden. Money widgets show only to roles that see their sensitivity tag, whatever the order.
 */
export function HomeLayoutPage() {
  const L = useLabels();
  const canEdit = useAccess().can("settings", "edit");
  const settings = useQuery({ queryKey: ["tenant-settings"], queryFn: () => api.get<TenantSettings>("/settings") });
  return (
    <Page title={`${L("tenant")} settings`} subtitle={`What the home screens show, and in which order. Every ${inSentence(L("user"))} of the ${inSentence(L("tenant"))} gets this layout.${canEdit ? "" : " Your role cannot change it."}`}>
      <SettingsTabs />
      {settings.isLoading ? (
        <PageLoading />
      ) : settings.error ? (
        <ErrorNote error={settings.error} />
      ) : (
        <LayoutEditor key={JSON.stringify(settings.data!.overrides.homeLayout ?? null)} layout={settings.data!.effective.homeLayout} isDefault={!settings.data!.overrides.homeLayout} canEdit={canEdit} />
      )}
    </Page>
  );
}

/** Each screen's widgets in their current order, every catalogue widget included, with its hidden flag. */
const toRows = (layout: HomeLayout, screen: HomeScreen) => {
  const shown = homeWidgets(layout, screen, SENSITIVITY_TAGS) as string[];
  const all = (WIDGETS[screen] as readonly WidgetDef[]).map((w) => w.key);
  // Hidden widgets keep their place in the stored order; ones the order leaves out follow in catalogue order.
  const order = [...layout[screen].order, ...all.filter((k) => !layout[screen].order.includes(k))];
  return order.map((key) => ({ key, hidden: !shown.includes(key) }));
};

function LayoutEditor({ layout, isDefault, canEdit }: { layout: HomeLayout; isDefault: boolean; canEdit: boolean }) {
  const L = useLabels();
  const qc = useQueryClient();
  const toast = useToast();
  const [initial] = useState(() => ({ portfolio: toRows(layout, "portfolio"), project: toRows(layout, "project") }));
  const [rows, setRows] = useState(initial);
  const dirty = JSON.stringify(rows) !== JSON.stringify(initial);
  const next: HomeLayout = {
    portfolio: { order: rows.portfolio.map((r) => r.key), hidden: rows.portfolio.filter((r) => r.hidden).map((r) => r.key) },
    project: { order: rows.project.map((r) => r.key), hidden: rows.project.filter((r) => r.hidden).map((r) => r.key) },
  };
  const done = async (message: string) => {
    toast("ok", message);
    // Every screen may show widgets. A read still in flight from before the save (a slow home screen) would land after
    // the invalidation and be taken as fresh, showing the old layout: cancel those first, then read again.
    await qc.cancelQueries();
    await qc.invalidateQueries();
  };
  const save = useMutation({
    mutationFn: () => api.patch<TenantSettings>("/settings", { set: { homeLayout: next } }),
    onSuccess: () => done("Home screen layout saved"),
    onError: (e) => toast("error", e.message),
  });
  const reset = useMutation({
    mutationFn: () => api.patch<TenantSettings>("/settings", { reset: ["homeLayout"] }),
    onSuccess: () => done("Home screens back to the default layout"),
    onError: (e) => toast("error", e.message),
  });
  const move = (screen: HomeScreen, i: number, by: -1 | 1) =>
    setRows((r) => {
      const list = [...r[screen]];
      const [w] = list.splice(i, 1);
      list.splice(i + by, 0, w!);
      return { ...r, [screen]: list };
    });
  const toggle = (screen: HomeScreen, key: string) => setRows((r) => ({ ...r, [screen]: r[screen].map((x) => (x.key === key ? { ...x, hidden: !x.hidden } : x)) }));
  const titles: Record<HomeScreen, { title: string; subtitle: string }> = {
    portfolio: { title: "Portfolio", subtitle: `Every ${inSentence(L("user"))}'s first screen, across the ${inSentence(L("project", "many"))} they can open. Full-width widgets go across the top, then the main and side columns.` },
    project: { title: `${L("project")} overview`, subtitle: `Each ${inSentence(L("project"))}'s home. Half-width widgets share a row two by two.` },
  };
  return (
    <>
      {(["portfolio", "project"] as const).map((screen) => (
        <Card key={screen}>
          <CardHeader title={titles[screen].title} subtitle={titles[screen].subtitle} actions={isDefault ? <Badge tone="neutral">Default</Badge> : <Badge tone="brand">Set by your {inSentence(L("tenant"))}</Badge>} />
          <CardBody className="pt-1">
            <ol className="divide-y divide-line" aria-label={`${titles[screen].title} widgets`}>
              {rows[screen].map((r, i) => {
                const def = widgetDef(screen, r.key)!;
                const title = withLabels(def.title, L);
                return (
                  <li key={r.key} className={cn("flex items-center gap-4 py-3", r.hidden && "opacity-60")} aria-label={title}>
                    <span className="tabular w-6 shrink-0 text-right text-sm text-muted">{i + 1}</span>
                    <div className="min-w-0 flex-1">
                      <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                        {title}
                        <Badge tone="neutral">{def.area === "full" ? "Full width" : def.area === "half" ? "Half width" : def.area === "main" ? "Main column" : "Side column"}</Badge>
                        {def.needs && (
                          <span className="inline-flex items-center gap-1 text-[0.8125rem] font-normal text-muted" title="Shown only to roles that see this">
                            <Lock className="size-3.5" /> Needs {TAG_TEXT[def.needs]}
                          </span>
                        )}
                      </p>
                      <p className="text-[0.8125rem] text-muted">{withLabels(def.description, L)}</p>
                    </div>
                    <label className="inline-flex shrink-0 items-center gap-2 text-sm">
                      <input type="checkbox" className="size-4 accent-brand-600" checked={!r.hidden} disabled={!canEdit} onChange={() => toggle(screen, r.key)} aria-label={`Show ${title}`} />
                      Shown
                    </label>
                    <div className="flex shrink-0 gap-1">
                      <Button size="sm" variant="ghost" aria-label={`Move ${title} up`} disabled={!canEdit || i === 0} onClick={() => move(screen, i, -1)}>
                        <ArrowUp className="size-4" />
                      </Button>
                      <Button size="sm" variant="ghost" aria-label={`Move ${title} down`} disabled={!canEdit || i === rows[screen].length - 1} onClick={() => move(screen, i, 1)}>
                        <ArrowDown className="size-4" />
                      </Button>
                    </div>
                  </li>
                );
              })}
            </ol>
          </CardBody>
        </Card>
      ))}
      {canEdit && (
        <div className="flex justify-end gap-3">
          {!isDefault && (
            <Button onClick={() => reset.mutate()} loading={reset.isPending}>
              Use the default
            </Button>
          )}
          <Button variant="primary" disabled={!dirty} loading={save.isPending} onClick={() => save.mutate()}>
            Save layout
          </Button>
        </div>
      )}
    </>
  );
}
