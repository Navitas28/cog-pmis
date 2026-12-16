CREATE TABLE "snag_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"snag_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"note" text,
	"actor_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "snags" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"title" text NOT NULL,
	"description" text,
	"location_node_id" uuid NOT NULL,
	"spot" text,
	"raised_for" text DEFAULT 'own' NOT NULL,
	"boq_item_id" uuid,
	"party_id" uuid,
	"assignee_id" uuid,
	"due_date" date,
	"status" text DEFAULT 'open' NOT NULL,
	"resolution" text,
	"resolution_remarks" text,
	"resolved_by" uuid,
	"resolved_at" timestamp with time zone,
	"closed_by" uuid,
	"closed_at" timestamp with time zone,
	"reopened_at" timestamp with time zone,
	"fix_task_id" uuid,
	"check_task_id" uuid,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "snags_status" CHECK ("snags"."status" in ('open', 'resolved', 'closed')),
	CONSTRAINT "snags_resolution" CHECK ("snags"."resolution" in ('fixed', 'not_applicable')),
	CONSTRAINT "snags_raised_for" CHECK ("snags"."raised_for" in ('own', 'customer'))
);
--> statement-breakpoint
ALTER TABLE "snag_events" ADD CONSTRAINT "snag_events_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "snag_events" ADD CONSTRAINT "snag_events_snag_id_snags_id_fk" FOREIGN KEY ("snag_id") REFERENCES "public"."snags"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "snag_events" ADD CONSTRAINT "snag_events_actor_id_identities_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."identities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "snags" ADD CONSTRAINT "snags_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "snags" ADD CONSTRAINT "snags_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "snags" ADD CONSTRAINT "snags_location_node_id_location_nodes_id_fk" FOREIGN KEY ("location_node_id") REFERENCES "public"."location_nodes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "snags" ADD CONSTRAINT "snags_boq_item_id_boq_items_id_fk" FOREIGN KEY ("boq_item_id") REFERENCES "public"."boq_items"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "snags" ADD CONSTRAINT "snags_party_id_parties_id_fk" FOREIGN KEY ("party_id") REFERENCES "public"."parties"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "snags" ADD CONSTRAINT "snags_assignee_id_identities_id_fk" FOREIGN KEY ("assignee_id") REFERENCES "public"."identities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "snags" ADD CONSTRAINT "snags_resolved_by_identities_id_fk" FOREIGN KEY ("resolved_by") REFERENCES "public"."identities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "snags" ADD CONSTRAINT "snags_closed_by_identities_id_fk" FOREIGN KEY ("closed_by") REFERENCES "public"."identities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "snags" ADD CONSTRAINT "snags_fix_task_id_tasks_id_fk" FOREIGN KEY ("fix_task_id") REFERENCES "public"."tasks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "snags" ADD CONSTRAINT "snags_check_task_id_tasks_id_fk" FOREIGN KEY ("check_task_id") REFERENCES "public"."tasks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "snags" ADD CONSTRAINT "snags_created_by_identities_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."identities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "snag_events_snag" ON "snag_events" USING btree ("tenant_id","snag_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "snags_project_number" ON "snags" USING btree ("project_id","number");--> statement-breakpoint
CREATE INDEX "snags_project_status" ON "snags" USING btree ("tenant_id","project_id","status");--> statement-breakpoint
CREATE INDEX "snags_location" ON "snags" USING btree ("location_node_id");
-- Snag permissions for the system roles of existing tenants (domain model 15.1). New tenants get them from
-- SYSTEM_ROLES in @pmis/shared; the admin role has every action whatever is stored; custom roles are left to their admin.
UPDATE "roles" SET "permissions" = "permissions" || '{"snags": ["view", "create", "edit", "delete", "approve", "reject", "export"]}'::jsonb WHERE "system" AND "key" IN ('admin', 'project_manager');--> statement-breakpoint
UPDATE "roles" SET "permissions" = "permissions" || '{"snags": ["view", "create", "edit", "export"]}'::jsonb WHERE "system" AND "key" = 'site_engineer';
