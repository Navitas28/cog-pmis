-- Locations, schedule and projects (parties) gain an export action (ADR 0021). System roles that view them get it, as
-- every system role already exports the BOQ; custom roles get it when an admin grants it.
UPDATE "roles" SET "permissions" = jsonb_set("permissions", '{locations}', ("permissions" -> 'locations') || '["export"]'::jsonb) WHERE "system" AND ("permissions" -> 'locations') ? 'view' AND NOT (("permissions" -> 'locations') ? 'export');--> statement-breakpoint
UPDATE "roles" SET "permissions" = jsonb_set("permissions", '{schedule}', ("permissions" -> 'schedule') || '["export"]'::jsonb) WHERE "system" AND ("permissions" -> 'schedule') ? 'view' AND NOT (("permissions" -> 'schedule') ? 'export');--> statement-breakpoint
UPDATE "roles" SET "permissions" = jsonb_set("permissions", '{projects}', ("permissions" -> 'projects') || '["export"]'::jsonb) WHERE "system" AND ("permissions" -> 'projects') ? 'view' AND NOT (("permissions" -> 'projects') ? 'export');
