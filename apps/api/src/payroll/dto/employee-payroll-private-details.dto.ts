import { IsIn, IsOptional, IsString, Matches, MaxLength } from 'class-validator';

export class EmployeePayrollPrivateDetailsDto {
  @IsOptional() @IsString() @MaxLength(150) accountHolderName?: string | null;
  @IsOptional() @IsString() @MaxLength(150) bankName?: string | null;
  @IsOptional() @IsString() @MaxLength(34) @Matches(/^[A-Za-z0-9 -]+$/) accountNumber?: string | null;
  @IsOptional() @IsString() @MaxLength(11) @Matches(/^[A-Za-z]{4}0[A-Za-z0-9]{6}$/) ifscCode?: string | null;
  @IsOptional() @IsString() @MaxLength(12) @Matches(/^\d{12}$/) uan?: string | null;
  @IsOptional() @IsString() @MaxLength(10) @Matches(/^[A-Za-z]{5}\d{4}[A-Za-z]$/) pan?: string | null;
  @IsOptional() @IsIn(['OLD', 'NEW']) taxRegime?: 'OLD' | 'NEW' | null;
}
