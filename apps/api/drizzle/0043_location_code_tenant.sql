DROP INDEX "location_nodes_project_code";--> statement-breakpoint
CREATE UNIQUE INDEX "location_nodes_project_code" ON "location_nodes" USING btree ("tenant_id","project_id","code");