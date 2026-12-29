import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsDateString, IsInt, IsNotEmpty, IsOptional, IsString, IsUUID, Max, Min, MinLength, MaxLength } from 'class-validator';

export class AdminAttendanceRosterDto {
  @IsOptional() @IsUUID() departmentId?: string;
  @IsOptional() @IsDateString() date?: string;
  @IsOptional() @IsString() search?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page = 1;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize = 100;
}

export class AdminAttendancePunchDto {
  @IsUUID() employeeId!: string;
  @IsString() @IsNotEmpty() @MinLength(3) @MaxLength(500) reason!: string;
}

export class BulkAdminAttendanceDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(100) @IsUUID('4', { each: true }) employeeIds!: string[];
  @IsOptional() @IsUUID() departmentId?: string;
  @IsString() @IsNotEmpty() @MinLength(3) @MaxLength(500) reason!: string;
}
