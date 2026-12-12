import { COST_CURVE_LABELS, COST_CURVES } from "../cost-curves.js";
import { defineEntity } from "./definition.js";

const STATUSES = ["not_started", "in_progress", "done"] as const;

/**
 * A schedule activity (domain model 11). Activities form an outline by WBS code; summaries add up their children.
 * Dates are the activity's own plan; baseline, actual and projected dates and the value of linked work are the
 * system's. Duration, location and BOQ items are read by an import only: duration gives a missing finish, location and
 * items link the activity to allocations.
 */
export const ACTIVITY_DEFINITION = defineEntity({
  key: "activity",
  labelKey: "activity",
  title: "{schedule}",
  fileName: "schedule",
  module: "schedule",
  scope: "project",
  businessKey: ["wbs"],
  tree: { depthField: "depth", leafField: "isLeaf", indentField: "name" },
  search: ["wbs", "name", "owner"],
  customFields: null,
  fields: [
    { key: "wbs", label: "WBS", type: "text", source: "input", required: true, validation: { maxLength: 60 }, width: 10, aliases: ["wbs code", "wbs no", "outline number", "activity id", "activity code", "task id", "id", "s no", "sl no", "sr no"], help: "Outline code such as 1.2.3; the parent is the code without its last part" },
    { key: "name", label: "{activity}", type: "text", source: "input", required: true, validation: { maxLength: 500 }, width: 48, aliases: ["activity name", "task name", "task", "description", "name", "particulars"] },
    { key: "plannedStart", label: "Planned start", type: "date", source: "input", width: 13, aliases: ["start", "start date", "planned start date", "plan start"] },
    { key: "plannedFinish", label: "Planned finish", type: "date", source: "input", width: 13, aliases: ["finish", "finish date", "end", "end date", "plan finish", "planned end"] },
    { key: "duration", label: "Duration", type: "text", source: "input", exported: false, width: 10, aliases: ["original duration", "planned duration", "days"], help: "Calendar days from the start, used when the finish is empty: 10, 10 days or 2w" },
    { key: "predecessors", label: "Predecessors", type: "text", source: "input", width: 16, aliases: ["predecessor", "depends on", "dependencies"], help: "WBS codes with an optional type and lag, for example 1.2, 1.3SS+2d" },
    { key: "owner", label: "Owner", type: "text", source: "input", width: 18, aliases: ["responsible", "resource names", "resource", "assigned to", "in charge"] },
    {
      key: "location",
      label: "{location}",
      type: "text",
      source: "input",
      exported: false,
      width: 22,
      aliases: ["location", "locations", "area"],
      help: "A {location} code, or a path of {location:many} names separated by >; links the {activity} to the work assigned there",
    },
    {
      key: "boqItems",
      label: "{boq_item:many}",
      type: "text",
      source: "input",
      exported: false,
      width: 16,
      aliases: ["boq items", "boq item", "boq codes", "boq code", "boq", "items"],
      help: "{boq_item} codes, comma-separated; a parent code covers the ones under it",
    },
    { key: "costCurve", label: "Cost loading", type: "enum", allowed: COST_CURVES, valueLabels: COST_CURVE_LABELS, source: "input", width: 14, help: "Empty follows the item category's curve" },
    { key: "baselineStart", label: "Baseline start", type: "date", source: "system", width: 13 },
    { key: "baselineFinish", label: "Baseline finish", type: "date", source: "system", width: 13 },
    { key: "actualStart", label: "Actual start", type: "date", source: "system", width: 13 },
    { key: "actualFinish", label: "Actual finish", type: "date", source: "system", width: 13 },
    { key: "projectedFinish", label: "Projected finish", type: "date", source: "system", width: 14 },
    { key: "status", label: "Status", type: "enum", allowed: STATUSES, valueLabels: { not_started: "Not started", in_progress: "In progress", done: "Done" }, source: "system", width: 12 },
    { key: "critical", label: "Critical", type: "boolean", source: "system", width: 9 },
    { key: "delayDays", label: "Delay", type: "integer", unit: "day", source: "system", width: 9 },
    { key: "value", label: "Value", type: "money", unit: "currency", source: "system", rollup: "sum", sensitivity: "contract_money", width: 16 },
    { key: "plannedPercent", label: "Planned %", type: "quantity", unit: "percent", source: "system", width: 11 },
    { key: "donePercent", label: "Done %", type: "quantity", unit: "percent", source: "system", width: 10 },
    // Response fields: the outline.
    { key: "depth", label: "Level", type: "integer", source: "system", exported: false },
    { key: "isLeaf", label: "Leaf", type: "boolean", source: "system", exported: false },
  ],
});
