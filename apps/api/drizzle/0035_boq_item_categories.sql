-- BOQ item categories become a fixed list per vertical pack (domain model 9.2): the pack's stage list keys other
-- than "default". Until now the category was free text that had to equal a key exactly, so stored values are
-- brought to the keys: a value naming a category of the project's pack (key or label, any case) becomes its key;
-- anything else had no effect on progress (it fell back to the default stage list) and is cleared.
-- The lists below are the packs at the time of this migration: building has structure, masonry and finishes, road
-- has none.
UPDATE "boq_items" AS b
SET "category" = CASE
  WHEN p."vertical" = 'building' AND lower(btrim(b."category")) IN ('structure', 'masonry', 'finishes') THEN lower(btrim(b."category"))
  ELSE NULL
END
FROM "projects" AS p
WHERE p."id" = b."project_id"
  AND p."tenant_id" = b."tenant_id"
  AND b."category" IS NOT NULL
  AND b."category" IS DISTINCT FROM (CASE
    WHEN p."vertical" = 'building' AND lower(btrim(b."category")) IN ('structure', 'masonry', 'finishes') THEN lower(btrim(b."category"))
    ELSE NULL
  END);
