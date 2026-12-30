/**
 * Terminology: fixed internal keys, configurable display labels.
 * Resolution order: project override > tenant override > vertical pack > system default.
 * See docs/adr/0003-keys-and-labels.md.
 */
import { type LabelForms, VERTICAL_PACKS, type VerticalKey } from "./verticals.js";

export const SYSTEM_LABELS: Record<string, LabelForms> = {
  // Core concepts
  tenant: { one: "Company", many: "Companies" },
  customer: { one: "Customer", many: "Customers" },
  vendor: { one: "Vendor", many: "Vendors" },
  party: { one: "Party", many: "Parties" },
  own: { one: "Own company", many: "Own companies" },
  subcontractor: { one: "Subcontractor", many: "Subcontractors" },
  consultant: { one: "Consultant", many: "Consultants" },
  project: { one: "Project", many: "Projects" },
  portfolio_group: { one: "Region", many: "Regions" },
  location: { one: "Location", many: "Locations" },
  contract: { one: "Contract", many: "Contracts" },
  boq: { one: "BOQ", many: "BOQs" },
  boq_item: { one: "BOQ item", many: "BOQ items" },
  sub_item: { one: "Sub-item", many: "Sub-items" },
  boq_group: { one: "BOQ group", many: "BOQ groups" },
  // The unit of measure of a BOQ item (m3, nos); not the "unit" node type of a building.
  measure_unit: { one: "Unit", many: "Units" },
  allocation: { one: "Allocation", many: "Allocations" },
  activity: { one: "Activity", many: "Activities" },
  baseline: { one: "Baseline", many: "Baselines" },
  progress_entry: { one: "Progress update", many: "Progress updates" },
  observation: { one: "AI observation", many: "AI observations" },
  ai_estimate: { one: "AI estimate", many: "AI estimates" },
  site_team: { one: "Site team", many: "Site teams", short: "Site" },
  item_position: { one: "Item position", many: "Item position" },
  cash_flow: { one: "Cash flow", many: "Cash flows" },
  cash_forecast: { one: "Cash forecast", many: "Cash forecast" },
  period: { one: "Period", many: "Periods" },
  target: { one: "Target", many: "Targets" },
  period_review: { one: "Period review", many: "Period reviews" },
  variance_reason: { one: "Variance reason", many: "Variance reasons" },
  recovery_action: { one: "Recovery action", many: "Recovery actions" },
  hindrance: { one: "Hindrance", many: "Hindrances" },
  milestone: { one: "Milestone", many: "Milestones" },
  task: { one: "Task", many: "Tasks" },
  comment: { one: "Comment", many: "Comments" },
  notification: { one: "Notification", many: "Notifications" },
  approval: { one: "Approval", many: "Approvals" },
  variation: { one: "Variation", many: "Variations" },
  snag: { one: "Snag", many: "Snags" },
  statutory_approval: { one: "Statutory approval", many: "Statutory approvals" },
  statutory_document: { one: "Statutory document", many: "Statutory documents" },
  authority: { one: "Authority", many: "Authorities" },
  daily_report: { one: "Daily report", many: "Daily reports" },
  daily_note: { one: "Daily note", many: "Daily notes" },
  design: { one: "Design", many: "Designs" },
  design_file: { one: "Design file", many: "Design files" },
  drawing: { one: "Drawing", many: "Drawings" },
  design_freeze: { one: "Design freeze", many: "Design freezes" },
  running_bill: { one: "Running bill", many: "Running bills", short: "RA bill" },
  measurement_book: { one: "Measurement book", many: "Measurement book", short: "MB" },
  payment_terms: { one: "Payment terms", many: "Payment terms" },
  certification_reason: { one: "Certification reason", many: "Certification reasons" },
  receipt: { one: "Receipt", many: "Receipts" },
  purchase_request: { one: "Purchase request", many: "Purchase requests", short: "PR" },
  vendor_proposal: { one: "Vendor proposal", many: "Vendor proposals" },
  vendor_order: { one: "Vendor order", many: "Vendor orders", short: "PO" },
  vendor_invoice: { one: "Vendor invoice", many: "Vendor invoices" },
  vendor_payment: { one: "Vendor payment", many: "Vendor payments" },
  expense: { one: "Expense", many: "Expenses" },
  order_stage: { one: "Order", many: "Order" },
  client_billing: { one: "Client billing", many: "Client billing" },
  client_proposal: { one: "Client proposal", many: "Client proposals" },
  client_order: { one: "Client order", many: "Client orders" },
  client_invoice: { one: "Client invoice", many: "Client invoices" },
  client_payment: { one: "Client payment", many: "Client payments" },
  retention: { one: "Retention", many: "Retention" },
  chainage: { one: "Chainage", many: "Chainages", short: "Ch." },
  layer: { one: "Layer", many: "Layers" },
  // Sides of linear work
  lhs: { one: "LHS", many: "LHS" },
  rhs: { one: "RHS", many: "RHS" },
  both: { one: "Both sides", many: "Both sides" },
  stage: { one: "Stage", many: "Stages" },
  category: { one: "Category", many: "Categories" },

  // Node types (building)
  site: { one: "Site", many: "Sites" },
  building: { one: "Building", many: "Buildings" },
  tower: { one: "Tower", many: "Towers" },
  floor: { one: "Floor", many: "Floors" },
  unit: { one: "Unit", many: "Units" },
  zone: { one: "Zone", many: "Zones" },

  // Node types (road)
  package: { one: "Package", many: "Packages" },
  stretch: { one: "Stretch", many: "Stretches" },
  segment: { one: "Segment", many: "Segments" },
  structure: { one: "Structure", many: "Structures" },

  // Layers
  subgrade: { one: "Subgrade", many: "Subgrade" },
  gsb: { one: "GSB", many: "GSB" },
  wmm: { one: "WMM", many: "WMM" },
  dbm: { one: "DBM", many: "DBM" },
  bc: { one: "BC", many: "BC" },

  // Item categories (stage lists of a vertical pack; "structure" is also a road node type and shares its label)
  masonry: { one: "Masonry", many: "Masonry" },
  finishes: { one: "Finishes", many: "Finishes" },

  // Stages
  shuttering: { one: "Shuttering", many: "Shuttering" },
  reinforcement: { one: "Reinforcement", many: "Reinforcement" },
  slab_cast: { one: "Slab cast", many: "Slab cast" },
  deshuttering: { one: "De-shuttering", many: "De-shuttering" },
  blockwork: { one: "Blockwork", many: "Blockwork" },
  plaster: { one: "Plaster", many: "Plaster" },
  base_coat: { one: "Base coat", many: "Base coat" },
  finish_coat: { one: "Finish coat", many: "Finish coat" },
  started: { one: "Started", many: "Started" },
  completed: { one: "Completed", many: "Completed" },

  // Work status of a location or a road layer (3D space, panels, legends)
  not_started: { one: "Not started", many: "Not started" },
  in_progress: { one: "In progress", many: "In progress" },
  done: { one: "Done", many: "Done" },
  on_plan: { one: "On plan", many: "On plan" },
  behind_plan: { one: "Behind plan", many: "Behind plan" },
  ahead_of_plan: { one: "Ahead of plan", many: "Ahead of plan" },

  // Road cross-section and shapes (3D space)
  alignment: { one: "Alignment", many: "Alignments" },
  cross_section: { one: "Cross-section", many: "Cross-sections" },
  carriageway: { one: "Carriageway", many: "Carriageways" },
  median: { one: "Median", many: "Medians" },
  shoulder: { one: "Shoulder", many: "Shoulders" },
  footprint: { one: "Footprint", many: "Footprints" },
  // A cut across the road at one chainage, as in "Section at 1+200".
  section_cut: { one: "Section", many: "Sections" },

  // Progress sources
  manual: { one: "Site update", many: "Site updates" },
  import: { one: "Import", many: "Imports" },
  ai_accepted: { one: "AI accepted", many: "AI accepted" },
  measurement: { one: "Measurement", many: "Measurements" },
  ready_to_measure: { one: "Ready to measure", many: "Ready to measure" },

  // Project status
  on_track: { one: "On track", many: "On track" },
  delayed: { one: "Delayed", many: "Delayed" },
  critical: { one: "Critical", many: "Critical" },
  no_value: { one: "No value yet", many: "No value yet" },
  no_plan: { one: "No plan", many: "No plan" },

  // Roles
  admin: { one: "Admin", many: "Admins" },
  project_manager: { one: "Project manager", many: "Project managers" },
  site_engineer: { one: "Site engineer", many: "Site engineers" },

  // Access control (ADR 0019)
  role: { one: "Role", many: "Roles" },
  user: { one: "User", many: "Users" },
  schedule: { one: "Schedule", many: "Schedules" },
  progress: { one: "Progress", many: "Progress" },
  settings: { one: "Settings", many: "Settings" },
  company_settings: { one: "Company settings", many: "Company settings" },
  project_settings: { one: "Project settings", many: "Project settings" },

  // Project navigation groups
  nav_plan: { one: "Plan", many: "Plan" },
  nav_execution: { one: "Execution", many: "Execution" },
  nav_commercial: { one: "Commercial", many: "Commercial" },
  nav_procurement: { one: "Procurement", many: "Procurement" },
  assistant: { one: "Cortex Analyst", many: "Cortex Analyst" },
  integration: { one: "Integration", many: "Integrations" },
  contract_money: { one: "Contract rates and amounts", many: "Contract rates and amounts" },
  cost: { one: "Budget and cost", many: "Budget and cost" },
  margin: { one: "Margin", many: "Margins" },
};

export type LabelOverrides = Record<string, Partial<LabelForms>>;

export interface LabelContext {
  vertical?: VerticalKey | null;
  tenant?: LabelOverrides;
  project?: LabelOverrides;
}

/** Resolves the label for a key. Unknown keys fall back to a readable form of the key itself. */
export function resolveLabel(key: string, ctx: LabelContext = {}, form: "one" | "many" | "short" = "one"): string {
  const layers: (Partial<LabelForms> | undefined)[] = [
    ctx.project?.[key],
    ctx.tenant?.[key],
    ctx.vertical ? VERTICAL_PACKS[ctx.vertical].labels[key] : undefined,
    SYSTEM_LABELS[key],
  ];
  for (const l of layers) {
    if (!l) continue;
    if (form === "short" && l.short) return l.short;
    const v = form === "many" ? l.many : l.one;
    if (v) return v;
    if (form === "short" && l.one) return l.one;
  }
  return key.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());
}

/** A label for use inside a sentence: "Location" becomes "location", but "AI estimate" and "BOQ item" keep their acronym. */
export function inSentence(label: string): string {
  const first = label.split(" ")[0] ?? "";
  return first.length > 1 && first === first.toUpperCase() ? label : label.charAt(0).toLowerCase() + label.slice(1);
}

/**
 * Fills the {key} and {key:many} placeholders of a fixed text with labels, as they read inside a sentence, and starts
 * the text with a capital. For help texts kept in shared config: "{variation:many} and their lines" reads
 * "Variations and their lines", or "Change orders and their lines" where variations are called change orders.
 */
export function withLabels(text: string, label: (key: string, form: "one" | "many") => string): string {
  const out = text.replace(/\{(\w+)(?::(one|many))?\}/g, (_, key: string, form?: "one" | "many") => inSentence(label(key, form ?? "one")));
  return out.charAt(0).toUpperCase() + out.slice(1);
}

/**
 * withLabels for a text with a {name} placeholder, the one record's own name ("{name} has no value"): the labels are
 * filled around it and the name goes in as it is, never read for label keys itself.
 */
export function withLabelsAndName(text: string, label: (key: string, form: "one" | "many") => string, name: string): string {
  return text
    .split("{name}")
    .map((part) => withLabels(part, label))
    .join(name);
}
