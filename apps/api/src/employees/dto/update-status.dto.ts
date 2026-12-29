import { IsEnum, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { EmploymentStatus } from '@prisma/client';

export class UpdateStatusDto {
  @IsEnum(EmploymentStatus)
  status!: EmploymentStatus;

  @IsOptional()
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  reason?: string;
}
