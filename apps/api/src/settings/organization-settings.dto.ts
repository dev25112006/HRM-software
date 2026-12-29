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
  IsArray,
  ArrayMinSize,
  ArrayMaxSize,
  ArrayUnique,
} from 'class-validator';
import { Type } from 'class-transformer';

class AttendancePolicyDto {
  @IsOptional() @Matches(/^([01]\d|2[0-3]):[0-5]\d$/) officialStartTime?: string;
  @IsOptional() @IsInt() @Min(0) @Max(240) gracePeriodMinutes?: number;
  @IsOptional() @IsInt() @Min(0) @Max(720) lateMarkAfterMinutes?: number;
  @IsOptional() @IsInt() @Min(1) @Max(720) halfDayAfterLateMinutes?: number;
  @IsOptional() @IsInt() @Min(60) @Max(1440) fullDayWorkMinutes?: number;
  @IsOptional() @IsArray() @ArrayMaxSize(7) @ArrayUnique() @IsInt({ each: true }) @Min(0, { each: true }) @Max(6, { each: true }) workdays?: number[];
  @IsOptional() @IsInt() @Min(1) @Max(10000) maxGpsAccuracyMeters?: number | null;
  @IsOptional() @IsBoolean() geofenceRequired?: boolean;
  @IsOptional() @IsBoolean() allowAdminQuickPunchWithReason?: boolean;
  @IsOptional() @IsBoolean() allowImageUploadFallback?: boolean;
  @IsOptional() @IsBoolean() allowWfh?: boolean;
  @IsOptional() @IsBoolean() allowRemote?: boolean;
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

class SeoSettingsDto {
  @IsOptional() @IsString() @MaxLength(120) metaTitle?: string;
  @IsOptional() @IsString() @MaxLength(500) metaKeywords?: string;
  @IsOptional() @IsString() @MaxLength(500) metaDescription?: string;
  @IsOptional() @ValidateIf((_o, v) => v !== '') @IsUrl({ protocols: ['http', 'https'], require_protocol: true }) @MaxLength(500) canonicalUrl?: string;
  @IsOptional() @IsString() @MaxLength(120) ogTitle?: string;
  @IsOptional() @IsString() @MaxLength(500) ogDescription?: string;
  @IsOptional() @ValidateIf((_o, v) => v !== '') @IsUrl({ protocols: ['http', 'https'], require_protocol: true }) @MaxLength(500) ogImageUrl?: string;
}

class RecordPrefixesDto {
  @IsOptional() @IsString() @Matches(/^[A-Za-z0-9-]{1,16}$/) employee?: string;
  @IsOptional() @IsString() @Matches(/^[A-Za-z0-9-]{1,16}$/) invoice?: string;
  @IsOptional() @IsString() @Matches(/^[A-Za-z0-9-]{1,16}$/) candidate?: string;
  @IsOptional() @IsString() @Matches(/^[A-Za-z0-9-]{1,16}$/) referral?: string;
  @IsOptional() @IsString() @Matches(/^[A-Za-z0-9-]{1,16}$/) client?: string;
  @IsOptional() @IsString() @Matches(/^[A-Za-z0-9-]{1,16}$/) ticket?: string;
  @IsOptional() @IsString() @Matches(/^[A-Za-z0-9-]{1,16}$/) job?: string;
  @IsOptional() @IsString() @Matches(/^[A-Za-z0-9-]{1,16}$/) asset?: string;
}

class LanguageSettingsDto {
  @IsOptional() @IsIn(['en', 'hi']) defaultLanguage?: string;
  @IsOptional() @IsArray() @ArrayMinSize(1) @ArrayMaxSize(2) @ArrayUnique() @IsIn(['en', 'hi'], { each: true }) availableLanguages?: string[];
  @IsOptional() @IsBoolean() languageSwitcher?: boolean;
  @IsOptional() @IsString() @MaxLength(80) timezone?: string;
  @IsOptional() @IsString() @MaxLength(8) currencySymbol?: string;
  @IsOptional() @IsIn(['before', 'after']) currencyPosition?: string;
  @IsOptional() @IsIn(['.', ',']) decimalSeparator?: string;
  @IsOptional() @IsIn([',', '.', ' ']) thousandSeparator?: string;
  @IsOptional() @IsIn(['DD/MM/YYYY', 'MM/DD/YYYY', 'YYYY-MM-DD']) dateFormat?: string;
  @IsOptional() @IsIn(['12h', '24h']) timeFormat?: string;
  @IsOptional() @IsIn(['JANUARY', 'APRIL', 'JULY', 'OCTOBER']) financialYearStart?: string;
  @IsOptional() @IsIn(['JANUARY', 'FEBRUARY', 'MARCH', 'APRIL', 'MAY', 'JUNE', 'JULY', 'AUGUST', 'SEPTEMBER', 'OCTOBER', 'NOVEMBER', 'DECEMBER']) startingMonth?: string;
}

class ModulePreferencesDto {
  @IsOptional() @IsBoolean() employees?: boolean;
  @IsOptional() @IsBoolean() clients?: boolean;
  @IsOptional() @IsBoolean() projects?: boolean;
  @IsOptional() @IsBoolean() contacts?: boolean;
  @IsOptional() @IsBoolean() companies?: boolean;
  @IsOptional() @IsBoolean() deals?: boolean;
  @IsOptional() @IsBoolean() leads?: boolean;
  @IsOptional() @IsBoolean() pipeline?: boolean;
  @IsOptional() @IsBoolean() activities?: boolean;
  @IsOptional() @IsBoolean() sales?: boolean;
  @IsOptional() @IsBoolean() accounting?: boolean;
  @IsOptional() @IsBoolean() reports?: boolean;
}

export class OrganizationSettingsDto {
  @IsOptional() @IsObject() @ValidateNested() @Type(() => SeoSettingsDto)
  seoSettings?: SeoSettingsDto;

  @IsOptional() @IsObject() @ValidateNested() @Type(() => RecordPrefixesDto)
  recordPrefixes?: RecordPrefixesDto;

  @IsOptional() @IsObject() @ValidateNested() @Type(() => LanguageSettingsDto)
  languageSettings?: LanguageSettingsDto;
  @IsOptional() @IsObject() @ValidateNested() @Type(() => ModulePreferencesDto)
  modulePreferences?: ModulePreferencesDto;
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
