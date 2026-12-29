BEGIN;

-- Add optional purchase details after VendorPurchase is created.
ALTER TABLE "VendorPurchase" ADD COLUMN IF NOT EXISTS "subdescription" TEXT;
ALTER TABLE "VendorPurchase" ADD COLUMN IF NOT EXISTS "paymentStatus" TEXT;
ALTER TABLE "VendorPurchase" ADD COLUMN IF NOT EXISTS "dueDate" TIMESTAMP(3);

-- Fail clearly if an existing column has an incompatible type.
DO $$
DECLARE
  actual_type TEXT;
BEGIN
  SELECT format_type(a.atttypid, a.atttypmod) INTO actual_type
    FROM pg_attribute a
    WHERE a.attrelid = '"VendorPurchase"'::regclass AND a.attname = 'subdescription' AND NOT a.attisdropped;
  IF actual_type IS DISTINCT FROM 'text' THEN
    RAISE EXCEPTION 'VendorPurchase.subdescription has type %, expected text', actual_type;
  END IF;

  SELECT format_type(a.atttypid, a.atttypmod) INTO actual_type
    FROM pg_attribute a
    WHERE a.attrelid = '"VendorPurchase"'::regclass AND a.attname = 'paymentStatus' AND NOT a.attisdropped;
  IF actual_type IS DISTINCT FROM 'text' THEN
    RAISE EXCEPTION 'VendorPurchase.paymentStatus has type %, expected text', actual_type;
  END IF;

  SELECT format_type(a.atttypid, a.atttypmod) INTO actual_type
    FROM pg_attribute a
    WHERE a.attrelid = '"VendorPurchase"'::regclass AND a.attname = 'dueDate' AND NOT a.attisdropped;
  IF actual_type IS DISTINCT FROM 'timestamp(3) without time zone' THEN
    RAISE EXCEPTION 'VendorPurchase.dueDate has type %, expected timestamp(3) without time zone', actual_type;
  END IF;
END $$;

COMMIT;
