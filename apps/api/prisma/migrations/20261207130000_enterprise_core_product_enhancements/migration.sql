BEGIN;

-- Keep price history immutable: deactivate previous active Enterprise versions
-- and insert new monthly/yearly versions at the approved ₹8,999 monthly rate.
DO $$
DECLARE found_plan INTEGER;
BEGIN
  SELECT COUNT(*) INTO found_plan
  FROM "SubscriptionPlan" plan
  JOIN "Product" product ON product."id" = plan."productId"
  WHERE product."slug" = 'hrm' AND plan."key" = 'enterprise';
  IF found_plan <> 1 THEN
    RAISE EXCEPTION 'Expected exactly one HRM Enterprise plan; found %.', found_plan;
  END IF;
END $$;

UPDATE "PlanPrice" price
SET "isActive" = FALSE
FROM "SubscriptionPlan" plan
JOIN "Product" product ON product."id" = plan."productId"
WHERE price."planId" = plan."id"
  AND product."slug" = 'hrm'
  AND plan."key" = 'enterprise'
  AND price."currency" = 'INR'
  AND price."billingInterval" IN ('MONTHLY'::"BillingInterval", 'YEARLY'::"BillingInterval")
  AND price."isActive" = TRUE
  AND NOT ((price."billingInterval" = 'MONTHLY'::"BillingInterval" AND price."amountMinor" = 899900)
    OR (price."billingInterval" = 'YEARLY'::"BillingInterval" AND price."amountMinor" = 9898900));

WITH requested("billingInterval", "amountMinor") AS (
  VALUES ('MONTHLY'::"BillingInterval", 899900), ('YEARLY'::"BillingInterval", 9898900)
), plan AS (
  SELECT subscriptionPlan."id" AS "planId"
  FROM "SubscriptionPlan" subscriptionPlan
  JOIN "Product" product ON product."id" = subscriptionPlan."productId"
  WHERE product."slug" = 'hrm' AND subscriptionPlan."key" = 'enterprise'
), versions AS (
  SELECT plan."planId", requested."billingInterval", requested."amountMinor",
         COALESCE(MAX(price."version"), 0) + 1 AS "version"
  FROM plan CROSS JOIN requested
  LEFT JOIN "PlanPrice" price ON price."planId" = plan."planId"
    AND price."billingInterval" = requested."billingInterval" AND price."currency" = 'INR'
  GROUP BY plan."planId", requested."billingInterval", requested."amountMinor"
)
INSERT INTO "PlanPrice" ("id", "planId", "billingInterval", "amountMinor", "currency", "version", "isActive", "createdAt")
SELECT md5("planId" || ':' || "billingInterval"::text || ':' || "version"::text || ':enterprise-8999-20261207')::uuid::text,
       "planId", "billingInterval", "amountMinor", 'INR', "version", TRUE, CURRENT_TIMESTAMP
FROM versions
WHERE NOT EXISTS (
  SELECT 1 FROM "PlanPrice" currentPrice
  WHERE currentPrice."planId" = versions."planId"
    AND currentPrice."billingInterval" = versions."billingInterval"
    AND currentPrice."currency" = 'INR'
    AND currentPrice."amountMinor" = versions."amountMinor"
    AND currentPrice."isActive" = TRUE
)
ON CONFLICT ("planId", "billingInterval", "currency", "version") DO NOTHING;

-- The Professional department cap is a plan entitlement. Enterprise lifecycle
-- and engagement use dedicated module keys, distinct from employee management.
UPDATE "SubscriptionPlan" plan
SET "entitlements" = COALESCE(plan."entitlements", '{}'::jsonb)
  || CASE plan."key" WHEN 'professional' THEN jsonb_build_object('maxDepartments', 5) ELSE '{}'::jsonb END
  || jsonb_build_object('modules', (
    SELECT COALESCE(jsonb_agg(to_jsonb(moduleKey) ORDER BY moduleKey), '[]'::jsonb)
    FROM (
      SELECT DISTINCT moduleKey
      FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(plan."entitlements"->'modules') = 'array' THEN plan."entitlements"->'modules' ELSE '[]'::jsonb END) AS moduleValues(moduleKey)
      WHERE moduleKey NOT IN ('onboarding-offboarding', 'employee-lifecycle', 'lifecycle', 'employee-engagement', 'engagement')
      UNION SELECT 'onboarding-offboarding' WHERE plan."key" = 'enterprise'
      UNION SELECT 'employee-engagement' WHERE plan."key" = 'enterprise'
    ) modules
  )),
  "updatedAt" = CURRENT_TIMESTAMP
FROM "Product" product
WHERE product."id" = plan."productId" AND product."slug" = 'hrm'
  AND plan."key" IN ('professional', 'enterprise');

-- Refresh existing subscription snapshots with the newly included Enterprise
-- modules and Professional department cap. Other entitlement values survive.
UPDATE "TenantSubscription" subscription
SET "entitlements" = COALESCE(subscription."entitlements", '{}'::jsonb)
  || CASE plan."key" WHEN 'professional' THEN jsonb_build_object('maxDepartments', 5) ELSE '{}'::jsonb END
  || jsonb_build_object('modules', (
    SELECT COALESCE(jsonb_agg(to_jsonb(moduleKey) ORDER BY moduleKey), '[]'::jsonb)
    FROM (
      SELECT DISTINCT moduleKey
      FROM jsonb_array_elements_text(CASE
        WHEN jsonb_typeof(subscription."entitlements"->'modules') = 'array' THEN subscription."entitlements"->'modules'
        WHEN jsonb_typeof(plan."entitlements"->'modules') = 'array' THEN plan."entitlements"->'modules'
        ELSE '[]'::jsonb END) AS moduleValues(moduleKey)
      WHERE moduleKey NOT IN ('onboarding-offboarding', 'employee-lifecycle', 'lifecycle', 'employee-engagement', 'engagement')
      UNION SELECT 'onboarding-offboarding' WHERE plan."key" = 'enterprise'
      UNION SELECT 'employee-engagement' WHERE plan."key" = 'enterprise'
    ) modules
  )),
  "updatedAt" = CURRENT_TIMESTAMP
FROM "SubscriptionPlan" plan
WHERE subscription."planId" = plan."id" AND plan."key" IN ('professional', 'enterprise');

-- Demo trials follow the active catalog price; paid/current subscriptions keep
-- their contracted immutable price version until normal renewal or plan change.
UPDATE "TenantSubscription" subscription
SET "priceId" = price."id", "updatedAt" = CURRENT_TIMESTAMP
FROM "SubscriptionPlan" plan
JOIN "Product" product ON product."id" = plan."productId"
JOIN "PlanPrice" price ON price."planId" = plan."id" AND price."billingInterval" = 'MONTHLY'::"BillingInterval"
  AND price."currency" = 'INR' AND price."amountMinor" = 899900 AND price."isActive" = TRUE
WHERE subscription."planId" = plan."id" AND product."slug" = 'hrm'
  AND plan."key" = 'enterprise' AND subscription."status" = 'TRIAL';

WITH definitions("key", "name", "description", "module", "action") AS (
  VALUES
    ('engagement.view', 'View employee engagement', 'View published company updates, celebrations, and birthday notices', 'engagement', 'view'),
    ('engagement.manage', 'Manage employee engagement', 'Create, edit, publish, and archive organization engagement content', 'engagement', 'manage')
)
INSERT INTO "Permission" ("id", "key", "name", "description", "module", "action", "createdAt")
SELECT substr(md5("key"), 1, 8) || '-' || substr(md5("key"), 9, 4) || '-' || substr(md5("key"), 13, 4) || '-' || substr(md5("key"), 17, 4) || '-' || substr(md5("key"), 21, 12),
       "key", "name", "description", "module", "action", CURRENT_TIMESTAMP
FROM definitions
ON CONFLICT ("key") DO NOTHING;

INSERT INTO "RolePermission" ("roleId", "permissionId", "createdAt")
SELECT role."id", permission."id", CURRENT_TIMESTAMP
FROM "Role" role
JOIN "Permission" permission ON permission."key" = 'engagement.manage'
WHERE role."scope" = 'ORGANIZATION' AND role."organizationId" IS NOT NULL AND role."key" IN ('org_admin', 'hr_manager')
ON CONFLICT ("roleId", "permissionId") DO NOTHING;

INSERT INTO "RolePermission" ("roleId", "permissionId", "createdAt")
SELECT role."id", permission."id", CURRENT_TIMESTAMP
FROM "Role" role
JOIN "Permission" permission ON permission."key" = 'engagement.view'
WHERE role."scope" = 'ORGANIZATION' AND role."organizationId" IS NOT NULL AND role."key" IN ('org_admin', 'hr_manager', 'employee')
ON CONFLICT ("roleId", "permissionId") DO NOTHING;

CREATE TYPE "EngagementContentType" AS ENUM ('ANNOUNCEMENT', 'COMPANY_NEWS', 'TEAM_CELEBRATION');
CREATE TYPE "EngagementContentStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'ARCHIVED');

CREATE TABLE "EngagementPost" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "type" "EngagementContentType" NOT NULL,
  "status" "EngagementContentStatus" NOT NULL DEFAULT 'DRAFT',
  "title" TEXT NOT NULL,
  "content" TEXT NOT NULL,
  "publishAt" TIMESTAMP(3),
  "expiresAt" TIMESTAMP(3),
  "createdById" TEXT NOT NULL,
  "updatedById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "deletedAt" TIMESTAMP(3),
  CONSTRAINT "EngagementPost_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "EngagementPost_organization_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "EngagementPost_creator_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "EngagementPost_updater_fkey" FOREIGN KEY ("updatedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE INDEX "EngagementPost_org_status_publish_idx" ON "EngagementPost"("organizationId", "status", "publishAt");
CREATE INDEX "EngagementPost_org_type_status_publish_idx" ON "EngagementPost"("organizationId", "type", "status", "publishAt");

COMMIT;
