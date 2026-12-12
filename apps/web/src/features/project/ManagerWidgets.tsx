import { useNavigate } from "@tanstack/react-router";
import { CalendarClock, Flag, OctagonAlert } from "lucide-react";
import { Badge, Card, CardBody, CardHeader, EmptyState, PillAction } from "@/components/ui";
import { cn } from "@/lib/cn";
import { formatDate } from "@/lib/format";
import { inSentence, useLabels } from "@/lib/labels";
import type { Hindrance, Milestone } from "./home-types";

const SHOWN = 6;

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
