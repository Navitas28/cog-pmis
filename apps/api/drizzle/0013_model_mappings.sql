CREATE TABLE "model_mappings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"placement_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"source_key" text NOT NULL,
	"level_node_id" uuid,
	"node_id" uuid,
	"role" text,
	CONSTRAINT "model_mappings_kind" CHECK ("model_mappings"."kind" in ('layer', 'region', 'ifc_storey', 'ifc_space'))
);
--> statement-breakpoint
ALTER TABLE "node_shapes" ADD COLUMN "placement_id" uuid;--> statement-breakpoint
ALTER TABLE "model_mappings" ADD CONSTRAINT "model_mappings_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "model_mappings" ADD CONSTRAINT "model_mappings_placement_id_model_placements_id_fk" FOREIGN KEY ("placement_id") REFERENCES "public"."model_placements"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "model_mappings" ADD CONSTRAINT "model_mappings_level_node_id_location_nodes_id_fk" FOREIGN KEY ("level_node_id") REFERENCES "public"."location_nodes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "model_mappings" ADD CONSTRAINT "model_mappings_node_id_location_nodes_id_fk" FOREIGN KEY ("node_id") REFERENCES "public"."location_nodes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "model_mappings_per_level" ON "model_mappings" USING btree ("placement_id","kind","source_key","level_node_id") WHERE "model_mappings"."level_node_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "model_mappings_whole" ON "model_mappings" USING btree ("placement_id","kind","source_key") WHERE "model_mappings"."level_node_id" is null;--> statement-breakpoint
ALTER TABLE "node_shapes" ADD CONSTRAINT "node_shapes_placement_id_model_placements_id_fk" FOREIGN KEY ("placement_id") REFERENCES "public"."model_placements"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "model_placement_levels_regions" ON "model_placement_levels" USING btree ("level_node_id") WHERE "model_placement_levels"."provides_regions";--> statement-breakpoint
ALTER TABLE "node_shapes" ADD CONSTRAINT "node_shapes_provenance" CHECK ("node_shapes"."source" = 'generated' or "node_shapes"."placement_id" is not null);