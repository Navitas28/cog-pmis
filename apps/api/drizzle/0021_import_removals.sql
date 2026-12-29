-- Imports that remove existing records (ADR 0047). "if not exists": databases of its branch had this change as 0016 or 0020.
ALTER TABLE "import_batch_rows" DROP CONSTRAINT "import_batch_rows_action";--> statement-breakpoint
ALTER TABLE "import_batches" ADD COLUMN IF NOT EXISTS "delete_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "import_batch_rows" ADD CONSTRAINT "import_batch_rows_action" CHECK ("import_batch_rows"."action" in ('create', 'update', 'skip', 'error', 'delete'));