import { type INestApplication } from "@nestjs/common";
import { METHOD_METADATA, PATH_METADATA } from "@nestjs/common/constants";
import { ModulesContainer } from "@nestjs/core";
import { type Access, can, SENSITIVITY_TAGS, sees, SYSTEM_ROLE_KEYS, type SystemRoleKey } from "@pmis/shared";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ADAPTER_ONLY, IS_PUBLIC, PERMISSION, type PermissionRule, SIGNED_IN } from "../src/common/request-context";
import { accessOf } from "../src/roles/access";
import { createTestApp } from "./helpers";

/**
 * The seeded system roles reproduce the three fixed roles exactly (backlog E2, ADR 0019).
 * OLD_MATRIX is the @Roles decorator of every endpoint before ADR 0019, frozen here: "any" was open to every role but
 * not to API keys, a role list let admins through as well, and "adapter" in a list let API keys through.
 * The test runs it against the system roles as stored in the seeded tenant.
 */
type OldRule = "public" | "any" | ("admin" | "project_manager" | "site_engineer" | "adapter")[];
const OLD_MATRIX: Record<string, OldRule> = {
  "ApprovalsController.workflows": "any",
  "ApprovalsController.people": ["admin"],
  "ApprovalsController.saveWorkflow": ["admin"],
  "ApprovalsController.resetWorkflow": ["admin"],
  "ApprovalsController.list": "any",
  "ApprovalsController.get": "any",
  "ApprovalsController.decide": "any",
  "ApiKeysController.list": ["admin"],
  "ApiKeysController.create": ["admin"],
  "ApiKeysController.revoke": ["admin"],
  "AuthController.login": "public",
  "AuthController.requestOtp": "public",
  "AuthController.verifyOtp": "public",
  "AuthController.logout": "public",
  "AuthController.me": "any",
  "MeasurementsController.list": "any",
  "MeasurementsController.create": "any",
  "MeasurementsController.get": "any",
  "MeasurementsController.update": "any",
  "MeasurementsController.remove": "any",
  "MeasurementsController.submit": "any",
  "BillsController.terms": "any",
  "BillsController.updateTerms": ["project_manager"],
  "BillsController.list": "any",
  "BillsController.ledger": "any",
  "BillsController.create": ["project_manager"],
  "BillsController.get": "any",
  "BillsController.claims": ["project_manager"],
  "BillsController.remove": ["project_manager"],
  "BillsController.submit": ["project_manager"],
  "BillsController.certify": ["project_manager"],
  "BillsController.receipts": "any",
  "BillsController.addReceipt": ["project_manager"],
  "BoqController.list": "any",
  "BoqController.revisions": "any",
  "BoqController.createItem": ["project_manager"],
  "BoqController.updateItem": ["project_manager"],
  "BoqController.removeItem": ["project_manager"],
  "BoqController.submit": ["project_manager"],
  "BoqController.listAllocations": "any",
  "BoqController.createAllocation": ["project_manager"],
  "BoqController.distribute": ["project_manager"],
  "BoqController.updateAllocation": ["project_manager"],
  "BoqController.removeAllocation": ["project_manager"],
  "CashFlowController.get": "any",
  "CashFlowController.forecast": "any",
  "HomeController.portfolio": "any",
  "LocationsController.list": "any",
  "LocationsController.create": ["project_manager"],
  "LocationsController.update": ["project_manager"],
  "LocationsController.remove": ["project_manager"],
  "LocationsController.duplicate": ["project_manager"],
  "LocationsController.split": ["project_manager"],
  "MediaController.uploads": ["project_manager", "site_engineer", "adapter"],
  "MediaController.complete": ["project_manager", "site_engineer", "adapter"],
  "MediaController.geo": "any",
  "MediaController.file": "any",
  "PhotonController.receive": ["adapter"],
  "PhotonController.feedback": ["adapter"],
  "ObservationsController.list": "any",
  "ObservationsController.sample": ["project_manager"],
  "ObservationsController.accept": ["project_manager", "site_engineer"],
  "ObservationsController.reject": ["project_manager", "site_engineer"],
  "PeriodsController.list": "any",
  "PeriodsController.open": ["project_manager"],
  "PeriodsController.get": "any",
  "PeriodsController.setTargets": ["project_manager"],
  "PeriodsController.report": "any",
  "PeriodsController.close": ["project_manager"],
  "PeriodsController.review": ["project_manager"],
  "ItemPositionController.get": "any",
  "ProgressController.record": ["project_manager", "site_engineer", "adapter"],
  "ProgressController.list": "any",
  "ProgressController.locations": "any",
  "ProgressController.curve": "any",
  "ProgressController.linear": "any",
  "LookupsController.parties": "any",
  "LookupsController.groups": "any",
  "ProjectsController.list": "any",
  "ProjectsController.create": ["project_manager"],
  // Project import (ADR 0026) creates projects: who may create one, the same as above.
  "ProjectImportsController.create": ["project_manager"],
  "ProjectImportsController.list": ["project_manager"],
  "ProjectImportsController.get": ["project_manager"],
  "ProjectImportsController.pick": ["project_manager"],
  "ProjectImportsController.roles": ["project_manager"],
  "ProjectImportsController.commit": ["project_manager"],
  "ProjectImportsController.revert": ["project_manager"],
  "ProjectImportsController.discard": ["project_manager"],
  "ProjectsController.get": "any",
  "ProjectsController.members": "any",
  "ScheduleController.forecast": "any",
  "ScheduleController.list": "any",
  "ScheduleController.links": "any",
  "ScheduleController.setLinks": ["project_manager"],
  "ScheduleController.baselines": "any",
  "ScheduleController.freeze": ["project_manager"],
  "SettingsController.tenant": "any",
  "SettingsController.updateTenant": ["admin"],
  "SettingsController.project": "any",
  "SettingsController.updateProject": ["project_manager"],
  "SpatialController.get": "any",
  "SpatialController.site": ["project_manager"],
  "SpatialController.alignment": ["project_manager"],
  "TasksController.list": "any",
  "TasksController.update": "any",
  "VariationsController.list": "any",
  "VariationsController.create": ["project_manager"],
  "VariationsController.get": "any",
  "VariationsController.update": ["project_manager"],
  "VariationsController.remove": ["project_manager"],
  "VariationsController.addLine": ["project_manager"],
  "VariationsController.removeLine": ["project_manager"],
  "VariationsController.decideLine": "any",
  "VariationsController.submit": ["project_manager"]
};

/** Endpoints added with or after ADR 0019, with who may call them. */
const NEW_ENDPOINTS: Record<string, OldRule> = {
  // Cortex Analyst (ADR 0044): every system role; its answers hold only what the role sees.
  "AssistantController.ask": "any",
  "AssistantController.models": "any",
  "AssistantController.questions": "any",
  // Its conversations (ADR 0045): each person only their own, checked in the service; usage for an admin only, likewise.
  "AssistantController.conversations": "any",
  "AssistantController.conversation": "any",
  "AssistantController.deleteConversation": "any",
  "AssistantController.usage": "any",
  // The daily report and daily notes (ADR 0041): everyone who sees progress reads, everyone who records it writes.
  "DailyReportController.report": "any",
  "DailyReportController.pdf": "any",
  "DailyReportController.series": "any",
  "DailyReportController.notes": "any",
  "DailyReportController.save": "any",
  "DailyReportController.remove": "any",
  "DailyReportController.startPhotos": "any",
  "DailyReportController.completePhotos": "any",
  "DailyReportController.removePhoto": "any",
  // Building the schedule from the BOQ (ADR 0050): who may import a schedule; everyone sees whether its dates are tentative.
  "ScheduleController.boqPreview": ["project_manager"],
  "ScheduleController.buildFromBoq": ["project_manager"],
  "ScheduleController.origin": "any",
  // A checked file against the records there already (ADR 0047): whoever may see the batch, checked in the service.
  "ImportsController.comparison": "any",
  // Planned dates edited on the schedule page.
  "ScheduleController.setDates": ["project_manager"],
  // Deleting a project (ADR 0049): only admins, whatever a custom role is given.
  "ProjectsController.deletionPreview": ["admin"],
  "ProjectsController.remove": ["admin"],
  // Removing a party nobody uses (ADR 0035): company settings, which only admins may change.
  "LookupsController.removeParty": ["admin"],
  // Taking a wrong payment back (needs delete on running bills).
  "BillsController.reverseReceipt": ["project_manager"],
  "BillsController.reopen": ["project_manager"],
  "BillsController.addRetentionRelease": ["project_manager"],
  // Order stage and client billing (ADR 0032): project managers do everything; the site engineer raises purchase
  // requests, records expenses and reads orders.
  "PurchaseRequestsController.list": "any",
  "PurchaseRequestsController.get": "any",
  "PurchaseRequestsController.create": "any",
  "PurchaseRequestsController.update": "any",
  "PurchaseRequestsController.submit": "any",
  "PurchaseRequestsController.remove": ["project_manager"],
  "PurchaseRequestsController.cancel": ["project_manager"],
  "VendorProposalsController.list": ["project_manager"],
  "VendorProposalsController.get": ["project_manager"],
  "VendorProposalsController.create": ["project_manager"],
  "VendorProposalsController.update": ["project_manager"],
  "VendorProposalsController.remove": ["project_manager"],
  "VendorProposalsController.submit": ["project_manager"],
  "VendorOrdersController.list": "any",
  "VendorOrdersController.scope": "any",
  "VendorOrdersController.progressReport": "any",
  "VendorOrdersController.get": "any",
  "VendorOrdersController.progress": "any",
  "VendorOrdersController.create": ["project_manager"],
  "VendorOrdersController.update": ["project_manager"],
  "VendorOrdersController.remove": ["project_manager"],
  "VendorOrdersController.submit": ["project_manager"],
  "VendorOrdersController.send": ["project_manager"],
  "VendorOrdersController.close": ["project_manager"],
  "VendorOrdersController.revise": ["project_manager"],
  "VendorOrdersController.cancel": ["project_manager"],
  "VendorOrdersController.record": ["project_manager"],
  "VendorInvoicesController.list": ["project_manager"],
  "VendorInvoicesController.get": ["project_manager"],
  "VendorInvoicesController.create": ["project_manager"],
  "VendorInvoicesController.update": ["project_manager"],
  "VendorInvoicesController.remove": ["project_manager"],
  "VendorInvoicesController.cancel": ["project_manager"],
  "VendorInvoicesController.submit": ["project_manager"],
  "VendorPaymentsController.list": ["project_manager"],
  "VendorPaymentsController.get": ["project_manager"],
  "VendorPaymentsController.create": ["project_manager"],
  "VendorPaymentsController.update": ["project_manager"],
  "VendorPaymentsController.remove": ["project_manager"],
  "VendorPaymentsController.cancel": ["project_manager"],
  "VendorPaymentsController.submit": ["project_manager"],
  "VendorPaymentsController.pay": ["project_manager"],
  "ExpensesController.list": "any",
  "ExpensesController.get": "any",
  "ExpensesController.create": "any",
  "ExpensesController.update": "any",
  "ExpensesController.submit": "any",
  "ExpensesController.remove": ["project_manager"],
  "ExpensesController.cancel": ["project_manager"],
  "ExpensesController.pay": ["project_manager"],
  "ClientProposalsController.list": ["project_manager"],
  "ClientProposalsController.get": ["project_manager"],
  "ClientProposalsController.create": ["project_manager"],
  "ClientProposalsController.update": ["project_manager"],
  "ClientProposalsController.remove": ["project_manager"],
  "ClientProposalsController.submit": ["project_manager"],
  "ClientProposalsController.send": ["project_manager"],
  "ClientProposalsController.decide": ["project_manager"],
  "ClientOrdersController.list": ["project_manager"],
  "ClientOrdersController.get": ["project_manager"],
  "ClientOrdersController.create": ["project_manager"],
  "ClientOrdersController.update": ["project_manager"],
  "ClientOrdersController.close": ["project_manager"],
  "ClientOrdersController.cancel": ["project_manager"],
  "ClientInvoicesController.list": ["project_manager"],
  "ClientInvoicesController.invoiceable": ["project_manager"],
  "ClientInvoicesController.get": ["project_manager"],
  "ClientInvoicesController.create": ["project_manager"],
  "ClientInvoicesController.update": ["project_manager"],
  "ClientInvoicesController.remove": ["project_manager"],
  "ClientInvoicesController.issue": ["project_manager"],
  "ClientInvoicesController.cancel": ["project_manager"],
  "ClientPaymentsController.list": ["project_manager"],
  "ClientPaymentsController.record": ["project_manager"],
  // Snags (ADR 0033). Raising, fixing and photos are open to the site engineer; closing and deleting are not. The
  // service narrows update, resolve and photos to the raiser, the assignee or edit.
  "SnagsController.list": "any",
  "SnagsController.options": "any",
  "SnagsController.report": "any",
  "SnagsController.create": ["project_manager", "site_engineer"],
  "SnagsController.get": "any",
  "SnagsController.update": "any",
  "SnagsController.remove": ["project_manager"],
  "SnagsController.resolve": "any",
  "SnagsController.close": ["project_manager"],
  "SnagsController.sendBack": ["project_manager"],
  "SnagsController.changeChecker": "any",
  "SnagsController.uploads": "any",
  "SnagsController.complete": "any",
  "SnagsController.photo": "any",
  // Design files (ADR 0043). The project manager does everything; the site engineer only looks. The service adds the
  // rule that nobody decides a version they uploaded, and that a frozen design does not change.
  "DesignController.overview": "any",
  "DesignController.createFolder": ["project_manager"],
  "DesignController.renameFolder": ["project_manager"],
  "DesignController.deleteFolder": ["project_manager"],
  "DesignController.startFile": ["project_manager"],
  "DesignController.file": "any",
  "DesignController.update": ["project_manager"],
  "DesignController.remove": ["project_manager"],
  "DesignController.startVersion": ["project_manager"],
  "DesignController.complete": ["project_manager"],
  "DesignController.content": "any",
  "DesignController.derived": "any",
  "SpacePlansController.list": "any",
  "SpacePlansController.mappingOf": "any",
  "SpacePlansController.saveMapping": ["project_manager"],
  "SpacePlansController.addRegion": ["project_manager"],
  "SpacePlansController.removeRegion": ["project_manager"],
  "SpacePlansController.updateVersion": ["project_manager"],
  "SpacePlansController.place": ["project_manager"],
  "SpacePlansController.fromDrawing": ["project_manager"],
  "SpacePlansController.remove": ["project_manager"],
  "DesignController.atNode": "any",
  "DesignController.setNodes": ["project_manager"],
  "DesignController.derive": ["project_manager"],
  "DesignController.review": ["project_manager"],
  "DesignController.approve": ["project_manager"],
  "DesignController.reject": ["project_manager"],
  "DesignController.clientReject": ["project_manager"],
  "DesignController.freeze": ["project_manager"],
  "DesignController.reopen": ["project_manager"],
  "ExportsController.boq": "any",
  "ExportsController.allocations": "any",
  "ExportsController.activities": "any",
  "ExportsController.locations": "any",
  "ExportsController.parties": "any",
  "ExportsController.boqTemplate": ["project_manager"],
  "ExportsController.allocationsTemplate": ["project_manager"],
  "ExportsController.activitiesTemplate": ["project_manager"],
  "ExportsController.locationsTemplate": ["project_manager"],
  "ExportsController.partiesTemplate": ["project_manager"],
  "CommentsController.list": "any",
  "CommentsController.create": "any",
  "CommentsController.people": "any",
  "CommentsController.counts": "any",
  "CommentsController.record": "any",
  "CommentsController.toTask": "any",
  // The import engine serves every entity, so the guard lets signed-in people through and the service checks the
  // entity's module (create to import, view for the log); test/imports.test.ts covers a role without create.
  "ImportsController.uploadProject": "any",
  "ImportsController.uploadTenant": "any",
  "ImportsController.projectLog": "any",
  "ImportsController.tenantLog": "any",
  "ImportsController.get": "any",
  "ImportsController.analysis": "any",
  "ImportsController.dryRun": "any",
  "ImportsController.commit": "any",
  "ImportsController.revert": "any",
  "ImportsController.rows": "any",
  "ImportsController.file": "any",
  "ImportsController.formats": "any",
  // BOQ pairing (plan C7): follows its import batch, so the import engine's checks apply (BOQ module, project, uploader).
  "BoqPairingController.view": "any",
  "BoqPairingController.save": "any",
  // The 3D space (ADR 0027): the model reads like the spatial view, its questions edit locations, the timeline and the
  // node summary read progress.
  "SpaceModelController.get": "any",
  "SpaceModelController.building": ["project_manager"],
  "SpaceModelController.crossSection": ["project_manager"],
  "SpaceTimelineController.get": "any",
  "SpaceNodeController.get": "any",
  // Data gaps (ADR 0026): every project member; the service shows each gap only to roles that see its module and fields.
  "GapsController.list": "any",
  "NotificationsController.list": "any",
  "NotificationsController.unreadCount": "any",
  "NotificationsController.readAll": "any",
  "NotificationsController.preferences": "any",
  "NotificationsController.setPreferences": "any",
  "NotificationsController.read": "any",
  // Help module (ADR 0028): every user of a test company, others get 404 from the guard; the service lets only admins
  // see the team view.
  "HelpController.guides": "any",
  "HelpController.guide": "any",
  "HelpController.search": "any",
  "HelpController.routes": "any",
  "HelpController.samples": "any",
  "HelpController.sample": "any",
  "HelpController.checklist": "any",
  "HelpController.setStep": "any",
  "HelpController.team": "any",
  "ProjectHomeController.get": "any",
  "RolesController.list": "any",
  "RolesController.get": "any",
  "RolesController.create": ["admin"],
  "RolesController.update": ["admin"],
  "RolesController.remove": ["admin"],
  "RolesController.members": ["admin"],
  "RolesController.setRole": ["admin"],
  "RolesController.add": ["admin"],
  "HealthController.check": "public",
  "RolesController.setProjects": ["admin"],
  "RolesController.setActive": ["admin"],
  "SettingsController.patchTenant": ["admin"],
  "SettingsController.patchProject": ["project_manager"],
  "TasksController.create": "any",
  "TasksController.get": "any",
  "ProjectsController.setCustomer": ["project_manager"],
  // Statutory approvals (ADR 0046): everyone views; project managers and site engineers upload and verify.
  "StatutoryController.list": "any",
  "StatutoryController.create": ["project_manager", "site_engineer"],
  "StatutoryController.update": ["project_manager", "site_engineer"],
  "StatutoryController.remove": ["project_manager"],
  "StatutoryController.documents": "any",
  "StatutoryController.upload": ["project_manager", "site_engineer"],
  "StatutoryController.complete": ["project_manager", "site_engineer"],
  "StatutoryController.verify": ["project_manager", "site_engineer"],
  "StatutoryController.reject": ["project_manager", "site_engineer"],
  "StatutoryController.getDocument": "any",
  "StatutoryController.file": "any",
  "StatutoryController.removeDocument": "any",
};

/**
 * Deliberate changes. The Photon intake let an admin's browser session through only because admins passed every
 * role check; it is for API keys alone now.
 */
const PEOPLE_NO_LONGER_ALLOWED: Record<string, SystemRoleKey[]> = {
  "PhotonController.receive": ["admin"],
  "PhotonController.feedback": ["admin"],
};

interface Route {
  name: string;
  isPublic: boolean;
  rule?: PermissionRule;
  signedIn: boolean;
  adapterOnly: boolean;
}

function routes(app: INestApplication): Route[] {
  const out: Route[] = [];
  for (const mod of app.get(ModulesContainer).values()) {
    for (const wrapper of mod.controllers.values()) {
      const type = wrapper.metatype as (new (...args: unknown[]) => unknown) | null;
      if (!type) continue;
      for (const key of Object.getOwnPropertyNames(type.prototype)) {
        const handler = type.prototype[key];
        if (key === "constructor" || typeof handler !== "function" || Reflect.getMetadata(METHOD_METADATA, handler) === undefined || Reflect.getMetadata(PATH_METADATA, handler) === undefined) continue;
        out.push({
          name: `${type.name}.${key}`,
          isPublic: !!Reflect.getMetadata(IS_PUBLIC, handler),
          rule: Reflect.getMetadata(PERMISSION, handler),
          signedIn: !!Reflect.getMetadata(SIGNED_IN, handler),
          adapterOnly: !!Reflect.getMetadata(ADAPTER_ONLY, handler),
        });
      }
    }
  }
  return out;
}

const oldAllows = (rule: OldRule, who: SystemRoleKey | "adapter") => {
  if (rule === "public") return true;
  if (rule === "any") return who !== "adapter";
  return rule.includes(who) || (who === "admin" && rule.length > 0);
};

describe("seeded roles reproduce the three fixed roles", () => {
  let app: INestApplication;
  let db: Client;
  const roles = {} as Record<SystemRoleKey, Access>;

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    const res = await db.query(
      `select r.key, r.name, r.system, r.all_projects, r.permissions, r.fields from roles r join tenants t on t.id = r.tenant_id where t.code = 'navkar' and r.system`,
    );
    for (const r of res.rows) roles[r.key as SystemRoleKey] = accessOf({ key: r.key, name: r.name, system: r.system, allProjects: r.all_projects, permissions: r.permissions, fields: r.fields });
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  it("seeds exactly the three system roles in every tenant", async () => {
    expect(Object.keys(roles).sort()).toEqual([...SYSTEM_ROLE_KEYS].sort());
    const perTenant = await db.query(`select t.code, array_agg(r.key order by r.key) as keys from tenants t join roles r on r.tenant_id = t.id and r.system group by t.code`);
    for (const row of perTenant.rows) expect(row.keys).toEqual([...SYSTEM_ROLE_KEYS].sort());
  });

  it("declares who may call every endpoint", () => {
    for (const r of routes(app)) {
      const declared = [r.isPublic, !!r.rule, r.signedIn, r.adapterOnly].filter(Boolean).length;
      expect(declared, r.name).toBe(1);
    }
  });

  it("lets each system role and API keys call exactly the endpoints the fixed roles could", () => {
    const all = routes(app);
    const names = all.map((r) => r.name).sort();
    expect(names).toEqual([...Object.keys(OLD_MATRIX), ...Object.keys(NEW_ENDPOINTS)].sort());
    for (const r of all) {
      const old = OLD_MATRIX[r.name] ?? NEW_ENDPOINTS[r.name]!;
      for (const key of SYSTEM_ROLE_KEYS) {
        const now = r.isPublic || r.signedIn || (!!r.rule && can(roles[key], r.rule.module, r.rule.action));
        const expected = oldAllows(old, key) && !PEOPLE_NO_LONGER_ALLOWED[r.name]?.includes(key);
        expect(now, `${key} on ${r.name}`).toBe(expected);
      }
      const adapterNow = r.isPublic || r.adapterOnly || !!r.rule?.adapter;
      expect(adapterNow, `API key on ${r.name}`).toBe(oldAllows(old, "adapter"));
    }
  });

  it("keeps the rules that were checked inside services", () => {
    // Layer 2: only admins saw every project without being added.
    expect(SYSTEM_ROLE_KEYS.filter((k) => roles[k].allProjects)).toEqual(["admin"]);
    // Tasks: site engineers changed only their own; project managers and admins any.
    expect(SYSTEM_ROLE_KEYS.filter((k) => can(roles[k], "tasks", "edit"))).toEqual(["admin", "project_manager"]);
    // Measurement drafts: the author, or a project manager or admin.
    expect(SYSTEM_ROLE_KEYS.filter((k) => can(roles[k], "measurements", "edit"))).toEqual(["admin", "project_manager"]);
    expect(SYSTEM_ROLE_KEYS.filter((k) => can(roles[k], "measurements", "delete"))).toEqual(["admin", "project_manager"]);
    // Approvals: the workflow named the role, any role could be named, so every role keeps approve and reject.
    for (const m of ["boq", "variations", "measurements", "bills"] as const) {
      for (const k of SYSTEM_ROLE_KEYS) expect(can(roles[k], m, "approve") && can(roles[k], m, "reject"), `${k} ${m}`).toBe(true);
    }
  });

  it("hides money from the site engineer only, as the screens and the internal report did", () => {
    expect(roles.admin.fields).toEqual([...SENSITIVITY_TAGS]);
    expect(roles.project_manager.fields).toEqual([...SENSITIVITY_TAGS]);
    expect(roles.site_engineer.fields).toEqual([]);
    // The internal period report was for admins and project managers.
    expect(SYSTEM_ROLE_KEYS.filter((k) => sees(roles[k], "contract_money"))).toEqual(["admin", "project_manager"]);
  });
});
