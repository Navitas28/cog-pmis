-- Variations (backlog C2, ADR 0012): existing values become original values; no history variations are created.
--
-- 1. Items already on the contract keep their quantity and rate as their original values.
UPDATE "boq_items" SET "original_quantity" = "quantity", "original_rate" = "rate"
WHERE "is_leaf" AND "status" IN ('confirmed', 'cancelled', 'cancellation_requested', 'change_requested');
--> statement-breakpoint
-- 2. Items in change_requested had their confirmed values overwritten in place. Their original values are the ones
--    before the first edit that moved them out of confirmed, which the audit log kept. Without such an entry the
--    current values stay the original values.
UPDATE "boq_items" b SET
  "original_quantity" = coalesce((fc."before"->>'quantity')::numeric, b."quantity"),
  "original_rate" = coalesce((fc."before"->>'rate')::numeric, b."rate")
FROM (
  SELECT DISTINCT ON ("entity_id") "entity_id", "tenant_id", "before"
  FROM "audit_log"
  WHERE "entity_type" = 'boq_item' AND "action" = 'update'
    AND "before"->>'status' = 'confirmed' AND "after"->>'status' = 'change_requested'
  ORDER BY "entity_id", "at"
) fc
WHERE b."id" = fc."entity_id" AND b."tenant_id" = fc."tenant_id" AND b."status" = 'change_requested';
--> statement-breakpoint
-- 3. The edits themselves become a draft variation per contract, so the project manager can submit them for
--    approval instead of losing them.
INSERT INTO "variations" ("tenant_id", "project_id", "contract_id", "number", "title", "reason", "description", "status", "source", "created_by")
SELECT c."tenant_id", c."project_id", c."id",
  coalesce((SELECT max(v."number") FROM "variations" v WHERE v."contract_id" = c."id"), 0) + 1,
  'Changes made before variations',
  'other',
  'Quantity and rate edits made on confirmed items before variations existed. Submit to make them part of the contract, or delete.',
  'draft', 'migration',
  (SELECT a."actor_id" FROM "audit_log" a JOIN "boq_items" i ON i."id" = a."entity_id" AND i."tenant_id" = a."tenant_id"
    WHERE a."entity_type" = 'boq_item' AND a."action" = 'update' AND i."contract_id" = c."id" AND i."status" = 'change_requested'
    ORDER BY a."at" DESC LIMIT 1)
FROM "contracts" c
WHERE EXISTS (
  SELECT 1 FROM "boq_items" i
  WHERE i."contract_id" = c."id" AND i."status" = 'change_requested' AND i."is_leaf"
    AND (i."quantity" IS DISTINCT FROM i."original_quantity" OR i."rate" IS DISTINCT FROM i."original_rate")
);
--> statement-breakpoint
INSERT INTO "variation_lines" ("tenant_id", "variation_id", "sort", "kind", "boq_item_id", "proposed_quantity", "before_quantity", "before_rate")
SELECT i."tenant_id", v."id", i."sort" * 2, 'quantity', i."id", coalesce(i."quantity", 0) - coalesce(i."original_quantity", 0), i."original_quantity", i."original_rate"
FROM "boq_items" i JOIN "variations" v ON v."contract_id" = i."contract_id" AND v."tenant_id" = i."tenant_id" AND v."source" = 'migration' AND v."status" = 'draft'
WHERE i."status" = 'change_requested' AND i."is_leaf" AND i."quantity" IS DISTINCT FROM i."original_quantity";
--> statement-breakpoint
INSERT INTO "variation_lines" ("tenant_id", "variation_id", "sort", "kind", "boq_item_id", "proposed_rate", "effective_date", "before_quantity", "before_rate")
SELECT i."tenant_id", v."id", i."sort" * 2 + 1, 'rate', i."id", i."rate", current_date, i."original_quantity", i."original_rate"
FROM "boq_items" i JOIN "variations" v ON v."contract_id" = i."contract_id" AND v."tenant_id" = i."tenant_id" AND v."source" = 'migration' AND v."status" = 'draft'
WHERE i."status" = 'change_requested' AND i."is_leaf" AND i."rate" IS NOT NULL AND i."rate" IS DISTINCT FROM i."original_rate";
--> statement-breakpoint
-- 4. The items go back to their confirmed values. change_requested and cancellation_requested are no longer statuses:
--    changes and cancellations are variation lines.
UPDATE "boq_items" SET "quantity" = "original_quantity", "rate" = "original_rate", "status" = 'confirmed'
WHERE "status" = 'change_requested' AND "is_leaf";
--> statement-breakpoint
UPDATE "boq_items" SET "status" = 'confirmed' WHERE "status" IN ('change_requested', 'cancellation_requested');
