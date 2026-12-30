-- Preserve existing plan/subscription records while supplying safe defaults
-- for the shared employee minimum and tax-inclusive plan policy.
UPDATE "SubscriptionPlan"
SET "entitlements" =
  jsonb_set(
    jsonb_set(
      COALESCE("entitlements", '{}'::jsonb),
      '{minimumBillableEmployees}',
      to_jsonb(GREATEST(
        10,
        COALESCE(
          CASE WHEN jsonb_typeof(COALESCE("entitlements", '{}'::jsonb) -> 'minimumBillableEmployees') = 'number'
            AND ("entitlements" ->> 'minimumBillableEmployees') ~ '^[0-9]+(\.[0-9]+)?$' THEN
            CASE WHEN CEIL(("entitlements" ->> 'minimumBillableEmployees')::numeric) <= 2147483647
              THEN CEIL(("entitlements" ->> 'minimumBillableEmployees')::numeric)::integer
              ELSE 2147483647
            END
          END,
          10
        )
      )),
      true
    ),
    '{taxMode}',
    CASE
      WHEN COALESCE("entitlements", '{}'::jsonb) ? 'taxMode' THEN "entitlements" -> 'taxMode'
      ELSE '"INCLUSIVE"'::jsonb
    END,
    true
  )
  ||
  CASE
    WHEN COALESCE("entitlements", '{}'::jsonb) ? 'displayOrder'
      THEN '{}'::jsonb
    ELSE '{"displayOrder":0}'::jsonb
  END
WHERE "key" IN ('professional', 'enterprise');

UPDATE "TenantSubscription"
SET "entitlements" =
  jsonb_set(
    COALESCE("entitlements", '{}'::jsonb),
    '{minimumBillableEmployees}',
    to_jsonb(GREATEST(
      10,
      COALESCE(
        CASE WHEN jsonb_typeof(COALESCE("entitlements", '{}'::jsonb) -> 'minimumBillableEmployees') = 'number'
          AND ("entitlements" ->> 'minimumBillableEmployees') ~ '^[0-9]+(\.[0-9]+)?$' THEN
          CASE WHEN CEIL(("entitlements" ->> 'minimumBillableEmployees')::numeric) <= 2147483647
            THEN CEIL(("entitlements" ->> 'minimumBillableEmployees')::numeric)::integer
            ELSE 2147483647
          END
        END,
        10
      )
    )),
    true
  )
WHERE "planId" IN (
  SELECT "id" FROM "SubscriptionPlan"
  WHERE "key" IN ('professional', 'enterprise')
);

UPDATE "TenantSubscription" AS subscription
SET "billingCurrency" = price."currency"
FROM "PlanPrice" AS price
WHERE subscription."priceId" = price."id"
  AND subscription."planId" = price."planId"
  AND subscription."billingCurrency" IS NULL
  AND price."currency" IN ('INR', 'USD', 'AED', 'SAR');

UPDATE "TenantSubscription"
SET "billingCountry" = CASE "billingCurrency"
  WHEN 'INR' THEN 'IN'
  WHEN 'AED' THEN 'AE'
  WHEN 'SAR' THEN 'SA'
  ELSE "billingCountry"
END
WHERE "billingCountry" IS NULL
  AND "billingCurrency" IN ('INR', 'AED', 'SAR');
