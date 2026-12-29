import { IsArray, IsBoolean, IsDateString, IsEnum, IsInt, IsNumber, IsOptional, Max, Min } from 'class-validator';
import { LeaveAccrualFrequency, LeaveDayCountingMode, LeaveEffectiveDateRule, LeaveProrationRule, LeaveRoundingRule } from '@prisma/client';

export class CreateLeavePolicyDto {
  @IsDateString() effectiveFrom!: string;
  @IsNumber() @Min(0) @Max(9999.99) annualEntitlementDays!: number;
  @IsEnum(LeaveAccrualFrequency) accrualFrequency!: LeaveAccrualFrequency;
  @IsOptional() @IsInt() @Min(1) @Max(31) monthlyAccrualPostingDay!: number | null;
  @IsOptional() @IsInt() @Min(1) @Max(12) annualAccrualMonth!: number | null;
  @IsOptional() @IsInt() @Min(1) @Max(31) annualAccrualDay!: number | null;
  @IsEnum(LeaveProrationRule) joinerProrationRule!: LeaveProrationRule;
  @IsEnum(LeaveProrationRule) exitProrationRule!: LeaveProrationRule;
  @IsEnum(LeaveRoundingRule) prorationRounding!: LeaveRoundingRule;
  @IsEnum(LeaveEffectiveDateRule) effectiveDateRule!: LeaveEffectiveDateRule;
  @IsBoolean() carryForwardEligible!: boolean;
  @IsNumber() @Min(0) @Max(9999.99) carryForwardCapDays!: number;
  @IsOptional() @IsInt() @Min(1) @Max(60) carryForwardExpiryMonths!: number | null;
  @IsEnum(LeaveDayCountingMode) dayCountingMode!: LeaveDayCountingMode;
  @IsBoolean() countWeekends!: boolean;
  @IsBoolean() countWeeklyOffs!: boolean;
  @IsBoolean() countHolidays!: boolean;
  @IsArray() @IsInt({ each: true }) @Min(0, { each: true }) @Max(6, { each: true }) weeklyOffDays!: number[];
  @IsBoolean() partialDayAllowed!: boolean;
}
