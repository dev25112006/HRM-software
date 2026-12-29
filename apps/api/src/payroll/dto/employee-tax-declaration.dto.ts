import { IsIn, IsOptional, IsString, Matches } from 'class-validator';

const amount = /^\d{1,9}(\.\d{1,2})?$/;

export class EmployeeTaxDeclarationDto {
  @IsOptional() @IsIn(['OLD', 'NEW']) taxRegime?: 'OLD' | 'NEW' | null;
  @IsOptional() @IsString() @Matches(amount) previousEmployerTaxableSalary?: string | null;
  @IsOptional() @IsString() @Matches(amount) previousEmployerTds?: string | null;
  @IsOptional() @IsString() @Matches(amount) annualProjectedTaxableIncome?: string | null;
  @IsOptional() @IsString() @Matches(amount) declared80C?: string | null;
  @IsOptional() @IsString() @Matches(amount) declared80D?: string | null;
  @IsOptional() @IsString() @Matches(amount) annualRentPaid?: string | null;
  @IsOptional() @IsString() @Matches(amount) housingLoanInterest?: string | null;
}
