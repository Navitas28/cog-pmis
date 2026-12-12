-- Payment terms (ADR 0013): every contract keeps its retention percent inside its payment terms.
UPDATE "contracts" SET "payment_terms" = jsonb_set("payment_terms", '{retentionPercent}', to_jsonb(trim(trailing '.' from trim(trailing '0' from "retention_percent"::text))));
--> statement-breakpoint
-- Billed and certified amounts now come from running bills. Inflow rows on those bases were project-level amounts
-- with no bill behind them (generated demo history; no API ever wrote them), so they go.
DELETE FROM "cash_transactions" WHERE "direction" = 'in' AND "basis" IN ('billed', 'certified');
--> statement-breakpoint
ALTER TABLE "cash_transactions" ADD CONSTRAINT "cash_transactions_inflow_received" CHECK ("direction" <> 'in' OR "basis" = 'received');
--> statement-breakpoint
ALTER TABLE "cash_transactions" ADD CONSTRAINT "cash_transactions_bill_inflow" CHECK ("bill_id" IS NULL OR "direction" = 'in');
