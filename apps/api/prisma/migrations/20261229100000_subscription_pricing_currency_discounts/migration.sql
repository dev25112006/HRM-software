ALTER TYPE "BillingInterval" ADD VALUE 'SIX_MONTHLY';
CREATE TYPE "PlanPriceKind" AS ENUM ('BASE', 'ADD_ON', 'LEGACY_FLAT');
CREATE TYPE "DiscountType" AS ENUM ('PERCENTAGE', 'FIXED_AMOUNT');
ALTER TABLE "PlanPrice" ADD COLUMN "pricingKind" "PlanPriceKind" NOT NULL DEFAULT 'LEGACY_FLAT';
ALTER TABLE "PlanPrice" ALTER COLUMN "pricingKind" SET DEFAULT 'BASE';
DROP INDEX IF EXISTS "PlanPrice_planId_billingInterval_currency_version_key";
CREATE UNIQUE INDEX "PlanPrice_planId_billingInterval_currency_pricingKind_version_key" ON "PlanPrice"("planId", "billingInterval", "currency", "pricingKind", "version");
ALTER TABLE "TenantSubscription" ADD COLUMN "billingCountry" VARCHAR(2), ADD COLUMN "billingCurrency" VARCHAR(3);
ALTER TABLE "CommerceOrder" ADD COLUMN "discountCode" TEXT, ADD COLUMN "discountMinor" INTEGER NOT NULL DEFAULT 0;
CREATE TABLE "SubscriptionDiscount" (
  "id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "discountType" "DiscountType" NOT NULL,
  "value" INTEGER NOT NULL,
  "currency" VARCHAR(3),
  "eligiblePlanKeys" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "startsAt" TIMESTAMP(3) NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "maxUses" INTEGER,
  "maxUsesPerCustomer" INTEGER NOT NULL DEFAULT 1,
  "isActive" BOOLEAN NOT NULL DEFAULT false,
  "isFoundingOffer" BOOLEAN NOT NULL DEFAULT false,
  "foundingOfferApproved" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "SubscriptionDiscount_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "SubscriptionDiscountRedemption" (
  "id" TEXT NOT NULL,
  "discountId" TEXT NOT NULL,
  "orderId" TEXT NOT NULL,
  "customerId" TEXT NOT NULL,
  "discountMinor" INTEGER NOT NULL,
  "originalTotalMinor" INTEGER NOT NULL,
  "finalTotalMinor" INTEGER NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SubscriptionDiscountRedemption_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "SubscriptionDiscount_code_key" ON "SubscriptionDiscount"("code");
CREATE INDEX "SubscriptionDiscount_isActive_startsAt_expiresAt_idx" ON "SubscriptionDiscount"("isActive", "startsAt", "expiresAt");
CREATE UNIQUE INDEX "SubscriptionDiscountRedemption_orderId_key" ON "SubscriptionDiscountRedemption"("orderId");
CREATE INDEX "SubscriptionDiscountRedemption_discountId_customerId_idx" ON "SubscriptionDiscountRedemption"("discountId", "customerId");
ALTER TABLE "SubscriptionDiscountRedemption" ADD CONSTRAINT "SubscriptionDiscountRedemption_discountId_fkey" FOREIGN KEY ("discountId") REFERENCES "SubscriptionDiscount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SubscriptionDiscountRedemption" ADD CONSTRAINT "SubscriptionDiscountRedemption_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "CommerceOrder"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Payment-aware discount reservations and renewal capacity scheduling.
CREATE TYPE "DiscountRedemptionStatus" AS ENUM ('RESERVED', 'CONFIRMED', 'RELEASED');
ALTER TABLE "SubscriptionDiscount" ADD COLUMN "description" TEXT,
  ADD COLUMN "eligibleCurrencies" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN "eligibleBillingCycles" "BillingInterval"[] NOT NULL DEFAULT ARRAY[]::"BillingInterval"[],
  ADD COLUMN "minimumEmployees" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "allowStacking" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "SubscriptionDiscountRedemption" ADD COLUMN "status" "DiscountRedemptionStatus" NOT NULL DEFAULT 'RESERVED',
  ADD COLUMN "reservationExpiresAt" TIMESTAMP(3),
  ADD COLUMN "confirmedAt" TIMESTAMP(3);
UPDATE "SubscriptionDiscountRedemption" AS redemption
SET "status" = 'CONFIRMED', "confirmedAt" = COALESCE(payment."verifiedAt", redemption."createdAt")
FROM "CommercePayment" AS payment
WHERE payment."orderId" = redemption."orderId" AND payment."status" = 'SUCCEEDED' AND payment."verifiedAt" IS NOT NULL;
UPDATE "SubscriptionDiscountRedemption" AS redemption
SET "status" = 'RELEASED'
FROM "CommerceOrder" AS order_row
WHERE order_row."id" = redemption."orderId"
  AND redemption."status" = 'RESERVED'
  AND (order_row."status" IN ('PAYMENT_FAILED', 'CANCELLED') OR redemption."createdAt" < NOW() - INTERVAL '30 minutes');
UPDATE "SubscriptionDiscountRedemption"
SET "reservationExpiresAt" = "createdAt" + INTERVAL '30 minutes'
WHERE "status" = 'RESERVED';
CREATE INDEX "SubscriptionDiscountRedemption_discountId_status_reservationExpiresAt_idx"
  ON "SubscriptionDiscountRedemption"("discountId", "status", "reservationExpiresAt");
CREATE INDEX "SubscriptionDiscountRedemption_customerId_status_idx"
  ON "SubscriptionDiscountRedemption"("customerId", "status");
ALTER TABLE "TenantSubscription" ADD COLUMN "scheduledEmployeeCapacity" INTEGER,
  ADD COLUMN "scheduledEmployeeCapacityAt" TIMESTAMP(3),
  ADD COLUMN "scheduledEmployeeCapacityCancelledAt" TIMESTAMP(3);
