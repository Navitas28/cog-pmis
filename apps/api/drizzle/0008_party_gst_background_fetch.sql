ALTER TABLE "import_batches" ADD COLUMN "gst_notified_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "parties" ADD COLUMN "gst_lookup_state" text;--> statement-breakpoint
ALTER TABLE "parties" ADD COLUMN "gst_lookup_gstin" text;--> statement-breakpoint
ALTER TABLE "parties" ADD COLUMN "gst_lookup_batch_id" uuid;--> statement-breakpoint
ALTER TABLE "parties" ADD COLUMN "gst_lookup_attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "parties" ADD COLUMN "gst_lookup_lease_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "parties" ADD COLUMN "gst_filled" jsonb;--> statement-breakpoint
CREATE INDEX "parties_gst_pending" ON "parties" USING btree ("tenant_id","gst_lookup_batch_id") WHERE "parties"."gst_lookup_state" = 'pending';