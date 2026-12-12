CREATE TABLE "roles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"key" text NOT NULL,
	"name" text,
	"description" text,
	"system" boolean DEFAULT false NOT NULL,
	"all_projects" boolean DEFAULT false NOT NULL,
	"permissions" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"fields" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "roles_name" CHECK (system or name is not null)
);
--> statement-breakpoint
ALTER TABLE "roles" ADD CONSTRAINT "roles_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "roles" ADD CONSTRAINT "roles_updated_by_identities_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."identities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "roles_tenant_key" ON "roles" USING btree ("tenant_id","key");--> statement-breakpoint
-- Every tenant gets the three system roles, reproducing the fixed roles checked in code before ADR 0019 (packages/shared/src/access.ts, SYSTEM_ROLES).
INSERT INTO "roles" ("tenant_id", "key", "system", "all_projects", "permissions", "fields")
SELECT t.id, r.key, true, r.all_projects, r.permissions, r.fields FROM "tenants" t CROSS JOIN (VALUES
  ('admin', true, '{"projects":["view","create","edit"],"locations":["view","create","edit","delete"],"boq":["view","create","edit","delete","approve","reject","export"],"variations":["view","create","edit","delete","approve","reject"],"schedule":["view","create","edit"],"progress":["view","create"],"observations":["view","create","approve","reject"],"measurements":["view","create","edit","delete","approve","reject"],"bills":["view","create","edit","delete","approve","reject"],"cash":["view"],"periods":["view","create","edit","export"],"tasks":["view","edit"],"settings":["view","edit"],"integrations":["view","create","delete"],"users":["view","create","edit","delete"]}'::jsonb, '["contract_money","cost","margin"]'::jsonb),
  ('project_manager', false, '{"projects":["view","create","edit"],"locations":["view","create","edit","delete"],"boq":["view","create","edit","delete","approve","reject","export"],"variations":["view","create","edit","delete","approve","reject"],"schedule":["view","create","edit"],"progress":["view","create"],"observations":["view","create","approve","reject"],"measurements":["view","create","edit","delete","approve","reject"],"bills":["view","create","edit","delete","approve","reject"],"cash":["view"],"periods":["view","create","edit","export"],"tasks":["view","edit"],"settings":["view"]}'::jsonb, '["contract_money","cost","margin"]'::jsonb),
  ('site_engineer', false, '{"projects":["view"],"locations":["view"],"boq":["view","approve","reject","export"],"variations":["view","approve","reject"],"schedule":["view"],"progress":["view","create"],"observations":["view","approve","reject"],"measurements":["view","create","approve","reject"],"bills":["view","approve","reject"],"cash":["view"],"periods":["view","export"],"tasks":["view"],"settings":["view"]}'::jsonb, '[]'::jsonb)
) AS r(key, all_projects, permissions, fields);--> statement-breakpoint
-- Approval titles stay free of money from now on, since tasks show them to people who may not see amounts.
UPDATE "approval_requests" SET "title" = regexp_replace("title", ': claim of -?[0-9]+(\.[0-9]+)?$', '') WHERE "record_type" = 'running_bill';--> statement-breakpoint
UPDATE "tasks" SET "title" = regexp_replace("title", ': claim of -?[0-9]+(\.[0-9]+)?', '') WHERE "entity_type" = 'approval_request' AND "title" LIKE '%: claim of %';--> statement-breakpoint
ALTER TABLE "approval_steps" ADD CONSTRAINT "approval_steps_role_fk" FOREIGN KEY ("tenant_id","approver_role") REFERENCES "public"."roles"("tenant_id","key") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_role_fk" FOREIGN KEY ("tenant_id","role") REFERENCES "public"."roles"("tenant_id","key") ON DELETE no action ON UPDATE no action;