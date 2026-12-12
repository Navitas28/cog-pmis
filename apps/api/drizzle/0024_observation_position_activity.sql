ALTER TABLE "observations" ADD COLUMN "activity_id" uuid;--> statement-breakpoint
ALTER TABLE "observations" ADD COLUMN "position" geometry(Point, 4326);--> statement-breakpoint
ALTER TABLE "observations" ADD COLUMN "position_accuracy_m" double precision;--> statement-breakpoint
ALTER TABLE "observations" ADD CONSTRAINT "observations_activity_id_activities_id_fk" FOREIGN KEY ("activity_id") REFERENCES "public"."activities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "observations_activity" ON "observations" USING btree ("activity_id","captured_at");--> statement-breakpoint
ALTER TABLE "observations" ADD CONSTRAINT "observations_work" CHECK ("observations"."allocation_id" is not null or "observations"."activity_id" is not null);