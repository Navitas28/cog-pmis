CREATE TABLE "design_artifacts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"version_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"storage_key" text NOT NULL,
	"size_bytes" bigint NOT NULL,
	"sha256" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "design_artifacts_kind" CHECK ("design_artifacts"."kind" in ('converted_dxf', 'drawing', 'thumbnail'))
);
--> statement-breakpoint
CREATE TABLE "design_derivations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"version_id" uuid NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"error" text,
	"converter" text,
	"summary" jsonb,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "design_derivations_status" CHECK ("design_derivations"."status" in ('queued', 'running', 'ready', 'failed', 'unsupported'))
);
--> statement-breakpoint
ALTER TABLE "design_artifacts" ADD CONSTRAINT "design_artifacts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "design_artifacts" ADD CONSTRAINT "design_artifacts_version_id_design_versions_id_fk" FOREIGN KEY ("version_id") REFERENCES "public"."design_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "design_derivations" ADD CONSTRAINT "design_derivations_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "design_derivations" ADD CONSTRAINT "design_derivations_version_id_design_versions_id_fk" FOREIGN KEY ("version_id") REFERENCES "public"."design_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "design_artifacts_version_kind" ON "design_artifacts" USING btree ("version_id","kind");--> statement-breakpoint
CREATE UNIQUE INDEX "design_derivations_version" ON "design_derivations" USING btree ("version_id");