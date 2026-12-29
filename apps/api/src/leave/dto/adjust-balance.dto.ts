import { IsUUID, IsNumber, Min, Max, IsString, IsOptional, IsEnum, MaxLength } from 'class-validator';
import { LeaveTransactionType } from '@prisma/client';

export class AdjustBalanceDto {
  @IsUUID()
  employeeId!: string;

  @IsUUID()
  leaveTypeId!: string;

  @IsNumber()
  @Min(-9999.99)
  @Max(9999.99)
  amount!: number;

  @IsString()
  reason!: string;

  @IsOptional()
  @IsEnum(LeaveTransactionType)
  transactionType?: LeaveTransactionType = LeaveTransactionType.ADJUSTMENT;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  sourceReference?: string;
}
