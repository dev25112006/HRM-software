import { IsNumber, IsUUID, Max, Min } from 'class-validator';

export class ReconcileLeaveBalanceDto {
  @IsUUID() balanceId!: string;
  @IsUUID() leavePolicyId!: string;
  @IsNumber() @Min(0) @Max(9999.99) openingBalanceDays!: number;
}
