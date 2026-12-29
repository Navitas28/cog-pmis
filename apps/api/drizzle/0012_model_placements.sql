CREATE TABLE "model_placement_levels" (
	"tenant_id" uuid NOT NULL,
	"placement_id" uuid NOT NULL,
	"level_node_id" uuid NOT NULL,
	"provides_regions" boolean DEFAULT false NOT NULL,
	CONSTRAINT "model_placement_levels_placement_id_level_node_id_pk" PRIMARY KEY("placement_id","level_node_id")
);
--> statement-breakpoint
CREATE TABLE "model_placements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"kind" text DEFAULT 'plan' NOT NULL,
	"file_id" uuid NOT NULL,
	"version_id" uuid NOT NULL,
	"column_node_id" uuid NOT NULL,
	"metres_per_unit" numeric(20, 10) NOT NULL,
	"clip" jsonb,
	"references" jsonb NOT NULL,
	"transform" jsonb NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "model_placements_kind" CHECK ("model_placements"."kind" in ('plan', 'ifc'))
);
--> statement-breakpoint
CREATE TABLE "reference_points" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"column_node_id" uuid NOT NULL,
	"name" text NOT NULL,
	"east_m" numeric(14, 4) NOT NULL,
	"north_m" numeric(14, 4) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "model_placement_levels" ADD CONSTRAINT "model_placement_levels_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "model_placement_levels" ADD CONSTRAINT "model_placement_levels_placement_id_model_placements_id_fk" FOREIGN KEY ("placement_id") REFERENCES "public"."model_placements"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "model_placement_levels" ADD CONSTRAINT "model_placement_levels_level_node_id_location_nodes_id_fk" FOREIGN KEY ("level_node_id") REFERENCES "public"."location_nodes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "model_placements" ADD CONSTRAINT "model_placements_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "model_placements" ADD CONSTRAINT "model_placements_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "model_placements" ADD CONSTRAINT "model_placements_file_id_design_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."design_files"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "model_placements" ADD CONSTRAINT "model_placements_version_id_design_versions_id_fk" FOREIGN KEY ("version_id") REFERENCES "public"."design_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "model_placements" ADD CONSTRAINT "model_placements_column_node_id_location_nodes_id_fk" FOREIGN KEY ("column_node_id") REFERENCES "public"."location_nodes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "model_placements" ADD CONSTRAINT "model_placements_created_by_identities_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."identities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reference_points" ADD CONSTRAINT "reference_points_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reference_points" ADD CONSTRAINT "reference_points_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reference_points" ADD CONSTRAINT "reference_points_column_node_id_location_nodes_id_fk" FOREIGN KEY ("column_node_id") REFERENCES "public"."location_nodes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "model_placement_levels_level" ON "model_placement_levels" USING btree ("tenant_id","level_node_id");--> statement-breakpoint
CREATE UNIQUE INDEX "model_placements_file_column" ON "model_placements" USING btree ("file_id","column_node_id");--> statement-breakpoint
CREATE INDEX "model_placements_project" ON "model_placements" USING btree ("tenant_id","project_id");--> statement-breakpoint
CREATE UNIQUE INDEX "reference_points_column_name" ON "reference_points" USING btree ("column_node_id","name");