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
  @IsOptional() @IsIn(['ACTIVE', 'SUSPENDED', 'CLOSED', 'INACTIVE', 'PENDING', 'ON_HOLD', 'APPROVED', 'REJECTED', 'CANCELLED', 'FINALIZED', 'DRAFT', 'SCHEDULED', 'PUBLISHED', 'ARCHIVED', 'CALCULATED', 'REVIEWED', 'PRESENT', 'LATE', 'ABSENT', 'ON_LEAVE', 'HALF_DAY', 'EARLY_LEAVE', 'LEAVE_WITHOUT_PAY', 'TERMINATED', 'RESIGNED', 'RETIRED', 'SUBMITTED', 'UNDER_REVIEW', 'RESUBMISSION_REQUIRED', 'EXPIRED', 'ASSIGNED', 'COMPLETED', 'IN_PROGRESS', 'PENDING_APPROVAL', 'TODO', 'IN_REVIEW', 'BLOCKED', 'OPEN', 'RESOLVED', 'NORMAL', 'LOW', 'MEDIUM', 'HIGH', 'URGENT', 'AVAILABLE', 'UNDER_MAINTENANCE']) status?: string;
  @IsOptional() @IsIn(['LOW', 'MEDIUM', 'HIGH', 'URGENT', 'CRITICAL']) priority?: string;
  @IsOptional() @IsIn(['overview', 'personal', 'workforce', 'attendance', 'leave', 'payroll', 'recruitment', 'documents', 'vendors', 'projects', 'assets', 'helpdesk', 'training', 'onboarding', 'offboarding', 'engagement', 'platform']) section?: string;
  @IsOptional() @IsIn(['headcount', 'directory', 'employee-status', 'department', 'designation', 'employment-type', 'joiners', 'joiner-register', 'exit-summary', 'probation-status', 'confirmation-due', 'tenure', 'daily-register', 'status-summary', 'late-arrivals', 'absenteeism', 'monthly-summary', 'early-departures', 'leave-register', 'status', 'type', 'summary', 'period-status', 'monthly-cost', 'department-cost', 'pipeline', 'application-register', 'opening-status', 'application-trend', 'hiring-activity', 'verification', 'completion-summary', 'register', 'category', 'purchases', 'purchases-by-vendor', 'tasks', 'task-status', 'project-status', 'overdue-tasks', 'inventory', 'assignment-status', 'active-assignments', 'assignment-history', 'priority', 'monthly-trend', 'programs', 'completion', 'cases', 'balances', 'monthly-trends', 'case-register', 'employee-separation', 'separation-trend', 'clearance-status', 'pending-clearance', 'audience', 'trend']) reportId?: string;
  @IsOptional() @IsIn(['csv', 'xlsx', 'pdf']) format?: 'csv' | 'xlsx' | 'pdf';
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page = 1;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit = 25;
}
