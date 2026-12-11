CREATE TABLE "baseline_allocations" (
	"baseline_id" uuid NOT NULL,
	"activity_id" uuid NOT NULL,
	"allocation_id" uuid NOT NULL,
	"tenant_id" uuid NOT NULL,
	"planned_quantity" numeric(20, 4) NOT NULL,
	"planned_value" numeric(20, 2) NOT NULL,
	CONSTRAINT "baseline_allocations_baseline_id_activity_id_allocation_id_pk" PRIMARY KEY("baseline_id","activity_id","allocation_id")
);
--> statement-breakpoint
ALTER TABLE "baseline_allocations" ADD CONSTRAINT "baseline_allocations_baseline_id_baselines_id_fk" FOREIGN KEY ("baseline_id") REFERENCES "public"."baselines"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "baseline_allocations" ADD CONSTRAINT "baseline_allocations_activity_id_activities_id_fk" FOREIGN KEY ("activity_id") REFERENCES "public"."activities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "baseline_allocations" ADD CONSTRAINT "baseline_allocations_allocation_id_allocations_id_fk" FOREIGN KEY ("allocation_id") REFERENCES "public"."allocations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "baseline_allocations" ADD CONSTRAINT "baseline_allocations_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "baseline_allocations_allocation" ON "baseline_allocations" USING btree ("allocation_id");--> statement-breakpoint
-- Backfill: baselines frozen before this table existed get their cost loading from the current links,
-- split evenly when an allocation is linked to several activities (same rule as freezeBaseline).
INSERT INTO "baseline_allocations" ("baseline_id", "activity_id", "allocation_id", "tenant_id", "planned_quantity", "planned_value")
SELECT ba."baseline_id", ba."activity_id", aa."allocation_id", ba."tenant_id",
       a."quantity" / l."shares", round(a."quantity" * coalesce(b."rate", 0) / l."shares", 2)
FROM "baseline_activities" ba
JOIN "activities" act ON act."id" = ba."activity_id" AND NOT act."is_summary"
  AND ba."planned_start" IS NOT NULL AND ba."planned_finish" IS NOT NULL
JOIN "activity_allocations" aa ON aa."activity_id" = ba."activity_id"
JOIN (
  SELECT aa2."allocation_id", count(*) AS "shares"
  FROM "activity_allocations" aa2 JOIN "activities" a2 ON a2."id" = aa2."activity_id" AND NOT a2."is_summary"
    AND a2."planned_start" IS NOT NULL AND a2."planned_finish" IS NOT NULL
  GROUP BY aa2."allocation_id"
) l ON l."allocation_id" = aa."allocation_id"
JOIN "allocations" a ON a."id" = aa."allocation_id"
JOIN "boq_items" b ON b."id" = a."boq_item_id";
