CREATE TABLE "measurements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"allocation_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"measured_on" date NOT NULL,
	"rows" jsonb NOT NULL,
	"quantity" numeric(20, 4) NOT NULL,
	"from_chainage" numeric(20, 4),
	"to_chainage" numeric(20, 4),
	"note" text,
	"status" text DEFAULT 'draft' NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"submitted_at" timestamp with time zone,
	"decided_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "running_bill_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"bill_id" uuid NOT NULL,
	"allocation_id" uuid NOT NULL,
	"boq_item_id" uuid NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL,
	"measured_quantity" numeric(20, 4) NOT NULL,
	"previous_quantity" numeric(20, 4) NOT NULL,
	"previous_amount" numeric(20, 2) NOT NULL,
	"claimed_quantity" numeric(20, 4) NOT NULL,
	"claimed_amount" numeric(20, 2) NOT NULL,
	"certified_quantity" numeric(20, 4),
	"certified_amount" numeric(20, 2),
	"reason" text,
	"comment" text
);
--> statement-breakpoint
CREATE TABLE "running_bills" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"bill_date" date NOT NULL,
	"measured_up_to" date NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"terms" jsonb NOT NULL,
	"claimed_amount" numeric(20, 2) DEFAULT '0' NOT NULL,
	"certified_amount" numeric(20, 2),
	"previous_amount" numeric(20, 2) DEFAULT '0' NOT NULL,
	"retention_amount" numeric(20, 2) DEFAULT '0' NOT NULL,
	"advance_recovery" numeric(20, 2) DEFAULT '0' NOT NULL,
	"net_payable" numeric(20, 2) DEFAULT '0' NOT NULL,
	"certified_on" date,
	"certification_reference" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"submitted_at" timestamp with time zone,
	"claimed_at" timestamp with time zone,
	"certified_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "cash_transactions" ADD COLUMN "bill_id" uuid;--> statement-breakpoint
ALTER TABLE "cash_transactions" ADD COLUMN "created_by" uuid;--> statement-breakpoint
ALTER TABLE "contracts" ADD COLUMN "payment_terms" jsonb DEFAULT '{"creditDays":30,"retentionPercent":"0","retentionRelease":[{"percent":"50","event":"completion"},{"percent":"50","event":"defect_liability_end"}],"defectLiabilityMonths":12,"advanceAmount":"0","advanceRecoveryPercent":"0"}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "measurements" ADD CONSTRAINT "measurements_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "measurements" ADD CONSTRAINT "measurements_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "measurements" ADD CONSTRAINT "measurements_allocation_id_allocations_id_fk" FOREIGN KEY ("allocation_id") REFERENCES "public"."allocations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "measurements" ADD CONSTRAINT "measurements_created_by_identities_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."identities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "running_bill_lines" ADD CONSTRAINT "running_bill_lines_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "running_bill_lines" ADD CONSTRAINT "running_bill_lines_bill_id_running_bills_id_fk" FOREIGN KEY ("bill_id") REFERENCES "public"."running_bills"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "running_bill_lines" ADD CONSTRAINT "running_bill_lines_allocation_id_allocations_id_fk" FOREIGN KEY ("allocation_id") REFERENCES "public"."allocations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "running_bill_lines" ADD CONSTRAINT "running_bill_lines_boq_item_id_boq_items_id_fk" FOREIGN KEY ("boq_item_id") REFERENCES "public"."boq_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "running_bills" ADD CONSTRAINT "running_bills_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "running_bills" ADD CONSTRAINT "running_bills_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "running_bills" ADD CONSTRAINT "running_bills_contract_id_contracts_id_fk" FOREIGN KEY ("contract_id") REFERENCES "public"."contracts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "running_bills" ADD CONSTRAINT "running_bills_created_by_identities_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."identities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "measurements_project_number" ON "measurements" USING btree ("project_id","number");--> statement-breakpoint
CREATE INDEX "measurements_allocation" ON "measurements" USING btree ("allocation_id","status","measured_on");--> statement-breakpoint
CREATE UNIQUE INDEX "running_bill_lines_bill_allocation" ON "running_bill_lines" USING btree ("bill_id","allocation_id");--> statement-breakpoint
CREATE INDEX "running_bill_lines_allocation" ON "running_bill_lines" USING btree ("allocation_id");--> statement-breakpoint
CREATE UNIQUE INDEX "running_bills_contract_number" ON "running_bills" USING btree ("contract_id","number");--> statement-breakpoint
CREATE INDEX "running_bills_project" ON "running_bills" USING btree ("project_id","status");--> statement-breakpoint
ALTER TABLE "cash_transactions" ADD CONSTRAINT "cash_transactions_bill_id_running_bills_id_fk" FOREIGN KEY ("bill_id") REFERENCES "public"."running_bills"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_transactions" ADD CONSTRAINT "cash_transactions_created_by_identities_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."identities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "cash_transactions_bill" ON "cash_transactions" USING btree ("bill_id");