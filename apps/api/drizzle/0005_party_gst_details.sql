ALTER TABLE "parties" ADD COLUMN "legal_name" text;--> statement-breakpoint
ALTER TABLE "parties" ADD COLUMN "trade_name" text;--> statement-breakpoint
ALTER TABLE "parties" ADD COLUMN "address" text;--> statement-breakpoint
ALTER TABLE "parties" ADD COLUMN "state" text;--> statement-breakpoint
ALTER TABLE "parties" ADD COLUMN "gst_status" text;--> statement-breakpoint
CREATE UNIQUE INDEX "parties_tenant_gstin" ON "parties" USING btree ("tenant_id","tax_id") WHERE "parties"."tax_id" ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$';