/**
 * Access control (domain model 5, ADR 0019): roles are tenant data with module actions and field visibility.
 * Shared by the API (permission checks, redaction) and the web app (role settings, hiding what a role cannot use).
 */
import { z } from "zod";
import { normalizePhone } from "./phone.js";
import { SENSITIVITY_TAGS, type SensitivityTag } from "./sensitivity.js";

/** The seven actions a role can have on a module. */
export const ACTIONS = ["view", "create", "edit", "delete", "approve", "reject", "export"] as const;
export type Action = (typeof ACTIONS)[number];

export interface ModuleDef {
  key: string;
  /** Label key of the module's name, resolved through the label helper. */
  labelKey: string;
  labelForm: "one" | "many";
  /** The actions that mean something on this module, in ACTIONS order. */
  actions: readonly Action[];
  /** One line for the role screen: what the module covers. Domain words are {label key} placeholders (withLabels). */
  help: string;
}

/**
 * Modules permissions are given on. Each lists only the actions that mean something there.
 * Approve and reject on a module decide approval steps of its records (and accept or reject AI observations).
 * On records with an author (measurements, tasks), the author manages their own drafts with create; edit and delete cover other people's.
 */
export const MODULES = [
  { key: "projects", labelKey: "project", labelForm: "many", actions: ["view", "create", "edit", "export"], help: "{project} list, {project} details, team, {project} {settings} and {party:many}" },
  { key: "locations", labelKey: "location", labelForm: "many", actions: ["view", "create", "edit", "delete", "export"], help: "{location} tree, {site} boundary and alignment" },
  { key: "boq", labelKey: "boq", labelForm: "one", actions: ["view", "create", "edit", "delete", "approve", "reject", "export"], help: "{boq_item:many}, {allocation:many}, imports, confirmation and the {item_position} view" },
  { key: "variations", labelKey: "variation", labelForm: "many", actions: ["view", "create", "edit", "delete", "approve", "reject"], help: "{variation:many} and their lines" },
  { key: "schedule", labelKey: "schedule", labelForm: "one", actions: ["view", "create", "edit", "export"], help: "{activity:many}, imports, links to work and {baseline:many}" },
  { key: "progress", labelKey: "progress_entry", labelForm: "many", actions: ["view", "create"], help: "{progress_entry:many}, photos and {progress} maps" },
  { key: "statutory", labelKey: "statutory_approval", labelForm: "many", actions: ["view", "create", "edit", "delete", "approve", "reject"], help: "{statutory_approval:many} and their {statutory_document:many}; create uploads, approve verifies (never your own upload)" },
  { key: "observations", labelKey: "observation", labelForm: "many", actions: ["view", "create", "approve", "reject"], help: "Review queue of {observation:many}: approve accepts one" },
  { key: "measurements", labelKey: "measurement_book", labelForm: "one", actions: ["view", "create", "edit", "delete", "approve", "reject"], help: "{measurement:many}; create covers your own drafts" },
  { key: "bills", labelKey: "running_bill", labelForm: "many", actions: ["view", "create", "edit", "delete", "approve", "reject"], help: "{running_bill:many}, certification, {receipt:many} and {payment_terms}" },
  { key: "purchase_requests", labelKey: "purchase_request", labelForm: "many", actions: ["view", "create", "edit", "delete", "approve", "reject"], help: "{purchase_request:many}: what site needs, approved before it is ordered" },
  { key: "vendor_proposals", labelKey: "vendor_proposal", labelForm: "many", actions: ["view", "create", "edit", "delete", "approve", "reject"], help: "{vendor_proposal:many} recorded from what {vendor:many} sent" },
  { key: "vendor_orders", labelKey: "vendor_order", labelForm: "many", actions: ["view", "create", "edit", "delete", "approve", "reject", "export"], help: "{vendor_order:many}, what was received and executed, and the {vendor} scope" },
  { key: "vendor_invoices", labelKey: "vendor_invoice", labelForm: "many", actions: ["view", "create", "edit", "delete", "approve", "reject"], help: "{vendor_invoice:many} and credit notes, checked against the order and what was received" },
  { key: "vendor_payments", labelKey: "vendor_payment", labelForm: "many", actions: ["view", "create", "edit", "delete", "approve", "reject"], help: "{vendor_payment:many}: requests and the payment entries that settle {vendor_invoice:many}" },
  { key: "expenses", labelKey: "expense", labelForm: "many", actions: ["view", "create", "edit", "delete", "approve", "reject"], help: "{expense:many} with no order behind them, and their payment" },
  { key: "client_proposals", labelKey: "client_proposal", labelForm: "many", actions: ["view", "create", "edit", "delete", "approve", "reject"], help: "{client_proposal:many} priced from the {boq}, and the {customer}'s decision" },
  { key: "client_orders", labelKey: "client_order", labelForm: "many", actions: ["view", "create", "edit", "delete"], help: "{client_order:many} received from the {customer}" },
  { key: "client_invoices", labelKey: "client_invoice", labelForm: "many", actions: ["view", "create", "edit", "delete", "export"], help: "{client_invoice:many} issued for certified {running_bill:many}, with tax" },
  { key: "client_payments", labelKey: "client_payment", labelForm: "many", actions: ["view", "create"], help: "{client_payment:many} received against {client_invoice:many}" },
  { key: "cash", labelKey: "cash_flow", labelForm: "one", actions: ["view"], help: "{cash_flow} and {cash_forecast}" },
  { key: "snags", labelKey: "snag", labelForm: "many", actions: ["view", "create", "edit", "delete", "approve", "reject", "export"], help: "{snag:many}: create raises your own, edit covers other people's, approve closes, reject sends back" },
  { key: "design", labelKey: "design", labelForm: "one", actions: ["view", "create", "edit", "delete", "approve", "reject"], help: "{design} files and versions: create uploads, edit renames and moves, approve marks reviewed, approves and records a {customer} rejection, reject sends back" },
  { key: "design_freeze", labelKey: "design_freeze", labelForm: "one", actions: ["view", "edit"], help: "Freeze the {design} when every file is approved, and reopen it" },
  { key: "periods", labelKey: "period_review", labelForm: "many", actions: ["view", "create", "edit", "export"], help: "{period:many}, {target:many}, {period_review:many} and their reports" },
  { key: "tasks", labelKey: "task", labelForm: "many", actions: ["view", "edit"], help: "Everyone changes their own {task:many}; edit covers other people's" },
  { key: "assistant", labelKey: "assistant", labelForm: "one", actions: ["view"], help: "Ask questions about the {project:many} the person can open; answers hold only what their role sees" },
  { key: "settings", labelKey: "company_settings", labelForm: "one", actions: ["view", "edit"], help: "{company_settings} and {approval} workflows" },
  { key: "integrations", labelKey: "integration", labelForm: "many", actions: ["view", "create", "delete"], help: "API keys for other systems" },
  { key: "users", labelKey: "user", labelForm: "many", actions: ["view", "create", "edit", "delete"], help: "{user:many}, their {role:many}, and the {role:many} themselves" },
] as const satisfies readonly ModuleDef[];

export type ModuleKey = (typeof MODULES)[number]["key"];
export const MODULE_KEYS = MODULES.map((m) => m.key) as [ModuleKey, ...ModuleKey[]];
export const moduleDef = (key: ModuleKey): ModuleDef => MODULES.find((m) => m.key === key)!;

/** Module actions a role has: module key to its actions. A module left out has none. */
export type Permissions = Partial<Record<ModuleKey, Action[]>>;

/** What the API resolved for the caller: their role, its permissions and field visibility. */
export interface Access {
  role: { key: string; name: string | null; system: boolean };
  /** Sees every project of the tenant without being added to it (domain model 5, layer 2). */
  allProjects: boolean;
  permissions: Permissions;
  fields: SensitivityTag[];
}

export const can = (access: Pick<Access, "permissions"> | null | undefined, module: ModuleKey, action: Action) => !!access?.permissions[module]?.includes(action);
export const sees = (access: Pick<Access, "fields"> | null | undefined, tag: SensitivityTag) => !!access?.fields.includes(tag);

/**
 * A tenant admin manages the tenant's people and roles (edit on the users module). Such members may sign in with a
 * password as well as a phone code (ADR 0016).
 */
export const isTenantAdmin = (access: Pick<Access, "permissions"> | null | undefined) => can(access, "users", "edit");

/**
 * What a role grants that the caller's own access does not: module actions, every project, sensitivity tags.
 * Empty when the role is within the caller's access. A member who manages roles may only create, edit or assign
 * roles within their own access, so managing roles never raises anyone above the person doing it (ADR 0019).
 */
export function accessBeyond(caller: Pick<Access, "allProjects" | "permissions" | "fields">, role: Pick<Access, "allProjects" | "permissions" | "fields">): AccessExcess {
  const actions: { module: ModuleKey; action: Action }[] = [];
  for (const m of MODULES) for (const a of role.permissions[m.key] ?? []) if (!caller.permissions[m.key]?.includes(a)) actions.push({ module: m.key, action: a });
  return { actions, allProjects: role.allProjects && !caller.allProjects, fields: role.fields.filter((t) => !caller.fields.includes(t)) };
}
export interface AccessExcess {
  actions: { module: ModuleKey; action: Action }[];
  allProjects: boolean;
  fields: SensitivityTag[];
}
export const isWithin = (excess: AccessExcess) => !excess.actions.length && !excess.allProjects && !excess.fields.length;

// ---------- System roles ----------

export const SYSTEM_ROLE_KEYS = ["admin", "project_manager", "site_engineer"] as const;
export type SystemRoleKey = (typeof SYSTEM_ROLE_KEYS)[number];
/** Role keys are fixed internal keys: system role keys, or a key made from a custom role's name. */
export type RoleKey = string;
/** The role whose permissions cannot change: it always has every action, every field and every project. */
export const ADMIN_ROLE = "admin";

const every = (m: ModuleKey) => [...moduleDef(m).actions];
const allPermissions = (): Permissions => Object.fromEntries(MODULES.map((m) => [m.key, [...m.actions]]));

export interface RoleDefinition {
  allProjects: boolean;
  permissions: Permissions;
  fields: SensitivityTag[];
}

/**
 * The three roles every tenant starts with. They reproduce the fixed roles that were checked in code before ADR 0019
 * (test/roles-equivalence.test.ts runs the old permission matrix against them).
 * Approve and reject on approvable modules go to every role, as before: the approval workflow names who is asked.
 */
export const SYSTEM_ROLES: Record<SystemRoleKey, RoleDefinition> = {
  admin: { allProjects: true, permissions: allPermissions(), fields: [...SENSITIVITY_TAGS] },
  project_manager: {
    allProjects: false,
    permissions: {
      projects: ["view", "create", "edit", "export"],
      locations: every("locations"),
      boq: every("boq"),
      variations: every("variations"),
      schedule: every("schedule"),
      progress: every("progress"),
      statutory: every("statutory"),
      observations: every("observations"),
      measurements: every("measurements"),
      bills: every("bills"),
      purchase_requests: every("purchase_requests"),
      vendor_proposals: every("vendor_proposals"),
      vendor_orders: every("vendor_orders"),
      vendor_invoices: every("vendor_invoices"),
      vendor_payments: every("vendor_payments"),
      expenses: every("expenses"),
      client_proposals: every("client_proposals"),
      client_orders: every("client_orders"),
      client_invoices: every("client_invoices"),
      client_payments: every("client_payments"),
      cash: ["view"],
      snags: every("snags"),
      design: every("design"),
      design_freeze: every("design_freeze"),
      periods: every("periods"),
      tasks: ["view", "edit"],
      assistant: ["view"],
      settings: ["view"],
    },
    fields: [...SENSITIVITY_TAGS],
  },
  site_engineer: {
    allProjects: false,
    permissions: {
      projects: ["view", "export"],
      locations: ["view", "export"],
      boq: ["view", "approve", "reject", "export"],
      variations: ["view", "approve", "reject"],
      schedule: ["view", "export"],
      progress: ["view", "create"],
      statutory: ["view", "create", "edit", "approve", "reject"],
      observations: ["view", "approve", "reject"],
      measurements: ["view", "create", "approve", "reject"],
      bills: ["view", "approve", "reject"],
      purchase_requests: ["view", "create", "edit", "approve", "reject"],
      vendor_orders: ["view"],
      expenses: ["view", "create", "edit"],
      cash: ["view"],
      // Raises snags and records the fix for vendors, who do not sign in; closing them is left to the project manager.
      snags: ["view", "create", "edit", "export"],
      // Sees the drawings; reviewing and freezing them belong to the project manager and the design team.
      design: ["view"],
      periods: ["view", "export"],
      tasks: ["view"],
      assistant: ["view"],
      settings: ["view"],
    },
    fields: [],
  },
};

export const isSystemRole = (key: string): key is SystemRoleKey => (SYSTEM_ROLE_KEYS as readonly string[]).includes(key);

/** Puts permissions in module and action order, dropping actions a module does not offer and empty modules. */
export function normalizePermissions(p: Permissions): Permissions {
  const out: Permissions = {};
  for (const m of MODULES) {
    const actions = (m.actions as readonly Action[]).filter((a) => p[m.key]?.includes(a));
    if (actions.length) out[m.key] = actions;
  }
  return out;
}

// ---------- Role input ----------

/** A role as an admin saves it. Any action on a module needs view on it; margin needs both money tags it is made of. */
export const roleInput = z
  .object({
    name: z.string().trim().min(1, "Give the role a name").max(60),
    description: z.string().trim().max(300).nullable().optional(),
    allProjects: z.boolean(),
    permissions: z.partialRecord(z.enum(MODULE_KEYS), z.array(z.enum(ACTIONS))),
    fields: z.array(z.enum(SENSITIVITY_TAGS)),
  })
  .superRefine((r, ctx) => {
    for (const [key, actions] of Object.entries(r.permissions) as [ModuleKey, Action[]][]) {
      const def = moduleDef(key);
      const unknown = actions.filter((a) => !(def.actions as readonly Action[]).includes(a));
      if (unknown.length) ctx.addIssue({ code: "custom", path: ["permissions", key], message: `${key} has no ${unknown.join(", ")} action` });
      if (actions.length && !actions.includes("view")) ctx.addIssue({ code: "custom", path: ["permissions", key], message: `Give view on ${key} too: every other action needs it` });
    }
    if (r.fields.includes("margin") && !(r.fields.includes("contract_money") && r.fields.includes("cost"))) {
      ctx.addIssue({ code: "custom", path: ["fields"], message: "Margin is contract value minus cost, so it needs both of those too" });
    }
  });
export type RoleInput = z.infer<typeof roleInput>;

/** Assigns a role to a member. */
export const memberRoleInput = z.object({ role: z.string().min(1).max(60) });

/** The projects a member is added to; replaces the ones the caller can open (domain model 5). */
export const memberProjectsInput = z.object({ projectIds: z.array(z.uuid()).max(500) });

/** Deactivates or reactivates a member. A deactivated member is refused on their next request. */
export const memberActiveInput = z.object({ active: z.boolean() });

/**
 * Adds a person to the tenant (shortcut 68): they sign in with a one-time code sent to the phone (ADR 0016).
 * The phone is stored in E.164 form; the email names them and receives their notifications.
 */
export const memberInput = z.object({
  name: z.string().trim().min(1, "Give their name").max(120),
  phone: z
    .string()
    .trim()
    .min(1, "Give their mobile number: they sign in with a code sent to it")
    .transform((v, ctx) => {
      const e164 = normalizePhone(v);
      if (!e164) {
        ctx.addIssue({ code: "custom", message: "This is not a phone number. Give an Indian mobile number, or + and the country code for another country." });
        return z.NEVER;
      }
      return e164;
    }),
  email: z.string().trim().toLowerCase().pipe(z.email("This is not an email address").max(200)),
  role: z.string().min(1).max(60),
  projectIds: z.array(z.uuid()).max(500).default([]),
});
export type MemberInput = z.infer<typeof memberInput>;

/** A role key from a name: lower case words joined by underscores, as for variance reasons (ADR 0010). */
export function roleKeyFrom(name: string): string {
  const key = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40);
  return key || "role";
}
