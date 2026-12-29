ALTER TABLE "import_batch_rows" DROP CONSTRAINT "import_batch_rows_action";--> statement-breakpoint
ALTER TABLE "import_batches" ADD COLUMN "delete_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "import_batch_rows" ADD CONSTRAINT "import_batch_rows_action" CHECK ("import_batch_rows"."action" in ('create', 'update', 'skip', 'error', 'delete'));