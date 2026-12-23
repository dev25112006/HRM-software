import { IsOptional, IsString, IsInt, Min, Max, IsEnum, IsUUID, MaxLength, IsIn, IsBoolean } from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { EmploymentStatus } from '@prisma/client';

export class QueryEmployeesDto {
  @IsOptional()
  @Transform(({ value }) => value === 'true' ? true : value === 'false' ? false : value)
  @IsBoolean()
  archived?: boolean = false;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @IsOptional()
  @IsUUID()
  departmentId?: string;

  @IsOptional()
  @Transform(({ value }) => value === 'true' ? true : value === 'false' ? false : value)
  @IsBoolean()
  unassignedDepartment?: boolean;

  @IsOptional()
  @IsUUID()
  branchId?: string;

  @IsOptional()
  @IsUUID()
  designationId?: string;

  @IsOptional()
  @IsEnum(EmploymentStatus)
  status?: EmploymentStatus;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number = 20;

  @IsOptional()
  @IsIn(['name', 'employeeId', 'email', 'department', 'designation', 'branch', 'hireDate', 'status'])
  sortBy?: 'name' | 'employeeId' | 'email' | 'department' | 'designation' | 'branch' | 'hireDate' | 'status';

  @IsOptional()
  @IsIn(['asc', 'desc'])
  sortDir?: 'asc' | 'desc' = 'asc';
}
