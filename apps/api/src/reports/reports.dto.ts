import { IsDateString, IsIn, IsOptional, IsUUID, Max, Min, IsInt } from 'class-validator';
import { Type } from 'class-transformer';

export class ReportQueryDto {
  @IsOptional() @IsDateString() from?: string;
  @IsOptional() @IsDateString() to?: string;
  @IsOptional() @IsUUID() departmentId?: string;
  @IsOptional() @IsUUID() designationId?: string;
  @IsOptional() @IsIn(['FULL_TIME', 'PART_TIME', 'CONTRACT', 'INTERN', 'SEASONAL']) employmentType?: string;
  @IsOptional() @IsUUID() organizationId?: string;
  @IsOptional() @IsUUID() planId?: string;
  @IsOptional() @IsIn(['ACTIVE', 'SUSPENDED', 'CLOSED', 'INACTIVE', 'PENDING', 'ON_HOLD', 'APPROVED', 'REJECTED', 'CANCELLED', 'FINALIZED', 'DRAFT', 'CALCULATED', 'REVIEWED', 'PRESENT', 'LATE', 'ABSENT', 'ON_LEAVE', 'HALF_DAY', 'EARLY_LEAVE', 'LEAVE_WITHOUT_PAY', 'TERMINATED', 'RESIGNED', 'RETIRED', 'SUBMITTED', 'UNDER_REVIEW', 'RESUBMISSION_REQUIRED', 'EXPIRED', 'ASSIGNED', 'COMPLETED', 'IN_PROGRESS', 'PENDING_APPROVAL', 'TODO', 'IN_REVIEW', 'BLOCKED', 'OPEN', 'RESOLVED', 'NORMAL', 'LOW', 'MEDIUM', 'HIGH', 'URGENT', 'AVAILABLE', 'UNDER_MAINTENANCE']) status?: string;
  @IsOptional() @IsIn(['LOW', 'MEDIUM', 'HIGH', 'URGENT', 'CRITICAL']) priority?: string;
  @IsOptional() @IsIn(['overview', 'personal', 'workforce', 'attendance', 'leave', 'payroll', 'recruitment', 'documents', 'vendors', 'projects', 'assets', 'helpdesk', 'training', 'onboarding', 'platform']) section?: string;
  @IsOptional() @IsIn(['headcount', 'directory', 'employee-status', 'department', 'designation', 'employment-type', 'joiners', 'daily-register', 'status-summary', 'late-arrivals', 'absenteeism', 'leave-register', 'status', 'type', 'summary', 'period-status', 'monthly-cost', 'department-cost', 'pipeline', 'verification', 'register', 'category', 'tasks', 'task-status', 'project-status', 'inventory', 'priority', 'programs', 'completion', 'cases']) reportId?: string;
  @IsOptional() @IsIn(['csv', 'xlsx', 'pdf']) format?: 'csv' | 'xlsx' | 'pdf';
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page = 1;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit = 25;
}
