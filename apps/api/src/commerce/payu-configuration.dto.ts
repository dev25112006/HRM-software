import { IsBoolean, IsIn, IsOptional, IsString, MaxLength } from 'class-validator';

export class PayuConfigurationDto {
  @IsOptional() @IsString() @MaxLength(160) merchantKey?: string;
  @IsOptional() @IsString() @MaxLength(512) merchantSalt?: string;
  @IsOptional() @IsBoolean() clearMerchantKey?: boolean;
  @IsOptional() @IsBoolean() clearMerchantSalt?: boolean;
  @IsOptional() @IsString() @IsIn(['test', 'production']) environment?: 'test' | 'production';
  @IsOptional() @IsString() @MaxLength(2048) successUrl?: string;
  @IsOptional() @IsString() @MaxLength(2048) failureUrl?: string;
  @IsOptional() @IsString() @MaxLength(2048) webhookUrl?: string;
  @IsOptional() @IsBoolean() enabled?: boolean;
}
