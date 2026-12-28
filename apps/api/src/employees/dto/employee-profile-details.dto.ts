import {
  IsDateString,
  IsBoolean,
  IsEmail,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { Transform } from 'class-transformer';

const PHONE = /^(?=(?:\D*\d){7,15}\D*$)\+?[\d\s().-]{7,40}$/;

export class EmployeeProfileDetailsDto {
  @IsOptional() @IsString() @MaxLength(40) @Matches(PHONE) alternatePhone?: string | null;
  @IsOptional() @IsString() @MaxLength(40) maritalStatus?: string | null;
  @IsOptional() @IsString() @IsIn(['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-']) bloodGroup?: string | null;
  @IsOptional() @IsString() @MaxLength(1000) currentAddress?: string | null;
  @IsOptional() @IsString() @MaxLength(1000) permanentAddress?: string | null;
  @IsOptional() @IsString() @MaxLength(120) city?: string | null;
  @IsOptional() @IsString() @MaxLength(120) state?: string | null;
  @IsOptional() @IsString() @MaxLength(120) country?: string | null;
  @IsOptional() @IsString() @MaxLength(24) postalCode?: string | null;
  @IsOptional() @IsString() @MaxLength(150) emergencyContactName?: string | null;
  @IsOptional() @IsString() @MaxLength(80) emergencyContactRelationship?: string | null;
  @IsOptional() @IsString() @MaxLength(40) @Matches(PHONE) emergencyContactPhone?: string | null;
  @IsOptional() @IsEmail() @MaxLength(254) emergencyContactEmail?: string | null;
  @IsOptional() @IsDateString() probationEndDate?: string | null;
  @IsOptional() @IsDateString() confirmationDate?: string | null;
  @IsOptional() @IsString() @MaxLength(120) workLocation?: string | null;
  @IsOptional() @IsString() @MaxLength(120) businessUnit?: string | null;
  @IsOptional() @IsString() @MaxLength(120) team?: string | null;
  @IsOptional() @IsString() @MaxLength(80) costCenter?: string | null;
  @IsOptional() @IsString() @MaxLength(80) employeeCategory?: string | null;
  @IsOptional() @IsInt() @Min(0) @Max(365) noticePeriodDays?: number | null;
  @IsOptional() @IsDateString() contractStartDate?: string | null;
  @IsOptional() @IsDateString() contractEndDate?: string | null;
  @IsOptional() @IsDateString() exitDate?: string | null;
  @IsOptional() @IsString() @MaxLength(1000) exitReason?: string | null;
}

export class CreateBranchDto {
  @IsString() @MaxLength(120) @Matches(/\S/) name!: string;
  @IsOptional() @IsString() @MaxLength(500) address?: string;
  @IsOptional() @Transform(({ value }) => value === null || value === undefined || value === '' ? value : Number(value)) @IsNumber() @Min(-90) @Max(90) latitude?: number | null;
  @IsOptional() @Transform(({ value }) => value === null || value === undefined || value === '' ? value : Number(value)) @IsNumber() @Min(-180) @Max(180) longitude?: number | null;
  @IsOptional() @Transform(({ value }) => value === null || value === undefined || value === '' ? value : Number(value)) @IsInt() @Min(1) @Max(10000) allowedRadiusMeters?: number | null;
  @IsOptional() @IsString() @MaxLength(120) city?: string;
  @IsOptional() @IsString() @MaxLength(120) country?: string;
  @IsOptional() @IsString() @MaxLength(40) phone?: string;
  @IsOptional() @IsEmail() @MaxLength(254) email?: string;
}

export class UpdateBranchDto {
  @IsOptional() @IsString() @MaxLength(120) @Matches(/\S/) name?: string;
  @IsOptional() @IsString() @MaxLength(500) address?: string | null;
  @IsOptional() @Transform(({ value }) => value === null || value === undefined || value === '' ? value : Number(value)) @IsNumber() @Min(-90) @Max(90) latitude?: number | null;
  @IsOptional() @Transform(({ value }) => value === null || value === undefined || value === '' ? value : Number(value)) @IsNumber() @Min(-180) @Max(180) longitude?: number | null;
  @IsOptional() @Transform(({ value }) => value === null || value === undefined || value === '' ? value : Number(value)) @IsInt() @Min(1) @Max(10000) allowedRadiusMeters?: number | null;
  @IsOptional() @IsString() @MaxLength(120) city?: string | null;
  @IsOptional() @IsString() @MaxLength(120) country?: string | null;
  @IsOptional() @IsString() @MaxLength(40) phone?: string | null;
  @IsOptional() @IsEmail() @MaxLength(254) email?: string | null;
  @IsOptional() @IsBoolean() isActive?: boolean;
}

export class CreateDesignationDto {
  @IsString() @MaxLength(120) @Matches(/\S/) name!: string;
  @IsOptional() @IsUUID() departmentId?: string;
}
