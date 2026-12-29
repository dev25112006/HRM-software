import { IsBoolean, IsIn, IsOptional, IsString, Matches, MaxLength } from 'class-validator';

export const PAYROLL_APPLICABILITY_STATUSES = ['UNVERIFIED', 'APPLICABLE', 'NOT_APPLICABLE'] as const;
export type PayrollApplicabilityStatusDto = typeof PAYROLL_APPLICABILITY_STATUSES[number];

export class PayrollStatutoryConfigurationDto {
  @IsString() @MaxLength(100) state!: string;
  @IsString() @Matches(/^\d{4}-\d{2}$/) taxYear!: string;
  @IsOptional() @IsIn(PAYROLL_APPLICABILITY_STATUSES) pfApplicabilityStatus?: PayrollApplicabilityStatusDto;
  @IsOptional() @IsString() @MaxLength(500) pfApplicabilityReason?: string | null;
  @IsOptional() @IsBoolean() pfApplicable?: boolean;
  @IsOptional() @IsString() @MaxLength(80) pfEstablishmentCode?: string | null;
  @IsOptional() @IsIn(PAYROLL_APPLICABILITY_STATUSES) esiApplicabilityStatus?: PayrollApplicabilityStatusDto;
  @IsOptional() @IsString() @MaxLength(500) esiApplicabilityReason?: string | null;
  @IsOptional() @IsBoolean() esiApplicable?: boolean;
  @IsOptional() @IsString() @MaxLength(80) esiEstablishmentCode?: string | null;
  @IsOptional() @IsIn(PAYROLL_APPLICABILITY_STATUSES) professionTaxApplicabilityStatus?: PayrollApplicabilityStatusDto;
  @IsOptional() @IsString() @MaxLength(500) professionTaxApplicabilityReason?: string | null;
  @IsOptional() @IsBoolean() professionTaxApplicable?: boolean;
  @IsOptional() @IsString() @MaxLength(80) professionTaxJurisdiction?: string | null;
  @IsOptional() @IsIn(PAYROLL_APPLICABILITY_STATUSES) tdsApplicabilityStatus?: PayrollApplicabilityStatusDto;
  @IsOptional() @IsString() @MaxLength(500) tdsApplicabilityReason?: string | null;
  @IsOptional() @IsBoolean() tdsApplicable?: boolean;
}
