import { ArrayMaxSize, IsArray, IsDateString, IsIn, IsOptional, IsString, IsUUID, Length, Matches, MaxLength } from 'class-validator';

const BASE_AMOUNT = /^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/;
const COMPONENT_AMOUNT = /^(?:0|[1-9]\d{0,9})(?:\.\d{1,4})?$/;

export class CreateSalaryStructureDto {
  @IsString()
  @MaxLength(120)
  name!: string;

  @IsString()
  @Matches(/^[A-Z]{3}$/)
  currency!: string;

  @IsString()
  @Matches(BASE_AMOUNT)
  monthlyBaseSalary!: string;
}

export class CreateSalaryComponentDto {
  @IsString()
  @Length(1, 40)
  @Matches(/^[A-Za-z0-9_-]+$/)
  code!: string;

  @IsString()
  @MaxLength(120)
  name!: string;

  @IsIn(['EARNING', 'DEDUCTION'])
  type!: 'EARNING' | 'DEDUCTION';

  @IsIn(['FIXED', 'PERCENT_OF_BASE'])
  calculation!: 'FIXED' | 'PERCENT_OF_BASE';

  @IsString()
  @Matches(COMPONENT_AMOUNT)
  defaultAmount!: string;
}

export class AddSalaryStructureComponentDto {
  @IsUUID()
  salaryComponentId!: string;

  @IsString()
  @Matches(COMPONENT_AMOUNT)
  amount!: string;
}

export class AssignSalaryStructureDto {
  @IsUUID()
  employeeProfileId!: string;

  @IsUUID()
  salaryStructureId!: string;

  @IsDateString()
  effectiveFrom!: string;

  @IsOptional()
  @IsDateString()
  effectiveTo?: string;

  @IsOptional()
  @IsIn(['MONTHLY', 'ANNUAL', 'HOURLY'])
  salaryType?: 'MONTHLY' | 'ANNUAL' | 'HOURLY';

  @IsOptional()
  @IsString()
  @Matches(BASE_AMOUNT)
  salaryAmount?: string;

  @IsOptional()
  @IsString()
  @Matches(BASE_AMOUNT)
  monthlyEquivalent?: string;

  @IsOptional()
  @IsString()
  @Matches(BASE_AMOUNT)
  annualCtc?: string;
}

export class EndSalaryAssignmentDto {
  @IsDateString()
  effectiveTo!: string;
}

export class CreatePayrollPeriodDto {
  @IsDateString()
  startDate!: string;

  @IsDateString()
  endDate!: string;
}

export class PayrollPeriodQueryDto {
  @IsOptional()
  @IsIn(['DRAFT', 'CALCULATED', 'REVIEWED', 'APPROVED', 'FINALIZED'])
  status?: string;
}

export class PayrollRecordQueryDto {
  @IsUUID()
  periodId!: string;
}

export class CalculatePayrollDto {
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(1000)
  @IsUUID('4', { each: true })
  employeeProfileIds?: string[];
}

export class SalaryAssignmentQueryDto {
  @IsOptional()
  @IsUUID()
  employeeProfileId?: string;
}

export class RecordPayrollPaymentDto {
  @IsString()
  @Matches(/^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/)
  amount!: string;

  @IsDateString()
  paymentDate!: string;

  @IsIn(['BANK_TRANSFER', 'CASH', 'CHEQUE', 'OTHER'])
  method!: 'BANK_TRANSFER' | 'CASH' | 'CHEQUE' | 'OTHER';

  @IsOptional()
  @IsString()
  @MaxLength(120)
  referenceNumber?: string;

  @IsUUID('4')
  idempotencyKey!: string;
}

export class ReversePayrollPaymentDto {
  @IsString()
  @Length(3, 500)
  reason!: string;
}

export class CreatePayrollAdjustmentDto {
  @IsUUID('4')
  payrollRecordId!: string;

  @IsString()
  @Matches(/^-?(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/)
  amount!: string;

  @IsString()
  @Length(3, 500)
  reason!: string;

  @IsString()
  @Length(1, 5000)
  supportingDetails!: string;
}

export class ReviewPayrollAdjustmentDto {
  @IsString()
  @Length(3, 500)
  reason!: string;
}
