CREATE TABLE "otp_challenges" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"phone" text NOT NULL,
	"ip" text NOT NULL,
	"code_hash" text NOT NULL,
	"sent" boolean NOT NULL,
	"failed_attempts" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"consumed_at" timestamp with time zone,
	CONSTRAINT "otp_challenges_failed_attempts" CHECK ("otp_challenges"."failed_attempts" >= 0)
);
--> statement-breakpoint
ALTER TABLE "identities" ALTER COLUMN "password_hash" DROP NOT NULL;--> statement-breakpoint
CREATE INDEX "otp_challenges_phone" ON "otp_challenges" USING btree ("phone","created_at");--> statement-breakpoint
CREATE INDEX "otp_challenges_ip" ON "otp_challenges" USING btree ("ip","created_at");--> statement-breakpoint
CREATE INDEX "otp_challenges_created" ON "otp_challenges" USING btree ("created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "identities_tenant_phone" ON "identities" USING btree ("home_tenant_id","phone");--> statement-breakpoint
ALTER TABLE "identities" ADD CONSTRAINT "identities_phone_e164" CHECK ("identities"."phone" ~ '^\+[1-9][0-9]{7,14}$');