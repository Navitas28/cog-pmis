-- The tokens each Cortex Analyst question used, kept apart from the conversations so that deleting a chat never gives
-- the daily share back (ADR 0045). Removed with the person; rows older than the share's day are cleaned up daily.
CREATE TABLE "assistant_token_use" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"identity_id" uuid NOT NULL,
	"used_at" timestamp with time zone DEFAULT now() NOT NULL,
	"tokens" integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE "assistant_token_use" ADD CONSTRAINT "assistant_token_use_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_token_use" ADD CONSTRAINT "assistant_token_use_identity_id_identities_id_fk" FOREIGN KEY ("identity_id") REFERENCES "public"."identities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "assistant_token_use_person" ON "assistant_token_use" USING btree ("tenant_id","identity_id","used_at");