import type { ActivityDatesInput, DateSpan } from "@pmis/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { useToast } from "@/components/overlay";
import { Button, Card, CardBody, CardHeader } from "@/components/ui";
import { api, invalidateGaps } from "@/lib/api";
import { formatCount } from "@/lib/format";
import { inSentence, useLabels } from "@/lib/labels";
import type { ActivityRow } from "@/lib/types";
import { changedDates, dateProblems, type DateRow, groupedActivities, NO_PERIOD, rowDates, savedDates, withDate } from "./boq-schedule-dates";
import { DateTable } from "./DateTable";

/** The activities card while planned dates are edited on the page: nothing is saved until "Save", then all at once. */
export function EditDates({ projectId, activities, onClose, onDone }: { projectId: string; activities: ActivityRow[]; onClose: () => void; onDone: () => Promise<void> }) {
  const L = useLabels();
  const toast = useToast();
  const qc = useQueryClient();
  // The schedule as it was when editing started, so a refresh behind it neither drops nor hides an edit.
  const [list] = useState(activities);
  const rows = useMemo<DateRow[]>(() => {
    const codeOf = new Map(list.map((a) => [a.id, a.wbs]));
    return list.map((a) => ({ code: a.wbs, name: a.name, parent: a.parentId ? (codeOf.get(a.parentId) ?? null) : null, depth: a.depth, isSummary: a.isSummary }));
  }, [list]);
  const saved = useMemo(() => savedDates(list), [list]);
  const [dates, setDates] = useState(saved);
  const spans = useMemo(() => rowDates(rows, NO_PERIOD, dates), [rows, dates]);
  const changes = changedDates(list, saved, dates);
  const changedCodes = new Set(changes.map((x) => x.activity.wbs));
  // Only what was changed has to be right: an activity may have come without dates.
  const problems = dateProblems(rows.filter((r) => changedCodes.has(r.code)), undefined, dates);
  const count = (n: number) => `${formatCount(n)} ${inSentence(L("activity", n === 1 ? "one" : "many"))}`;
  const baseline = inSentence(L("baseline"));

  const save = useMutation({
    mutationFn: () => api.patch<{ updated: number }>(`/projects/${projectId}/activities/dates`, { dates: groupedActivities(changes) } satisfies ActivityDatesInput),
    onSuccess: async (r) => {
      toast("ok", `Dates of ${count(r.updated)} saved.`);
      await Promise.all([onDone(), invalidateGaps(qc)]);
      onClose();
    },
    onError: (e) => toast("error", e.message),
  });
  const change = (index: number, field: keyof DateSpan, value: string) => setDates((d) => withDate(rows, NO_PERIOD, d, index, field, value));

  return (
    <Card>
      <CardHeader
        title={`Edit ${inSentence(L("activity"))} dates`}
        subtitle={`Planned dates. A summary's date changes everything under it. A frozen ${baseline} keeps its dates.`}
        actions={
          <div className="flex items-center gap-3">
            <Button disabled={save.isPending} onClick={onClose}>
              Cancel
            </Button>
            <Button variant="primary" loading={save.isPending} disabled={save.isPending || !changes.length || problems.size > 0} onClick={() => save.mutate()}>
              {changes.length ? `Save ${count(changes.length)}` : "Save"}
            </Button>
          </div>
        }
      />
      <CardBody className="space-y-4">
        {problems.size > 0 && (
          <p role="alert" className="text-sm text-bad">
            {problems.size === 1 ? "1 date needs fixing" : `${formatCount(problems.size)} dates need fixing`}. {[...problems][0]![0]}: {inSentence([...problems][0]![1])}.
          </p>
        )}
        <DateTable rows={rows} spans={spans} problems={problems} columns={["Planned start", "Planned end"]} onChange={change} codeOf={(i) => list[i]!.code} />
      </CardBody>
    </Card>
  );
}
