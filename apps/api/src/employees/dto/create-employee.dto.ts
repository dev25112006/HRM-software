import {
  IsString,
  IsOptional,
  IsEmail,
  IsEnum,
  IsDateString,
  IsUUID,
  Matches,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { EmploymentType, EmploymentStatus, Gender } from '@prisma/client';
import { EmployeeProfileDetailsDto } from './employee-profile-details.dto';

export class CreateEmployeeDto {
  @IsString()
  @MaxLength(100)
  @Matches(/\S/, { message: 'firstName must not be empty or whitespace' })
  firstName!: string;

  @IsString()
  @MaxLength(100)
  @Matches(/\S/, { message: 'lastName must not be empty or whitespace' })
  lastName!: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  middleName?: string;

  @IsEmail()
  @MaxLength(254)
  workEmail!: string;

  @IsOptional()
  @IsString()
  @MinLength(12)
  @MaxLength(1024)
  initialPassword?: string;

  @IsOptional()
  @IsString()
  @MinLength(12)
  @MaxLength(1024)
  confirmPassword?: string;

  @IsOptional()
  @IsEmail()
  personalEmail?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  @Matches(/^(?=(?:\D*\d){7,15}\D*$)\+?[\d\s().-]{7,40}$/)
  phone?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  @Matches(/\S/, { message: 'employeeId must not be empty or whitespace' })
  employeeId?: string;

  @IsOptional()
  @IsUUID()
  branchId?: string;

  @IsOptional()
  @IsUUID()
  departmentId?: string;

  @IsOptional()
  @IsUUID()
  designationId?: string;

  @IsDateString()
  hireDate!: string;

  @IsEnum(EmploymentType)
  employmentType!: EmploymentType;

  @IsOptional()
  @IsEnum(EmploymentStatus)
  employmentStatus?: EmploymentStatus;

  @IsOptional()
  @IsUUID()
  managerId?: string;

  @IsOptional()
  @IsDateString()
  dateOfBirth?: string;

  @IsOptional()
  @IsEnum(Gender)
  gender?: Gender;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  nationality?: string;

  @IsOptional()
  @ValidateNested()
  @Type(() => EmployeeProfileDetailsDto)
  profileDetails?: EmployeeProfileDetailsDto;
}
