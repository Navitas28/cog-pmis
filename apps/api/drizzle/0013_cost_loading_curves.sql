ALTER TABLE "activities" ADD COLUMN "cost_curve" text;--> statement-breakpoint
ALTER TABLE "activity_allocations" ADD COLUMN "weight" numeric(12, 4) DEFAULT '1' NOT NULL;--> statement-breakpoint
ALTER TABLE "baseline_allocations" ADD COLUMN "cost_curve" text DEFAULT 'linear' NOT NULL;--> statement-breakpoint
ALTER TABLE "activities" ADD CONSTRAINT "activities_cost_curve" CHECK ("activities"."cost_curve" in ('linear', 'front_loaded', 'back_loaded', 's_curve'));--> statement-breakpoint
ALTER TABLE "activity_allocations" ADD CONSTRAINT "activity_allocations_weight" CHECK ("activity_allocations"."weight" > 0);--> statement-breakpoint
ALTER TABLE "baseline_allocations" ADD CONSTRAINT "baseline_allocations_cost_curve" CHECK ("baseline_allocations"."cost_curve" in ('linear', 'front_loaded', 'back_loaded', 's_curve'));