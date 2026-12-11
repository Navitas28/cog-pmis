ALTER TABLE "period_snapshots" DROP CONSTRAINT "period_snapshots_allocation_id_allocations_id_fk";
--> statement-breakpoint
ALTER TABLE "period_snapshots" ADD COLUMN "allocated_quantity" numeric(20, 4) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "period_snapshots" ADD COLUMN "rate" numeric(20, 2);--> statement-breakpoint
ALTER TABLE "period_snapshots" ADD COLUMN "plan_cumulative_quantity" numeric(20, 4) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "periods" ADD COLUMN "baseline_id" uuid;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "period_id" uuid;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "done_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "period_snapshots" ADD CONSTRAINT "period_snapshots_allocation_id_allocations_id_fk" FOREIGN KEY ("allocation_id") REFERENCES "public"."allocations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "periods" ADD CONSTRAINT "periods_baseline_id_baselines_id_fk" FOREIGN KEY ("baseline_id") REFERENCES "public"."baselines"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_period_id_periods_id_fk" FOREIGN KEY ("period_id") REFERENCES "public"."periods"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE FUNCTION period_snapshots_frozen() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.period_id, NEW.allocation_id, NEW.tenant_id, NEW.allocated_quantity, NEW.rate, NEW.plan_quantity, NEW.plan_cumulative_quantity,
      NEW.target_quantity, NEW.achieved_quantity, NEW.cumulative_quantity, NEW.ai_percent)
     IS DISTINCT FROM
     (OLD.period_id, OLD.allocation_id, OLD.tenant_id, OLD.allocated_quantity, OLD.rate, OLD.plan_quantity, OLD.plan_cumulative_quantity,
      OLD.target_quantity, OLD.achieved_quantity, OLD.cumulative_quantity, OLD.ai_percent) THEN
    RAISE EXCEPTION 'Period snapshot values are frozen; only reason, recovery action and task can change';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER period_snapshots_frozen BEFORE UPDATE ON period_snapshots FOR EACH ROW EXECUTE FUNCTION period_snapshots_frozen();
