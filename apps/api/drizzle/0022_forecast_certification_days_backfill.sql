-- Payment terms gain certification days (ADR 0015): contracts and the terms copied to existing bills get the default of 14.
UPDATE "contracts" SET "payment_terms" = jsonb_set("payment_terms", '{certificationDays}', '14'::jsonb) WHERE NOT ("payment_terms" ? 'certificationDays');--> statement-breakpoint
UPDATE "running_bills" SET "terms" = jsonb_set("terms", '{certificationDays}', '14'::jsonb) WHERE NOT ("terms" ? 'certificationDays');
