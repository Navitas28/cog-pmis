ALTER TABLE "periods" ADD COLUMN "behind_threshold_pct" numeric(5, 2);--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "settings" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "settings" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
-- Project columns become project setting overrides (ADR 0010); default values stay unset so the tenant default applies.
UPDATE "projects" SET "settings" = "settings" || jsonb_build_object('period', jsonb_build_object('kind', 'week', 'closeDay', 'sun')) WHERE "period_kind" = 'week';--> statement-breakpoint
UPDATE "projects" SET "settings" = "settings" || jsonb_build_object('aiConfidenceThreshold', "ai_confidence_threshold"::float8) WHERE "ai_confidence_threshold" <> 0.75;--> statement-breakpoint
-- Periods closed before this migration were reviewed against the fixed 10% threshold.
UPDATE "periods" SET "behind_threshold_pct" = 10 WHERE "status" = 'closed';
