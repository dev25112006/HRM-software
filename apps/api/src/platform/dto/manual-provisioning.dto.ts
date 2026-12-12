import { IsEmail, IsIn, IsInt, IsOptional, IsString, IsUUID, MaxLength, Min, MinLength } from 'class-validator';

export class CreateProvisionedAdminDto {
  @IsString() @MinLength(2) @MaxLength(120)
  organizationName!: string;

  @IsEmail() @MaxLength(254)
  organizationEmail!: string;

  @IsString() @MinLength(2) @MaxLength(120)
  adminFullName!: string;

  @IsEmail() @MaxLength(254)
  adminEmail!: string;

  @IsOptional() @IsString() @MinLength(12) @MaxLength(128)
  temporaryPassword?: string;

  @IsUUID()
  planId!: string;

  @IsIn(['ACTIVE', 'SUSPENDED', 'CLOSED'])
  organizationStatus!: 'ACTIVE' | 'SUSPENDED' | 'CLOSED';
}

export class ResendProvisionedAdminCredentialsDto {
  @IsOptional() @IsString() @MinLength(12) @MaxLength(128)
  temporaryPassword?: string;
}

export class CreateManualWorkspaceDto {
  @IsString() @MinLength(2) @MaxLength(120)
  organizationName!: string;

  @IsString() @MinLength(2) @MaxLength(60)
  slug!: string;

  @IsOptional() @IsEmail() @MaxLength(254)
  organizationEmail?: string;

  @IsString() @MinLength(2) @MaxLength(120)
  adminFullName!: string;

  @IsEmail() @MaxLength(254)
  adminEmail!: string;

  @IsUUID()
  planId!: string;

  @IsIn(['TRIAL', 'ACTIVE', 'SUSPENDED'])
  status!: 'TRIAL' | 'ACTIVE' | 'SUSPENDED';

  @IsOptional() @IsIn(['MONTHLY', 'YEARLY'])
  billingInterval?: 'MONTHLY' | 'YEARLY';

  @IsOptional() @IsInt() @Min(1)
  trialDays?: number;

  @IsString() @MinLength(3) @MaxLength(500)
  reason!: string;
}
