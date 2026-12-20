import { IsBoolean, IsOptional, IsString, Matches, MaxLength } from 'class-validator';

export class PayrollStatutoryConfigurationDto {
  @IsString() @MaxLength(100) state!: string;
  @IsString() @Matches(/^\d{4}-\d{2}$/) taxYear!: string;
  @IsBoolean() pfApplicable!: boolean;
  @IsOptional() @IsString() @MaxLength(80) pfEstablishmentCode?: string | null;
  @IsBoolean() esiApplicable!: boolean;
  @IsOptional() @IsString() @MaxLength(80) esiEstablishmentCode?: string | null;
  @IsBoolean() professionTaxApplicable!: boolean;
  @IsOptional() @IsString() @MaxLength(80) professionTaxJurisdiction?: string | null;
  @IsBoolean() tdsApplicable!: boolean;
}
