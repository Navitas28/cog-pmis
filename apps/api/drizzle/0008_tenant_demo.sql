ALTER TABLE "tenants" ADD COLUMN "demo" boolean DEFAULT false NOT NULL;--> statement-breakpoint
-- The seeded demo tenant (src/db/seed/index.ts) keeps its demo tools on databases seeded before this column existed.
UPDATE "tenants" SET "demo" = true WHERE "code" = 'navkar';
