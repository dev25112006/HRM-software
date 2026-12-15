BEGIN;

-- Purchase history is tenant scoped and retains records independently of vendor archival.
-- The composite unique key supports the tenant-safe VendorPurchase foreign key.
ALTER TABLE "Vendor" ADD COLUMN IF NOT EXISTS "taxId" TEXT;
ALTER TABLE "Vendor" ADD COLUMN IF NOT EXISTS "paymentTerms" TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS "Vendor_id_organizationId_key" ON "Vendor"("id", "organizationId");

CREATE TABLE "VendorPurchase" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "vendorId" TEXT NOT NULL,
    "purchaseDate" TIMESTAMP(3) NOT NULL,
    "description" TEXT NOT NULL,
    "quantity" DECIMAL(12,3) NOT NULL,
    "unitPrice" DECIMAL(14,2) NOT NULL,
    "totalAmount" DECIMAL(14,2) NOT NULL,
    "referenceNumber" TEXT,
    "notes" TEXT,
    "status" TEXT NOT NULL DEFAULT 'VALID',
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "VendorPurchase_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "VendorPurchase_organizationId_vendorId_purchaseDate_idx" ON "VendorPurchase"("organizationId", "vendorId", "purchaseDate");
CREATE INDEX "VendorPurchase_organizationId_purchaseDate_idx" ON "VendorPurchase"("organizationId", "purchaseDate");
CREATE INDEX "VendorPurchase_organizationId_status_idx" ON "VendorPurchase"("organizationId", "status");

ALTER TABLE "VendorPurchase" ADD CONSTRAINT "VendorPurchase_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "VendorPurchase" ADD CONSTRAINT "VendorPurchase_vendorId_organizationId_fkey" FOREIGN KEY ("vendorId", "organizationId") REFERENCES "Vendor"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;

COMMIT;
