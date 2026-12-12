CREATE TABLE "period_activity_snapshots" (
	"period_id" uuid NOT NULL,
	"activity_id" uuid NOT NULL,
	"tenant_id" uuid NOT NULL,
	"wbs" text NOT NULL,
	"name" text NOT NULL,
	"is_summary" boolean NOT NULL,
	"sort" integer NOT NULL,
	"status" text NOT NULL,
	"planned_start" date,
	"planned_finish" date,
	"actual_start" date,
	"actual_finish" date,
	"projected_start" date,
	"projected_finish" date,
	"delay_days" integer,
	"critical" boolean NOT NULL,
	"planned_percent" numeric(6, 2),
	"achieved_percent" numeric(6, 2),
	"done_percent" numeric(6, 2),
	"measured_percent" numeric(6, 2),
	CONSTRAINT "period_activity_snapshots_period_id_activity_id_pk" PRIMARY KEY("period_id","activity_id")
);
--> statement-breakpoint
ALTER TABLE "period_snapshots" ADD COLUMN "measured_quantity" numeric(20, 4);--> statement-breakpoint
ALTER TABLE "period_snapshots" ADD COLUMN "budget_rate" numeric(20, 2);--> statement-breakpoint
ALTER TABLE "period_activity_snapshots" ADD CONSTRAINT "period_activity_snapshots_period_id_periods_id_fk" FOREIGN KEY ("period_id") REFERENCES "public"."periods"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "period_activity_snapshots" ADD CONSTRAINT "period_activity_snapshots_activity_id_activities_id_fk" FOREIGN KEY ("activity_id") REFERENCES "public"."activities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "period_activity_snapshots" ADD CONSTRAINT "period_activity_snapshots_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;