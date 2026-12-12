import {
  IsBoolean,
  MaxLength,
  IsOptional,
  IsString,
  IsObject,
  ValidateNested,
  IsInt,
  Min,
  Max,
  Matches,
  IsIn,
  IsEmail,
  IsUrl,
  ValidateIf,
} from 'class-validator';
import { Type } from 'class-transformer';

class AttendancePolicyDto {
  @IsOptional() @Matches(/^([01]\d|2[0-3]):[0-5]\d$/) officialStartTime?: string;
  @IsOptional() @IsInt() @Min(0) @Max(240) gracePeriodMinutes?: number;
  @IsOptional() @IsInt() @Min(0) @Max(720) lateMarkAfterMinutes?: number;
  @IsOptional() @IsInt() @Min(1) @Max(720) halfDayAfterLateMinutes?: number;
  @IsOptional() @IsInt() @Min(60) @Max(1440) fullDayWorkMinutes?: number;
  @IsOptional() @IsInt() @Min(1) @Max(10000) maxGpsAccuracyMeters?: number | null;
  @IsOptional() @IsBoolean() lateAffectsPayroll?: boolean;
  @IsOptional() @IsIn(['EXISTING_PRORATION', 'NONE']) payrollAttendanceDeduction?: string;
  @IsOptional() @Matches(/^([01]\d|2[0-3]):[0-5]\d$/) lunchStartTime?: string;
  @IsOptional() @Matches(/^([01]\d|2[0-3]):[0-5]\d$/) lunchEndTime?: string;
  @IsOptional() @IsInt() @Min(0) @Max(240) lunchDurationMinutes?: number;
  @IsOptional() @IsBoolean() lunchFlexible?: boolean;
  @IsOptional() @IsInt() @Min(0) @Max(20) permittedShortBreaks?: number;
  @IsOptional() @IsInt() @Min(1) @Max(240) maxShortBreakMinutes?: number;
  @IsOptional() @IsInt() @Min(1) @Max(480) totalShortBreakMinutes?: number;
}

export class OrganizationSettingsDto {
  @IsOptional() @IsObject() @ValidateNested() @Type(() => AttendancePolicyDto)
  attendancePolicy?: AttendancePolicyDto;
  @IsOptional()
  @IsString()
  @MaxLength(160)
  companyName?: string;

  @IsOptional() @ValidateIf((_object, value) => value !== '') @IsEmail() @MaxLength(254)
  companyEmail?: string | null;

  @IsOptional() @IsString() @MaxLength(40)
  companyPhone?: string | null;

  @IsOptional() @IsString() @MaxLength(500)
  companyAddress?: string | null;

  @IsOptional() @IsString() @MaxLength(100)
  companyCity?: string | null;

  @IsOptional() @IsString() @MaxLength(100)
  companyState?: string | null;

  @IsOptional() @IsString() @MaxLength(100)
  companyCountry?: string | null;

  @IsOptional() @IsString() @MaxLength(20) @Matches(/^[\p{L}\p{N} \-]{0,20}$/u)
  companyPostalCode?: string | null;

  @IsOptional() @ValidateIf((_object, value) => value !== '') @IsUrl({ protocols: ['http', 'https'], require_protocol: true }) @MaxLength(300)
  companyWebsite?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  timezone?: string;

  @IsOptional()
  @IsString()
  @Matches(/^[A-Z]{3}$/)
  currency?: string;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  locale?: string;

  @IsOptional()
  @IsBoolean()
  branchManagement?: boolean;

  @IsOptional()
  @IsBoolean()
  departmentManagement?: boolean;

  @IsOptional()
  @IsBoolean()
  designationManagement?: boolean;

  @IsOptional()
  @IsBoolean()
  employeeConfiguration?: boolean;

  @IsOptional()
  @IsBoolean()
  workSchedules?: boolean;

  @IsOptional()
  @IsBoolean()
  shiftManagement?: boolean;

  @IsOptional()
  @IsBoolean()
  attendancePolicies?: boolean;

  @IsOptional()
  @IsBoolean()
  leavePolicies?: boolean;

  @IsOptional()
  @IsBoolean()
  holidayCalendar?: boolean;

  @IsOptional()
  @IsBoolean()
  payrollConfiguration?: boolean;

  @IsOptional()
  @IsBoolean()
  recruitmentConfiguration?: boolean;

  @IsOptional()
  @IsBoolean()
  userInvitations?: boolean;

  @IsOptional()
  @IsBoolean()
  rolePermissionManagement?: boolean;

  @IsOptional()
  @IsBoolean()
  notificationConfiguration?: boolean;

  @IsOptional()
  @IsBoolean()
  organizationSecurity?: boolean;

  @IsOptional()
  @IsBoolean()
  subscriptionBilling?: boolean;

  @IsOptional()
  @IsBoolean()
  auditLogs?: boolean;
}
