CREATE TABLE "statutory_approvals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"name" text NOT NULL,
	"authority" text NOT NULL,
	"status" text DEFAULT 'not_submitted' NOT NULL,
	"due_date" date,
	"note" text,
	"reference_no" text,
	"approved_on" date,
	"valid_until" date,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "statutory_approvals_status" CHECK ("statutory_approvals"."status" in ('not_due', 'not_submitted', 'submitted', 'in_review', 'approved', 'rejected'))
);
--> statement-breakpoint
CREATE TABLE "statutory_documents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"approval_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"reference_no" text,
	"file_name" text NOT NULL,
	"content_type" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"storage_key" text NOT NULL,
	"status" text DEFAULT 'uploading' NOT NULL,
	"uploaded_by" uuid NOT NULL,
	"uploaded_at" timestamp with time zone,
	"reviewed_by" uuid,
	"reviewed_at" timestamp with time zone,
	"review_comment" text,
	"replaces_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "statutory_documents_kind" CHECK ("statutory_documents"."kind" in ('application', 'supporting', 'authority_letter', 'other')),
	CONSTRAINT "statutory_documents_status" CHECK ("statutory_documents"."status" in ('uploading', 'submitted', 'verified', 'rejected')),
	CONSTRAINT "statutory_documents_reviewer" CHECK ("statutory_documents"."reviewed_by" is null or "statutory_documents"."reviewed_by" <> "statutory_documents"."uploaded_by"),
	CONSTRAINT "statutory_documents_rejected_comment" CHECK ("statutory_documents"."status" <> 'rejected' or "statutory_documents"."review_comment" is not null)
);
--> statement-breakpoint
ALTER TABLE "statutory_approvals" ADD CONSTRAINT "statutory_approvals_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "statutory_approvals" ADD CONSTRAINT "statutory_approvals_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "statutory_approvals" ADD CONSTRAINT "statutory_approvals_created_by_identities_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."identities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "statutory_approvals" ADD CONSTRAINT "statutory_approvals_updated_by_identities_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."identities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "statutory_documents" ADD CONSTRAINT "statutory_documents_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "statutory_documents" ADD CONSTRAINT "statutory_documents_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "statutory_documents" ADD CONSTRAINT "statutory_documents_approval_id_statutory_approvals_id_fk" FOREIGN KEY ("approval_id") REFERENCES "public"."statutory_approvals"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "statutory_documents" ADD CONSTRAINT "statutory_documents_uploaded_by_identities_id_fk" FOREIGN KEY ("uploaded_by") REFERENCES "public"."identities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "statutory_documents" ADD CONSTRAINT "statutory_documents_reviewed_by_identities_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."identities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "statutory_documents" ADD CONSTRAINT "statutory_documents_replaces_id_statutory_documents_id_fk" FOREIGN KEY ("replaces_id") REFERENCES "public"."statutory_documents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "statutory_approvals_project" ON "statutory_approvals" USING btree ("tenant_id","project_id","sort_order");--> statement-breakpoint
CREATE UNIQUE INDEX "statutory_approvals_name" ON "statutory_approvals" USING btree ("project_id",lower("name"));--> statement-breakpoint
CREATE INDEX "statutory_documents_approval" ON "statutory_documents" USING btree ("approval_id","created_at");--> statement-breakpoint
CREATE INDEX "statutory_documents_project" ON "statutory_documents" USING btree ("tenant_id","project_id","status");--> statement-breakpoint
CREATE INDEX "statutory_documents_uploading" ON "statutory_documents" USING btree ("status","created_at");--> statement-breakpoint
-- Statutory approvals (ADR 0036): existing roles get the new module. Everyone on a project views; project managers
-- get every action; site engineers upload, edit and verify. Admins need nothing: their access is always everything.
UPDATE "roles" SET "permissions" = "permissions" || jsonb_build_object('statutory', CASE "key"
  WHEN 'project_manager' THEN '["view", "create", "edit", "delete", "approve", "reject"]'::jsonb
  WHEN 'site_engineer' THEN '["view", "create", "edit", "approve", "reject"]'::jsonb
  ELSE '["view"]'::jsonb
END)
WHERE "key" <> 'admin' AND NOT ("permissions" ? 'statutory');
