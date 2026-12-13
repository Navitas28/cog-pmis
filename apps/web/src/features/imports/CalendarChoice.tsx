import type { ImportCalendarChoice } from "@pmis/shared";
import { CalendarDays } from "lucide-react";
import { WEEKDAY_SHORT } from "@/features/project-import/words";
import { inSentence, useLabels } from "@/lib/labels";

const days = (workdays: readonly string[]) => workdays.map((d) => WEEKDAY_SHORT[d] ?? d).join(", ");
const holidays = (n: number) => (n === 0 ? "no holidays" : `${n} ${n === 1 ? "holiday" : "holidays"}`);

/**
 * The check step's note when a schedule file's calendar differs from the project's schedule calendar (ADR 0014), with
 * the choice to use the file's calendar for the project on import (as a project import does, ADR 0026). Off unless
 * ticked; people whose role may not change the project see the note only.
 */
export function CalendarChoice({ calendar, checked, onChange }: { calendar: ImportCalendarChoice; checked: boolean; onChange: (v: boolean) => void }) {
  const L = useLabels();
  const project = inSentence(L("project"));
  const { file, project: own } = calendar;
  return (
    <div role="note" aria-label="Calendar" className="flex items-start gap-3 rounded-xl border border-brand-200 bg-brand-50 px-5 py-4 text-sm">
      <CalendarDays className="mt-0.5 size-5 shrink-0 text-brand-600" />
      <div className="min-w-0 flex-1 space-y-2">
        <p>
          <span className="font-medium">The file's calendar is not this {project}'s.</span> The file's "{file.name}" works {days(file.workdays)}, {file.hoursPerDay} hours a day, with {holidays(file.holidays)}. The{" "}
          {project}'s "{own.name}" works {days(own.workdays)}, with {holidays(own.holidays)}. Dates and delays are counted in working days of the {project}'s calendar.
        </p>
        {calendar.canAdopt ? (
          <label className="flex w-fit cursor-pointer items-center gap-2 font-medium">
            <input type="checkbox" className="size-4 accent-brand-600" checked={checked} onChange={(e) => onChange(e.target.checked)} />
            Use the file's calendar for this {project}
          </label>
        ) : (
          <p className="text-muted">Your role cannot change the {project}'s calendar; the import keeps it.</p>
        )}
      </div>
    </div>
  );
}
