ALTER TABLE "PayrollPeriod" ADD COLUMN "calculatedById" TEXT;

ALTER TABLE "PayrollPeriod" ADD CONSTRAINT "PayrollPeriod_calculatedById_fkey" FOREIGN KEY ("calculatedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
