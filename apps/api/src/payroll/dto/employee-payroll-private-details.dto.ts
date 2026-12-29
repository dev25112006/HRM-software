import { IsIn, IsOptional, IsString, Matches, MaxLength } from 'class-validator';

export class EmployeePayrollPrivateDetailsDto {
  @IsOptional() @IsString() @MaxLength(150) accountHolderName?: string | null;
  @IsOptional() @IsString() @MaxLength(150) bankName?: string | null;
  @IsOptional() @IsString() @MaxLength(34) @Matches(/^[A-Za-z0-9 -]+$/) accountNumber?: string | null;
  @IsOptional() @IsString() @MaxLength(11) @Matches(/^[A-Za-z]{4}0[A-Za-z0-9]{6}$/) ifscCode?: string | null;
  @IsOptional() @IsString() @MaxLength(12) @Matches(/^\d{12}$/) uan?: string | null;
  @IsOptional() @IsIn(['UNVERIFIED', 'VERIFIED_MEMBER', 'VERIFIED_NOT_COVERED']) pfMembershipStatus?: 'UNVERIFIED' | 'VERIFIED_MEMBER' | 'VERIFIED_NOT_COVERED';
  @IsOptional() @IsString() @MaxLength(500) pfMembershipReason?: string | null;
  @IsOptional() @IsIn(['UNVERIFIED', 'VERIFIED_MEMBER', 'VERIFIED_NOT_COVERED']) esiCoverageStatus?: 'UNVERIFIED' | 'VERIFIED_MEMBER' | 'VERIFIED_NOT_COVERED';
  @IsOptional() @IsString() @MaxLength(40) @Matches(/^[A-Za-z0-9-]+$/) esiInsuranceNumber?: string | null;
  @IsOptional() @IsString() @MaxLength(500) esiCoverageReason?: string | null;
  @IsOptional() @IsString() @MaxLength(10) @Matches(/^[A-Za-z]{5}\d{4}[A-Za-z]$/) pan?: string | null;
  @IsOptional() @IsIn(['OLD', 'NEW']) taxRegime?: 'OLD' | 'NEW' | null;
  // Employee supplied tax inputs are stored in the same encrypted record. These
  // are declarations only; payroll remains blocked until verified rules exist.
  @IsOptional() @IsString() @Matches(/^\d{1,9}(\.\d{1,2})?$/) previousEmployerTaxableSalary?: string | null;
  @IsOptional() @IsString() @Matches(/^\d{1,9}(\.\d{1,2})?$/) previousEmployerTds?: string | null;
  @IsOptional() @IsString() @Matches(/^\d{1,9}(\.\d{1,2})?$/) annualProjectedTaxableIncome?: string | null;
  @IsOptional() @IsString() @Matches(/^\d{1,9}(\.\d{1,2})?$/) declared80C?: string | null;
  @IsOptional() @IsString() @Matches(/^\d{1,9}(\.\d{1,2})?$/) declared80D?: string | null;
  @IsOptional() @IsString() @Matches(/^\d{1,9}(\.\d{1,2})?$/) annualRentPaid?: string | null;
  @IsOptional() @IsString() @Matches(/^\d{1,9}(\.\d{1,2})?$/) housingLoanInterest?: string | null;
  @IsOptional() @IsIn(['UNVERIFIED', 'APPROVED', 'REJECTED']) taxDeclarationsStatus?: 'UNVERIFIED' | 'APPROVED' | 'REJECTED';
  @IsOptional() @IsString() @MaxLength(500) taxDeclarationsReviewReason?: string | null;
}
