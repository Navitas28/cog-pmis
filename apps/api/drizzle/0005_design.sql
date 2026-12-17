CREATE TABLE "design_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"file_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"kind" text NOT NULL,
	"note" text,
	"actor_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "design_files" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"folder_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"name" text NOT NULL,
	"file_type" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "design_folders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"parent_id" uuid,
	"name" text NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "design_freezes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"frozen_by" uuid,
	"frozen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"note" text,
	"reopened_by" uuid,
	"reopened_at" timestamp with time zone,
	"reopen_note" text
);
--> statement-breakpoint
CREATE TABLE "design_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"file_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"ready" boolean DEFAULT false NOT NULL,
	"storage_key" text NOT NULL,
	"file_name" text NOT NULL,
	"mime_type" text NOT NULL,
	"size_bytes" bigint NOT NULL,
	"note" text,
	"uploaded_by" uuid,
	"uploaded_at" timestamp with time zone DEFAULT now() NOT NULL,
	"reviewed_by" uuid,
	"reviewed_at" timestamp with time zone,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"decision_note" text,
	"review_task_id" uuid,
	"rework_task_id" uuid,
	CONSTRAINT "design_versions_status" CHECK ("design_versions"."status" in ('draft', 'reviewed', 'approved', 'rejected', 'client_rejected'))
);
--> statement-breakpoint
ALTER TABLE "design_events" ADD CONSTRAINT "design_events_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "design_events" ADD CONSTRAINT "design_events_file_id_design_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."design_files"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "design_events" ADD CONSTRAINT "design_events_actor_id_identities_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."identities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "design_files" ADD CONSTRAINT "design_files_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "design_files" ADD CONSTRAINT "design_files_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "design_files" ADD CONSTRAINT "design_files_folder_id_design_folders_id_fk" FOREIGN KEY ("folder_id") REFERENCES "public"."design_folders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "design_files" ADD CONSTRAINT "design_files_created_by_identities_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."identities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "design_folders" ADD CONSTRAINT "design_folders_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "design_folders" ADD CONSTRAINT "design_folders_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "design_folders" ADD CONSTRAINT "design_folders_parent_id_design_folders_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."design_folders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "design_folders" ADD CONSTRAINT "design_folders_created_by_identities_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."identities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "design_freezes" ADD CONSTRAINT "design_freezes_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "design_freezes" ADD CONSTRAINT "design_freezes_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "design_freezes" ADD CONSTRAINT "design_freezes_frozen_by_identities_id_fk" FOREIGN KEY ("frozen_by") REFERENCES "public"."identities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "design_freezes" ADD CONSTRAINT "design_freezes_reopened_by_identities_id_fk" FOREIGN KEY ("reopened_by") REFERENCES "public"."identities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "design_versions" ADD CONSTRAINT "design_versions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "design_versions" ADD CONSTRAINT "design_versions_file_id_design_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."design_files"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "design_versions" ADD CONSTRAINT "design_versions_uploaded_by_identities_id_fk" FOREIGN KEY ("uploaded_by") REFERENCES "public"."identities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "design_versions" ADD CONSTRAINT "design_versions_reviewed_by_identities_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."identities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "design_versions" ADD CONSTRAINT "design_versions_decided_by_identities_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."identities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "design_versions" ADD CONSTRAINT "design_versions_review_task_id_tasks_id_fk" FOREIGN KEY ("review_task_id") REFERENCES "public"."tasks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "design_versions" ADD CONSTRAINT "design_versions_rework_task_id_tasks_id_fk" FOREIGN KEY ("rework_task_id") REFERENCES "public"."tasks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "design_events_file" ON "design_events" USING btree ("tenant_id","file_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "design_files_project_number" ON "design_files" USING btree ("project_id","number");--> statement-breakpoint
CREATE INDEX "design_files_folder" ON "design_files" USING btree ("tenant_id","project_id","folder_id");--> statement-breakpoint
CREATE INDEX "design_folders_project" ON "design_folders" USING btree ("tenant_id","project_id","parent_id");--> statement-breakpoint
CREATE INDEX "design_freezes_project" ON "design_freezes" USING btree ("tenant_id","project_id","frozen_at");--> statement-breakpoint
CREATE UNIQUE INDEX "design_versions_file_version" ON "design_versions" USING btree ("file_id","version");--> statement-breakpoint
CREATE INDEX "design_versions_tenant_file" ON "design_versions" USING btree ("tenant_id","file_id");--> statement-breakpoint
-- Design permissions for the system roles of existing tenants (domain model 16, ADR 0035). New tenants get them from
-- SYSTEM_ROLES in @pmis/shared; the admin role has every action whatever is stored; custom roles are left to their admin.
UPDATE "roles" SET "permissions" = "permissions" || '{"design": ["view", "create", "edit", "delete", "approve", "reject"], "design_freeze": ["view", "edit"]}'::jsonb WHERE "system" AND "key" IN ('admin', 'project_manager');--> statement-breakpoint
UPDATE "roles" SET "permissions" = "permissions" || '{"design": ["view"]}'::jsonb WHERE "system" AND "key" = 'site_engineer';
--> statement-breakpoint
-- Design review and rework tasks follow their file version (ADR 0035), so tasks.managed_by gains design.
ALTER TABLE "tasks" DROP CONSTRAINT "tasks_managed_by";--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_managed_by" CHECK ("tasks"."managed_by" in ('approval', 'period', 'snag', 'design'));
