import { useNavigate } from "@tanstack/react-router";
import { AlertTriangle, CalendarClock, CircleCheck, Flag, OctagonAlert } from "lucide-react";
import { Badge, Card, CardBody, CardHeader, EmptyState, PillAction, ProgressBar } from "@/components/ui";
import { cn } from "@/lib/cn";
import { formatDate } from "@/lib/format";
import { inSentence, useLabels } from "@/lib/labels";
import type { Hindrance, Milestone, ProjectSetup } from "./home-types";
import { PROJECT_SETUP_ID, setupView } from "./project-setup";

const SHOWN = 6;

/**
 * Project setup (ADR 0023, 0026): what the project still lacks, by the area where each gap is fixed, with a link to the
 * filtered screen for each. Blocking gaps say which actions they stop; the passed checks close the list so the counts
 * add up. Hidden once nothing is missing.
 */
export function ProjectSetupCard({ projectId, setup }: { projectId: string; setup: ProjectSetup | null }) {
  const L = useLabels();
  const navigate = useNavigate();
  const v = setupView(setup, L);
  if (!v) return null;
  return (
    // The project header's "Setup incomplete" pill scrolls here; the margin keeps the title clear of the sticky header.
    <Card id={PROJECT_SETUP_ID} className="scroll-mt-28">
      <CardHeader
        title={`${L("project")} setup`}
        subtitle={
          <>
            <span className="block">Some data is missing, for example because the {inSentence(L("project"))} came from a schedule file.</span>
            <span className="block">{v.guidance}</span>
          </>
        }
      />
      <CardBody className="pt-2">
        <ul className="mb-4 flex flex-wrap items-center gap-2" aria-label="Setup checks">
          {v.counts.blocking && (
            <li>
              <Badge tone="bad" className="items-start whitespace-normal rounded-xl">
                <OctagonAlert className="mt-[0.1875rem] size-3.5 shrink-0" aria-hidden />
                {v.counts.blocking}
              </Badge>
            </li>
          )}
          {v.counts.warnings && (
            <li>
              <Badge tone="warn">
                <AlertTriangle className="size-3.5 shrink-0" aria-hidden />
                {v.counts.warnings}
              </Badge>
            </li>
          )}
          {v.counts.passed && (
            <li>
              <Badge tone="ok">
                <CircleCheck className="size-3.5 shrink-0" aria-hidden />
                {v.counts.passed}
              </Badge>
            </li>
          )}
        </ul>
        <ProgressBar value={v.progress.percent} />
        <p className="tabular mt-2 text-right text-[0.8125rem] text-muted">{v.progress.label}</p>
        <div className={cn("mt-6 grid gap-x-10 gap-y-5", v.groups.length > 1 && "xl:grid-cols-2")}>
          {v.groups.map((g) => (
            <section key={g.area} aria-label={`${L("project")} setup: ${g.title}`} className="min-w-0">
              <h3 className="text-[0.8125rem] font-semibold uppercase tracking-wide text-muted">{g.title}</h3>
              <ul className="mt-1 divide-y divide-line">
                {g.items.map((i) => (
                  <li key={i.rule} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2.5" aria-label={i.message}>
                    <span className={cn("grid size-8 shrink-0 place-items-center rounded-full", i.blocking ? "bg-red-50 text-red-700" : "bg-amber-50 text-amber-700")}>
                      {i.blocking ? <OctagonAlert className="size-4" /> : <AlertTriangle className="size-4" />}
                    </span>
                    <div className="min-w-48 flex-1">
                      <p className="text-sm font-medium text-ink">{i.message}</p>
                      {i.blocks && <p className="text-[0.8125rem] text-muted">{i.blocks}</p>}
                    </div>
                    <PillAction className="ml-11 shrink-0 sm:ml-0" onClick={() => navigate({ to: i.fix.to, params: { projectId }, search: i.fix.search })}>
                      {i.fix.label}
                    </PillAction>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
        {v.passed.length > 0 && (
          <section aria-label={`${L("project")} setup: passed`} className="mt-6 border-t border-line pt-4">
            <h3 className="text-[0.8125rem] font-semibold uppercase tracking-wide text-muted">Passed</h3>
            <ul className="mt-2 flex flex-wrap gap-x-8 gap-y-1.5">
              {v.passed.map((p) => (
                <li key={p.rule} className="flex items-center gap-2 text-[0.8125rem] text-muted">
                  <CircleCheck className="size-4 shrink-0 text-ok" aria-hidden />
                  {p.message}
                </li>
              ))}
            </ul>
          </section>
        )}
      </CardBody>
    </Card>
  );
}

/**
 * Milestones (domain model 19): the last ones reached and the next ones ahead, with the date reached or projected
 * against the plan, from the schedule forecast.
 */
export function MilestonesCard({ projectId, milestones }: { projectId: string; milestones: Milestone[] }) {
  const L = useLabels();
  const navigate = useNavigate();
  const reached = milestones.filter((m) => m.actualDate !== null);
  const ahead = milestones.filter((m) => m.actualDate === null);
  // The latest two reached, then the next ones ahead.
  const shown = [...reached.slice(-2), ...ahead].slice(0, SHOWN);
  const late = ahead.filter((m) => (m.delayDays ?? 0) > 0).length;
  return (
    <Card>
      <CardHeader
        title={L("milestone", "many")}
        subtitle={milestones.length ? `${reached.length} of ${milestones.length} reached${late ? ` · ${late} projected late` : ""}` : undefined}
        actions={<PillAction onClick={() => navigate({ to: "/projects/$projectId/schedule", params: { projectId } })}>Schedule</PillAction>}
      />
      <CardBody className="pt-1">
        {milestones.length === 0 ? (
          <EmptyState icon={Flag} title={`No ${inSentence(L("milestone", "many"))}`} body={`A ${inSentence(L("milestone"))} is an ${inSentence(L("activity"))} that starts and finishes on one day, with no work linked to it.`} />
        ) : (
          <ul className="divide-y divide-line" aria-label={L("milestone", "many")}>
            {shown.map((m) => {
              const done = m.actualDate !== null;
              const delay = m.delayDays ?? 0;
              return (
                <li key={m.id} className="flex items-start gap-3 py-2.5" aria-label={m.name}>
                  <Flag className={cn("mt-0.5 size-4 shrink-0", done ? "text-ok" : delay > 0 ? "text-warn" : "text-brand-600")} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium" title={m.name}>
                      {m.name}
                    </p>
                    <p className="text-[0.8125rem] text-muted">
                      {done ? `Reached ${formatDate(m.actualDate)}` : `Projected ${formatDate(m.projectedDate ?? m.plannedDate)}`} · planned {formatDate(m.plannedDate)}
                    </p>
                  </div>
                  <Badge tone={done ? (delay > 0 ? "neutral" : "ok") : delay > 0 ? (m.critical ? "bad" : "warn") : "ok"} className="shrink-0">
                    {done ? (delay > 0 ? `Reached ${delay} days late` : "Reached") : delay > 0 ? `${delay} days late` : "On time"}
                  </Badge>
                </li>
              );
            })}
          </ul>
        )}
      </CardBody>
    </Card>
  );
}

/**
 * Hindrances (domain model 19): open recovery actions of items behind target because of a hindrance, from the
 * period reviews, soonest due first.
 */
export function HindrancesCard({ projectId, hindrances }: { projectId: string; hindrances: Hindrance[] }) {
  const L = useLabels();
  const navigate = useNavigate();
  const overdue = hindrances.filter((h) => h.task.overdue).length;
  return (
    <Card>
      <CardHeader
        title={L("hindrance", "many")}
        subtitle={hindrances.length ? `${hindrances.length} open${overdue ? ` · ${overdue} overdue` : ""}` : undefined}
        actions={<PillAction onClick={() => navigate({ to: "/projects/$projectId/periods", params: { projectId } })}>Review</PillAction>}
      />
      <CardBody className="pt-1">
        {hindrances.length === 0 ? (
          <p className="py-4 text-sm text-muted">{`No open ${inSentence(L("recovery_action", "many"))} for a ${inSentence(L("hindrance"))}.`}</p>
        ) : (
          <ul className="divide-y divide-line" aria-label={L("hindrance", "many")}>
            {hindrances.slice(0, SHOWN).map((h) => (
              <li key={h.task.id} className="flex items-start gap-3 py-2.5" aria-label={h.recoveryAction}>
                <OctagonAlert className={cn("mt-0.5 size-4 shrink-0", h.task.overdue ? "text-bad" : "text-warn")} />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium">{h.recoveryAction}</p>
                  <p className="truncate text-[0.8125rem] text-muted" title={`${h.itemCode} ${h.itemName} at ${h.locationName}`}>
                    {h.itemCode} {h.itemName} at {h.locationName}
                  </p>
                  <p className="flex items-center gap-1 text-[0.8125rem] text-muted">
                    <CalendarClock className="size-3.5" /> {h.task.assigneeName ?? "-"} · due {formatDate(h.task.dueDate)}
                  </p>
                </div>
                <Badge tone={h.task.overdue ? "bad" : "neutral"} className="shrink-0">
                  {h.task.overdue ? "Overdue" : "Open"}
                </Badge>
              </li>
            ))}
          </ul>
        )}
      </CardBody>
    </Card>
  );
}
