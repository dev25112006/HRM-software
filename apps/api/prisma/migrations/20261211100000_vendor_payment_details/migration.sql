BEGIN;

CREATE TYPE "VendorPaymentStatus" AS ENUM ('PAID', 'PARTIAL', 'DUE');

ALTER TABLE "Vendor"
  ADD COLUMN "invoiceDetails" TEXT,
  ADD COLUMN "paymentDetails" TEXT,
  ADD COLUMN "paymentStatus" "VendorPaymentStatus" NOT NULL DEFAULT 'DUE';

UPDATE "Vendor"
SET "invoiceDetails" = "description",
    "paymentDetails" = "notes";

COMMIT;
