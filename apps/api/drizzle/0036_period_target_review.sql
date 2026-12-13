ALTER TABLE "period_targets" ADD COLUMN "reason" text;--> statement-breakpoint
ALTER TABLE "period_targets" ADD COLUMN "recovery_action" text;--> statement-breakpoint
ALTER TABLE "period_targets" ADD COLUMN "task_id" uuid;