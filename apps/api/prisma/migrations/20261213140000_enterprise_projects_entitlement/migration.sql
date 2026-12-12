BEGIN;

-- Projects and Tasks were added after the HRM Enterprise entitlement snapshots
-- were originally provisioned. Add only this Enterprise capability while
-- preserving every other catalog and subscription entitlement.
DO $$
DECLARE enterprise_plans INTEGER;
BEGIN
  SELECT COUNT(*) INTO enterprise_plans
  FROM "SubscriptionPlan" plan
  JOIN "Product" product ON product."id" = plan."productId"
  WHERE product."slug" = 'hrm' AND plan."key" = 'enterprise';
  IF enterprise_plans <> 1 THEN
    RAISE EXCEPTION 'Expected exactly one HRM Enterprise plan; found %.', enterprise_plans;
  END IF;
  IF EXISTS (
    SELECT 1
    FROM "SubscriptionPlan" plan
    JOIN "Product" product ON product."id" = plan."productId"
    WHERE product."slug" = 'hrm' AND plan."key" = 'enterprise'
      AND jsonb_typeof(plan."entitlements"->'modules') IS DISTINCT FROM 'array'
  ) THEN
    RAISE EXCEPTION 'The HRM Enterprise module catalog is not a JSON array; refusing to overwrite existing module configuration.';
  END IF;
END $$;

UPDATE "SubscriptionPlan" plan
SET "entitlements" = jsonb_set(
  COALESCE(plan."entitlements", '{}'::jsonb),
  '{modules}',
  (
    SELECT COALESCE(jsonb_agg(to_jsonb(module_key) ORDER BY module_key), '[]'::jsonb)
    FROM (
      SELECT DISTINCT module_key
      FROM jsonb_array_elements_text(CASE
        WHEN jsonb_typeof(plan."entitlements"->'modules') = 'array' THEN plan."entitlements"->'modules'
        ELSE '[]'::jsonb END) AS existing(module_key)
      UNION SELECT 'projects'
    ) modules
  ),
  TRUE
),
"updatedAt" = CURRENT_TIMESTAMP
FROM "Product" product
WHERE product."id" = plan."productId"
  AND product."slug" = 'hrm'
  AND plan."key" = 'enterprise';

-- A snapshot array takes precedence over the catalog at runtime. Backfill only
-- active, trial, grace-period, or suspended Enterprise subscriptions that have
-- an explicit module array missing projects. Null/legacy snapshots inherit the
-- corrected catalog automatically.
UPDATE "TenantSubscription" subscription
SET "entitlements" = jsonb_set(
  COALESCE(subscription."entitlements", '{}'::jsonb),
  '{modules}',
  (
    SELECT COALESCE(jsonb_agg(to_jsonb(module_key) ORDER BY module_key), '[]'::jsonb)
    FROM (
      SELECT DISTINCT module_key
      FROM jsonb_array_elements_text(CASE
        WHEN jsonb_typeof(subscription."entitlements"->'modules') = 'array' THEN subscription."entitlements"->'modules'
        ELSE '[]'::jsonb END) AS existing(module_key)
      UNION SELECT 'projects'
    ) modules
  ),
  TRUE
),
"updatedAt" = CURRENT_TIMESTAMP
FROM "SubscriptionPlan" plan
JOIN "Product" product ON product."id" = plan."productId"
WHERE subscription."planId" = plan."id"
  AND product."slug" = 'hrm'
  AND plan."key" = 'enterprise'
  AND subscription."status" IN ('ACTIVE', 'TRIAL', 'PAST_DUE', 'SUSPENDED')
  AND jsonb_typeof(subscription."entitlements"->'modules') = 'array'
  AND NOT (subscription."entitlements"->'modules' @> '["projects"]'::jsonb);

COMMIT;
