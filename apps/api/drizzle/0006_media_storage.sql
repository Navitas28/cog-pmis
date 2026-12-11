CREATE TABLE "media_links" (
	"tenant_id" uuid NOT NULL,
	"media_id" uuid NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" uuid NOT NULL,
	CONSTRAINT "media_links_media_id_entity_type_entity_id_pk" PRIMARY KEY("media_id","entity_type","entity_id")
);
--> statement-breakpoint
ALTER TABLE "media" ALTER COLUMN "entity_type" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "media" ALTER COLUMN "entity_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "media" ADD COLUMN "status" text DEFAULT 'pending' NOT NULL;--> statement-breakpoint
ALTER TABLE "media" ADD COLUMN "thumb_key" text;--> statement-breakpoint
ALTER TABLE "media" ADD COLUMN "preview_key" text;--> statement-breakpoint
ALTER TABLE "media" ADD COLUMN "width" integer;--> statement-breakpoint
ALTER TABLE "media" ADD COLUMN "height" integer;--> statement-breakpoint
ALTER TABLE "media_links" ADD CONSTRAINT "media_links_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_links" ADD CONSTRAINT "media_links_media_id_media_id_fk" FOREIGN KEY ("media_id") REFERENCES "public"."media"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "media_links_entity" ON "media_links" USING btree ("tenant_id","entity_type","entity_id");--> statement-breakpoint
CREATE INDEX "media_project" ON "media" USING btree ("project_id","status");--> statement-breakpoint
CREATE INDEX "media_pending" ON "media" USING btree ("status","created_at");--> statement-breakpoint
-- Existing photos: one media row per stored file, linked to every entry that shared it. Files uploaded before
-- object storage get their thumbnails from `npm run media:backfill`, which also copies them from local disk.
UPDATE "media" SET "status" = 'ready';--> statement-breakpoint
INSERT INTO "media_links" ("tenant_id", "media_id", "entity_type", "entity_id")
SELECT m."tenant_id", k."keep_id", m."entity_type", m."entity_id"
FROM "media" m
JOIN (SELECT "storage_key", (array_agg("id" ORDER BY "created_at", "id"))[1] AS "keep_id" FROM "media" GROUP BY "storage_key") k ON k."storage_key" = m."storage_key"
ON CONFLICT DO NOTHING;--> statement-breakpoint
DELETE FROM "media" m WHERE NOT EXISTS (SELECT 1 FROM "media_links" l WHERE l."media_id" = m."id");
