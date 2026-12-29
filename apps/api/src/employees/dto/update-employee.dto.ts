import {
  IsString,
  IsOptional,
  IsEmail,
  IsEnum,
  IsDateString,
  IsUUID,
  Matches,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { EmploymentType, EmploymentStatus, Gender } from '@prisma/client';
import { EmployeeProfileDetailsDto } from './employee-profile-details.dto';

export class UpdateEmployeeDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  @Matches(/\S/, { message: 'firstName must not be empty or whitespace' })
  firstName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  @Matches(/\S/, { message: 'lastName must not be empty or whitespace' })
  lastName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  middleName?: string;

  @IsOptional()
  @IsEmail()
  @MaxLength(254)
  workEmail?: string;

  @IsOptional()
  @IsEmail()
  @MaxLength(254)
  personalEmail?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  @Matches(/^(?=(?:\D*\d){7,15}\D*$)\+?[\d\s().-]{7,40}$/)
  phone?: string;

  @IsOptional()
  @IsUUID()
  branchId?: string | null;

  @IsOptional()
  @IsUUID()
  departmentId?: string | null;

  @IsOptional()
  @IsUUID()
  designationId?: string | null;

  @IsOptional()
  @IsDateString()
  hireDate?: string;

  @IsOptional()
  @IsEnum(EmploymentType)
  employmentType?: EmploymentType;

  @IsOptional()
  @IsEnum(EmploymentStatus)
  employmentStatus?: EmploymentStatus;

  @IsOptional()
  @IsUUID()
  managerId?: string | null;

  @IsOptional()
  @IsDateString()
  dateOfBirth?: string | null;

  @IsOptional()
  @IsEnum(Gender)
  gender?: Gender | null;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  nationality?: string | null;

  @IsOptional()
  @ValidateNested()
  @Type(() => EmployeeProfileDetailsDto)
  profileDetails?: EmployeeProfileDetailsDto;
}
