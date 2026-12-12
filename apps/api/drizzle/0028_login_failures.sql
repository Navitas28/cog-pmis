CREATE TABLE "login_failures" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"method" text NOT NULL,
	"subject" text NOT NULL,
	"ip" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "login_failures_method" CHECK ("login_failures"."method" in ('otp', 'password'))
);
--> statement-breakpoint
CREATE INDEX "login_failures_subject" ON "login_failures" USING btree ("method","subject","created_at");--> statement-breakpoint
CREATE INDEX "login_failures_ip" ON "login_failures" USING btree ("method","ip","created_at");--> statement-breakpoint
CREATE INDEX "login_failures_created" ON "login_failures" USING btree ("created_at");