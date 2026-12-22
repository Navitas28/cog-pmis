CREATE TABLE "gst_fetch_cooldown" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"paused_until" timestamp with time zone,
	"reason" text,
	CONSTRAINT "gst_fetch_cooldown_single_row" CHECK ("gst_fetch_cooldown"."id" = 1)
);
