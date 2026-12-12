-- Measured quantity and budget rate are frozen with the other snapshot values (backlog C7, ADR 0017).
CREATE OR REPLACE FUNCTION period_snapshots_frozen() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.period_id, NEW.allocation_id, NEW.tenant_id, NEW.allocated_quantity, NEW.rate, NEW.plan_quantity, NEW.plan_cumulative_quantity,
      NEW.target_quantity, NEW.achieved_quantity, NEW.cumulative_quantity, NEW.ai_percent, NEW.measured_quantity, NEW.budget_rate)
     IS DISTINCT FROM
     (OLD.period_id, OLD.allocation_id, OLD.tenant_id, OLD.allocated_quantity, OLD.rate, OLD.plan_quantity, OLD.plan_cumulative_quantity,
      OLD.target_quantity, OLD.achieved_quantity, OLD.cumulative_quantity, OLD.ai_percent, OLD.measured_quantity, OLD.budget_rate) THEN
    RAISE EXCEPTION 'Period snapshot values are frozen; only reason, recovery action and task can change';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
-- Activity snapshots have no reviewable fields: every update is rejected.
CREATE FUNCTION period_activity_snapshots_frozen() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Activity snapshots are frozen';
END $$;--> statement-breakpoint
CREATE TRIGGER period_activity_snapshots_frozen BEFORE UPDATE ON period_activity_snapshots FOR EACH ROW EXECUTE FUNCTION period_activity_snapshots_frozen();
