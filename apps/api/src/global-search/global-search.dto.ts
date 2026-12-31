import { IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min, MinLength } from 'class-validator';
import { Type } from 'class-transformer';

export const SEARCH_CATEGORIES = ['employees', 'attendance', 'leave', 'payroll', 'recruitment', 'documents', 'projects', 'vendors', 'assets', 'helpdesk', 'training', 'lifecycle', 'settings', 'subscription', 'departments', 'designations', 'organizations', 'platform_users', 'audit_logs'] as const;
export type SearchCategory = typeof SEARCH_CATEGORIES[number];

export class GlobalSearchQueryDto {
  @IsString() @MinLength(3) @MaxLength(120) q!: string;
  @IsOptional() @IsIn(SEARCH_CATEGORIES) category?: SearchCategory;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(20) page = 1;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(50) limit = 12;
}
