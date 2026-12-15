-- Locks location_nodes, reads and writes, until the unique index is rebuilt and the migration commits (DROP INDEX takes an exclusive lock); quick while the table is small, a maintenance window once it is large.
DROP INDEX "location_nodes_project_code";--> statement-breakpoint
CREATE UNIQUE INDEX "location_nodes_project_code" ON "location_nodes" USING btree ("tenant_id","project_id","code");