-- Add payment allocation without guessing amounts for historical partial or unknown statuses.
ALTER TABLE "VendorPurchase"
  ADD COLUMN "amountPaid" DECIMAL(14,2);

-- Existing fully paid and unpaid records have an unambiguous allocation from their status.
UPDATE "VendorPurchase"
SET "amountPaid" = CASE
  WHEN lower("paymentStatus") = 'paid' THEN "totalAmount"
  WHEN lower("paymentStatus") IN ('unpaid', 'due') THEN 0
  ELSE NULL
END;

ALTER TABLE "VendorPurchase"
  ADD CONSTRAINT "VendorPurchase_amountPaid_range_check"
  CHECK ("amountPaid" IS NULL OR ("amountPaid" >= 0 AND "amountPaid" <= "totalAmount"));
