CREATE TABLE "design_file_nodes" (
	"tenant_id" uuid NOT NULL,
	"file_id" uuid NOT NULL,
	"node_id" uuid NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "design_file_nodes_file_id_node_id_pk" PRIMARY KEY("file_id","node_id")
);
--> statement-breakpoint
ALTER TABLE "design_file_nodes" ADD CONSTRAINT "design_file_nodes_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "design_file_nodes" ADD CONSTRAINT "design_file_nodes_file_id_design_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."design_files"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "design_file_nodes" ADD CONSTRAINT "design_file_nodes_node_id_location_nodes_id_fk" FOREIGN KEY ("node_id") REFERENCES "public"."location_nodes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "design_file_nodes" ADD CONSTRAINT "design_file_nodes_created_by_identities_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."identities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "design_file_nodes_node" ON "design_file_nodes" USING btree ("tenant_id","node_id");