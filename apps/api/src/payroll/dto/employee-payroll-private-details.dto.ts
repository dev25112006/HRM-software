import { IsIn, IsOptional, IsString, Matches, MaxLength } from 'class-validator';

export class EmployeePayrollPrivateDetailsDto {
  @IsOptional() @IsString() @MaxLength(150) accountHolderName?: string | null;
  @IsOptional() @IsString() @MaxLength(150) bankName?: string | null;
  @IsOptional() @IsString() @MaxLength(34) @Matches(/^[A-Za-z0-9 -]+$/) accountNumber?: string | null;
  @IsOptional() @IsString() @MaxLength(11) @Matches(/^[A-Za-z]{4}0[A-Za-z0-9]{6}$/) ifscCode?: string | null;
  @IsOptional() @IsString() @MaxLength(12) @Matches(/^\d{12}$/) uan?: string | null;
  @IsOptional() @IsString() @MaxLength(10) @Matches(/^[A-Za-z]{5}\d{4}[A-Za-z]$/) pan?: string | null;
  @IsOptional() @IsIn(['OLD', 'NEW']) taxRegime?: 'OLD' | 'NEW' | null;
  // Employee supplied tax inputs are stored in the same encrypted record. These
  // are declarations only; payroll remains blocked until verified rules exist.
  @IsOptional() @IsString() @Matches(/^\d{1,9}(\.\d{1,2})?$/) previousEmployerTaxableSalary?: string | null;
  @IsOptional() @IsString() @Matches(/^\d{1,9}(\.\d{1,2})?$/) previousEmployerTds?: string | null;
  @IsOptional() @IsString() @Matches(/^\d{1,9}(\.\d{1,2})?$/) declared80C?: string | null;
  @IsOptional() @IsString() @Matches(/^\d{1,9}(\.\d{1,2})?$/) declared80D?: string | null;
  @IsOptional() @IsString() @Matches(/^\d{1,9}(\.\d{1,2})?$/) annualRentPaid?: string | null;
  @IsOptional() @IsString() @Matches(/^\d{1,9}(\.\d{1,2})?$/) housingLoanInterest?: string | null;
}
