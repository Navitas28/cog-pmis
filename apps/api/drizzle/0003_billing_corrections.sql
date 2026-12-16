ALTER TABLE "cash_transactions" ADD COLUMN "reversal_of" uuid;--> statement-breakpoint
ALTER TABLE "cash_transactions" ADD COLUMN "set_off_bill_id" uuid;--> statement-breakpoint
ALTER TABLE "cash_transactions" ADD COLUMN "retention_bill_id" uuid;--> statement-breakpoint
ALTER TABLE "cash_transactions" ADD CONSTRAINT "cash_transactions_reversal_of_cash_transactions_id_fk" FOREIGN KEY ("reversal_of") REFERENCES "public"."cash_transactions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_transactions" ADD CONSTRAINT "cash_transactions_set_off_bill_id_running_bills_id_fk" FOREIGN KEY ("set_off_bill_id") REFERENCES "public"."running_bills"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_transactions" ADD CONSTRAINT "cash_transactions_retention_bill_id_running_bills_id_fk" FOREIGN KEY ("retention_bill_id") REFERENCES "public"."running_bills"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "cash_transactions_reversal_of" ON "cash_transactions" USING btree ("reversal_of");