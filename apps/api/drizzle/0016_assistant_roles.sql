-- Cortex Analyst for the project manager and site engineer of existing tenants (ADR 0044). New tenants get it from
-- SYSTEM_ROLES in @pmis/shared; the admin role has every action whatever is stored; custom roles are left to their admin.
UPDATE "roles" SET "permissions" = "permissions" || '{"assistant": ["view"]}'::jsonb WHERE "system" AND "key" IN ('project_manager', 'site_engineer');
