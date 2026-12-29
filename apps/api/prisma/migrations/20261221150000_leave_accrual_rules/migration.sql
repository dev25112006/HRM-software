CREATE TYPE "LeaveRoundingRule" AS ENUM ('DOWN', 'NEAREST', 'UP');
CREATE TYPE "LeaveEffectiveDateRule" AS ENUM ('ON_EFFECTIVE_DATE', 'NEXT_MONTH');
CREATE TYPE "LeaveProrationRule" AS ENUM ('NONE', 'DAILY', 'MONTHLY');

ALTER TABLE "LeavePolicy"
  ADD COLUMN "monthlyAccrualPostingDay" INTEGER,
  ADD COLUMN "annualAccrualMonth" INTEGER,
  ADD COLUMN "annualAccrualDay" INTEGER,
  ADD COLUMN "joinerProrationRule" "LeaveProrationRule",
  ADD COLUMN "exitProrationRule" "LeaveProrationRule",
  ADD COLUMN "prorationRounding" "LeaveRoundingRule",
  ADD COLUMN "effectiveDateRule" "LeaveEffectiveDateRule";

ALTER TABLE "LeavePolicy"
  ADD CONSTRAINT "LeavePolicy_monthly_posting_day_valid" CHECK ("monthlyAccrualPostingDay" IS NULL OR "monthlyAccrualPostingDay" BETWEEN 1 AND 31),
  ADD CONSTRAINT "LeavePolicy_annual_posting_month_valid" CHECK ("annualAccrualMonth" IS NULL OR "annualAccrualMonth" BETWEEN 1 AND 12),
  ADD CONSTRAINT "LeavePolicy_annual_posting_day_valid" CHECK ("annualAccrualDay" IS NULL OR "annualAccrualDay" BETWEEN 1 AND 31);
