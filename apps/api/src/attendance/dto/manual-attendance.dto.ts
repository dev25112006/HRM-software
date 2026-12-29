import { IsDateString, IsEnum, IsOptional, IsString, IsUUID, MinLength } from 'class-validator';
import { AttendanceStatus, AttendanceWorkLocation } from '@prisma/client';

export class ManualAttendanceDto {
  @IsUUID() employeeId!: string;
  @IsDateString({ strict: true }) date!: string;
  @IsEnum(AttendanceStatus) status!: AttendanceStatus;
  @IsOptional() @IsEnum(AttendanceWorkLocation) workLocation?: AttendanceWorkLocation;
  @IsOptional() @IsDateString() checkInAt?: string | null;
  @IsOptional() @IsDateString() checkOutAt?: string | null;
  @IsString() @MinLength(3) reason!: string;
}
