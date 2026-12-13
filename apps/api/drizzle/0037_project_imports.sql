CREATE TABLE "project_imports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid,
	"membership_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"source_file_key" text NOT NULL,
	"source_file_name" text NOT NULL,
	"source_file_size" integer NOT NULL,
	"source_reader" text NOT NULL,
	"converted_file_key" text,
	"schedule_project_key" text,
	"project_input" jsonb NOT NULL,
	"outline_roles" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"calendar" jsonb,
	"summary" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" text DEFAULT 'uploaded' NOT NULL,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"committed_at" timestamp with time zone,
	"reverted_at" timestamp with time zone,
	"reverted_by" uuid,
	CONSTRAINT "project_imports_status" CHECK ("project_imports"."status" in ('uploaded', 'previewed', 'committing', 'committed', 'reverted', 'failed'))
);
--> statement-breakpoint
ALTER TABLE "activities" ADD COLUMN "source_activity_id" text;--> statement-breakpoint
ALTER TABLE "activities" ADD COLUMN "source_fields" jsonb;--> statement-breakpoint
ALTER TABLE "import_batches" ADD COLUMN "parent_import_id" uuid;--> statement-breakpoint
ALTER TABLE "project_imports" ADD CONSTRAINT "project_imports_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_imports" ADD CONSTRAINT "project_imports_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_imports" ADD CONSTRAINT "project_imports_membership_id_memberships_id_fk" FOREIGN KEY ("membership_id") REFERENCES "public"."memberships"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_imports" ADD CONSTRAINT "project_imports_created_by_identities_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."identities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_imports" ADD CONSTRAINT "project_imports_reverted_by_identities_id_fk" FOREIGN KEY ("reverted_by") REFERENCES "public"."identities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "project_imports_tenant" ON "project_imports" USING btree ("tenant_id","created_at");--> statement-breakpoint
CREATE INDEX "project_imports_project" ON "project_imports" USING btree ("tenant_id","project_id");--> statement-breakpoint
ALTER TABLE "import_batches" ADD CONSTRAINT "import_batches_parent_import_id_project_imports_id_fk" FOREIGN KEY ("parent_import_id") REFERENCES "public"."project_imports"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "activities_project_source_activity_id" ON "activities" USING btree ("project_id","source_activity_id") WHERE "activities"."source_activity_id" is not null;--> statement-breakpoint
CREATE INDEX "import_batches_parent_import" ON "import_batches" USING btree ("tenant_id","parent_import_id");