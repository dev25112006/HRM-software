-- Existing vendors keep a NULL vendorCode. Existing indexes are checked for
-- the expected shape; incompatible objects fail rather than being accepted.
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

COMMIT;
