ALTER TABLE "tasks" ADD COLUMN "managed_by" text;--> statement-breakpoint
-- Tasks made before the column: approval tasks by their record type, recovery actions by their period, and a snag's
-- tasks by the snag that points at them. A check task a send back let go of says what it was by its title.
UPDATE "tasks" SET "managed_by" = 'approval' WHERE "entity_type" = 'approval_request';--> statement-breakpoint
UPDATE "tasks" SET "managed_by" = 'period' WHERE "period_id" IS NOT NULL;--> statement-breakpoint
UPDATE "tasks" t SET "managed_by" = 'snag' FROM "snags" s WHERE s."tenant_id" = t."tenant_id" AND (s."fix_task_id" = t."id" OR s."check_task_id" = t."id");--> statement-breakpoint
UPDATE "tasks" SET "managed_by" = 'snag' WHERE "entity_type" = 'snag' AND "source_comment_id" IS NULL AND "managed_by" IS NULL AND "title" LIKE 'Check the fix of %';--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_status" CHECK ("tasks"."status" in ('open', 'done', 'cancelled'));--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_managed_by" CHECK ("tasks"."managed_by" in ('approval', 'period', 'snag'));
