import { IsDateString, IsIn, IsObject, IsOptional, IsString, MaxLength } from 'class-validator';

export class CreateStatutoryRuleVersionDto {
  @IsIn(['PF', 'ESI', 'PT', 'TDS']) scheme!: 'PF' | 'ESI' | 'PT' | 'TDS';
  @IsString() @MaxLength(80) jurisdiction!: string;
  @IsString() @MaxLength(12) taxYear!: string;
  @IsIn(['OFFICIAL', 'SYNTHETIC_TEST_ONLY']) classification!: 'OFFICIAL' | 'SYNTHETIC_TEST_ONLY';
  @IsDateString() effectiveFrom!: string;
  @IsOptional() @IsDateString() effectiveTo?: string;
  @IsString() @MaxLength(500) sourceUrl!: string;
  @IsObject() rules!: Record<string, unknown>;
}

export class UpdateStatutoryRuleVersionDto {
  @IsOptional() @IsString() @MaxLength(80) jurisdiction?: string;
  @IsOptional() @IsString() @MaxLength(12) taxYear?: string;
  @IsOptional() @IsDateString() effectiveFrom?: string;
  @IsOptional() @IsDateString() effectiveTo?: string;
  @IsOptional() @IsString() @MaxLength(500) sourceUrl?: string;
  @IsOptional() @IsObject() rules?: Record<string, unknown>;
}

export class ExpireStatutoryRuleVersionDto {
  @IsDateString() effectiveTo!: string;
}
