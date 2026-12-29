CREATE TABLE "gst_fetch_cooldown" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"paused_until" timestamp with time zone,
	"reason" text,
	CONSTRAINT "gst_fetch_cooldown_single_row" CHECK ("gst_fetch_cooldown"."id" = 1)
);
--> statement-breakpoint
ALTER TABLE "import_batches" ADD COLUMN "gst_notified_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "import_batches" ADD COLUMN "gst_lookup_before" jsonb;--> statement-breakpoint
ALTER TABLE "parties" ADD COLUMN "gst_lookup_state" text;--> statement-breakpoint
ALTER TABLE "parties" ADD COLUMN "gst_lookup_gstin" text;--> statement-breakpoint
ALTER TABLE "parties" ADD COLUMN "gst_lookup_batch_id" uuid;--> statement-breakpoint
ALTER TABLE "parties" ADD COLUMN "gst_lookup_attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "parties" ADD COLUMN "gst_lookup_lease_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "parties" ADD COLUMN "gst_filled" jsonb;--> statement-breakpoint
CREATE INDEX "parties_gst_pending" ON "parties" USING btree ("tenant_id","gst_lookup_batch_id") WHERE "parties"."gst_lookup_state" = 'pending';--> statement-breakpoint
CREATE INDEX "parties_gst_batch" ON "parties" USING btree ("tenant_id","gst_lookup_batch_id") WHERE "parties"."gst_lookup_batch_id" is not null;