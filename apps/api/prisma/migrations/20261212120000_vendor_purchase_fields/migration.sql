-- Reconciles vendorCode while remaining safe when this migration is pending
-- after 20261213100000_vendor_purchases was applied out of order. That later
-- migration already created VendorPurchase.subdescription, paymentStatus and
-- dueDate on the affected database. Existing vendors keep a NULL vendorCode.
-- Existing objects are checked for the expected shape; incompatible objects
-- fail this migration rather than being silently accepted.
BEGIN;

ALTER TABLE "Vendor" ADD COLUMN IF NOT EXISTS "vendorCode" TEXT;

DO $$
DECLARE
  index_definition TEXT;
  index_predicate TEXT;
  index_is_unique BOOLEAN;
BEGIN
  SELECT pg_get_indexdef(i.indexrelid), pg_get_expr(i.indpred, i.indrelid), i.indisunique
    INTO index_definition, index_predicate, index_is_unique
    FROM pg_index i
    WHERE i.indexrelid = to_regclass('"Vendor_organizationId_vendorCode_key"');

  IF index_definition IS NULL THEN
    CREATE UNIQUE INDEX "Vendor_organizationId_vendorCode_key"
      ON "Vendor"("organizationId", "vendorCode")
      WHERE "vendorCode" IS NOT NULL;
  ELSIF NOT index_is_unique
      OR replace(replace(index_predicate, '(', ''), ')', '') <> '"vendorCode" IS NOT NULL'
      OR position('("organizationId", "vendorCode")' IN index_definition) = 0 THEN
    RAISE EXCEPTION 'Existing Vendor_organizationId_vendorCode_key has an unexpected definition: %', index_definition;
  END IF;
END $$;

ALTER TABLE "VendorPurchase" ADD COLUMN IF NOT EXISTS "subdescription" TEXT;
ALTER TABLE "VendorPurchase" ADD COLUMN IF NOT EXISTS "paymentStatus" TEXT;
ALTER TABLE "VendorPurchase" ADD COLUMN IF NOT EXISTS "dueDate" TIMESTAMP(3);

DO $$
DECLARE
  actual_type TEXT;
BEGIN
  SELECT format_type(a.atttypid, a.atttypmod) INTO actual_type
    FROM pg_attribute a
    WHERE a.attrelid = '"VendorPurchase"'::regclass AND a.attname = 'subdescription' AND NOT a.attisdropped;
  IF actual_type <> 'text' THEN
    RAISE EXCEPTION 'VendorPurchase.subdescription has type %, expected text', actual_type;
  END IF;

  SELECT format_type(a.atttypid, a.atttypmod) INTO actual_type
    FROM pg_attribute a
    WHERE a.attrelid = '"VendorPurchase"'::regclass AND a.attname = 'paymentStatus' AND NOT a.attisdropped;
  IF actual_type <> 'text' THEN
    RAISE EXCEPTION 'VendorPurchase.paymentStatus has type %, expected text', actual_type;
  END IF;

  SELECT format_type(a.atttypid, a.atttypmod) INTO actual_type
    FROM pg_attribute a
    WHERE a.attrelid = '"VendorPurchase"'::regclass AND a.attname = 'dueDate' AND NOT a.attisdropped;
  IF actual_type <> 'timestamp(3) without time zone' THEN
    RAISE EXCEPTION 'VendorPurchase.dueDate has type %, expected timestamp(3) without time zone', actual_type;
  END IF;
END $$;

COMMIT;
