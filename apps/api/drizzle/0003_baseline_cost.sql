ALTER TABLE "baseline_allocations" ADD COLUMN "planned_cost" numeric(20, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
CREATE INDEX "observations_allocation" ON "observations" USING btree ("allocation_id","captured_at");--> statement-breakpoint
-- Backfill: baselines frozen before planned cost existed take it from the current budget rates.
UPDATE "baseline_allocations" bal
SET "planned_cost" = round(bal."planned_quantity" * coalesce(b."budget_rate", 0), 2)
FROM "allocations" a JOIN "boq_items" b ON b."id" = a."boq_item_id"
WHERE a."id" = bal."allocation_id";
