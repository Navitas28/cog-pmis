CREATE TABLE "cross_sections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"alignment_id" uuid NOT NULL,
	"carriageway_width_m" numeric(12, 3) NOT NULL,
	"median_width_m" numeric(12, 3) NOT NULL,
	"shoulder_width_m" numeric(12, 3) NOT NULL,
	"layers" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cross_sections_widths" CHECK ("cross_sections"."carriageway_width_m" > 0 and "cross_sections"."median_width_m" >= 0 and "cross_sections"."shoulder_width_m" >= 0)
);
--> statement-breakpoint
CREATE TABLE "node_shapes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"node_id" uuid NOT NULL,
	"source" text NOT NULL,
	"footprint" geometry(Polygon, 4326),
	"base_elevation_m" numeric(12, 3),
	"height_m" numeric(12, 3),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "node_shapes_source" CHECK ("node_shapes"."source" in ('generated', 'dxf', 'ifc')),
	CONSTRAINT "node_shapes_height" CHECK ("node_shapes"."height_m" is null or "node_shapes"."height_m" > 0)
);
--> statement-breakpoint
ALTER TABLE "cross_sections" ADD CONSTRAINT "cross_sections_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cross_sections" ADD CONSTRAINT "cross_sections_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cross_sections" ADD CONSTRAINT "cross_sections_alignment_id_alignments_id_fk" FOREIGN KEY ("alignment_id") REFERENCES "public"."alignments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "node_shapes" ADD CONSTRAINT "node_shapes_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "node_shapes" ADD CONSTRAINT "node_shapes_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "node_shapes" ADD CONSTRAINT "node_shapes_node_id_location_nodes_id_fk" FOREIGN KEY ("node_id") REFERENCES "public"."location_nodes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "cross_sections_alignment" ON "cross_sections" USING btree ("alignment_id");--> statement-breakpoint
CREATE INDEX "cross_sections_project" ON "cross_sections" USING btree ("tenant_id","project_id");--> statement-breakpoint
CREATE UNIQUE INDEX "node_shapes_node" ON "node_shapes" USING btree ("node_id");--> statement-breakpoint
CREATE INDEX "node_shapes_project" ON "node_shapes" USING btree ("tenant_id","project_id");