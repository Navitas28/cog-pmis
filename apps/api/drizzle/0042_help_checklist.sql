CREATE TABLE "help_checklist_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"identity_id" uuid NOT NULL,
	"step_id" text NOT NULL,
	"status" text NOT NULL,
	"note" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "help_checklist_entries_status" CHECK ("help_checklist_entries"."status" in ('not_started', 'passed', 'failed', 'blocked')),
	CONSTRAINT "help_checklist_entries_note" CHECK ("help_checklist_entries"."status" in ('not_started', 'passed') or "help_checklist_entries"."note" is not null)
);
--> statement-breakpoint
ALTER TABLE "help_checklist_entries" ADD CONSTRAINT "help_checklist_entries_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "help_checklist_entries" ADD CONSTRAINT "help_checklist_entries_identity_id_identities_id_fk" FOREIGN KEY ("identity_id") REFERENCES "public"."identities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "help_checklist_entries_step" ON "help_checklist_entries" USING btree ("tenant_id","identity_id","step_id");