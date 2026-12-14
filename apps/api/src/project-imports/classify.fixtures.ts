import { parseScheduleDocument, type ScheduleActivity, type ScheduleDocument, type ScheduleProject } from "@pmis/shared";

/** One task of a hand-written MS Project outline: its outline number, name and optional fields. */
export type TaskSpec = [outlineNumber: string, name: string, extra?: Partial<ScheduleActivity>];

/**
 * A schedule document as the converter writes it for an MS Project file, from an outline written by hand: ids are
 * 1, 2, 3 in order, parents come from the outline numbers, summaries are the tasks with children, and every leaf is a
 * five-day task linked finish-to-start to the leaf before it unless it says otherwise. Parsed with the S1 schema, so a
 * fixture that breaks the contract fails here.
 */
export function msProjectDocument(tasks: TaskSpec[], opts: { relationships?: boolean } = {}): ScheduleDocument {
  const idOf = new Map(tasks.map(([n], i) => [n, String(i + 1)]));
  const parentOf = (n: string) => (n.includes(".") ? n.slice(0, n.lastIndexOf(".")) : null);
  const hasChildren = new Set(tasks.map(([n]) => parentOf(n)).filter((p): p is string => p !== null));
  const activities: ScheduleActivity[] = tasks.map(([n, name, extra], i) => {
    const parent = parentOf(n);
    return {
      id: String(i + 1),
      parentId: parent ? idOf.get(parent) : undefined,
      outlineNumber: n,
      outlineLevel: n.split(".").length,
      name,
      summary: hasChildren.has(n),
      milestone: false,
      start: "2026-01-05T08:00:00",
      finish: "2026-01-09T17:00:00",
      durationHours: 40,
      ...extra,
    };
  });
  const leaves = activities.filter((a) => !a.summary);
  const relationships =
    opts.relationships === false
      ? []
      : leaves.slice(1).flatMap((a, i) => (a.durationHours === 0 || leaves[i]!.durationHours === 0 ? [] : [{ predecessorId: leaves[i]!.id, successorId: a.id, type: "FS" as const, lagHours: 0 }]));
  const project: ScheduleProject = {
    id: "1",
    name: "MPP as per BoQ",
    defaultCalendarId: "1",
    calendars: [{ id: "1", name: "Standard", hoursPerDay: 8, week: [], exceptions: [] }],
    wbs: [],
    activities,
    relationships,
    activityCodes: [],
    udfDefinitions: [],
    resources: [],
    assignments: [],
    baselines: [],
  };
  return parseScheduleDocument({ version: 1, source: { format: "mpp", fileName: "project.mpp" }, projects: [project], warnings: [] });
}

const TOWERS = ["A", "B", "C", "D", "E"];

/** The excavation branch of the sample: trade > BOQ item > tower > sub-item. */
export const EXCAVATION: TaskSpec[] = [
  ["1", "Excavation"],
  ["1.1", "Earthwork excavation in all kinds of soil"],
  ...TOWERS.flatMap((t, i): TaskSpec[] => [
    [`1.1.${i + 1}`, `Tower ${t}`],
    [`1.1.${i + 1}.1`, "Excavation 0 to 1.5 m depth"],
    [`1.1.${i + 1}.2`, "Excavation 1.5 to 3 m depth"],
  ]),
];

/**
 * The concrete branch of the sample: item > floor in the task name, with the sample's spellings (two "Ground floor"
 * cases, the typos "Tird floor" and "Eleven floor", a floor range), then a staging line with no work of its own, and
 * a second group with the same name as the first.
 */
export const CONCRETE: TaskSpec[] = [
  ["2", "Concrete"],
  ["2.1", "RCC slab"],
  ["2.1.1", "RCC slab - Basement"],
  ["2.1.2", "Ground floor"],
  ["2.1.3", "Ground Floor"],
  ["2.1.4", "Ground floor to First Floor"],
  ["2.1.5", "Tird floor"],
  ["2.1.6", "Eleven floor"],
  ["2.1.7", "Terrace"],
  ["2.1.8", "LMR"],
  ["2.2", "Staging upto 3.5 m height", { durationHours: 0 }],
  ["3", "Concrete"],
  ["3.1", "PCC below footings"],
];

/** The reduced sample: both branches, standing in for the converter's output of `docs/samples/project.mpp`. */
export const reducedSample = () => msProjectDocument([...EXCAVATION, ...CONCRETE]);
