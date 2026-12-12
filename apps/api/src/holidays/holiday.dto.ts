import { IsBoolean, IsDateString, IsIn, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

export class HolidayDto {
  @IsString() @MaxLength(160) name!: string;
  @IsDateString({ strict: true }) date!: string;
  @IsOptional() @IsString() @MaxLength(1000) description?: string | null;
  @IsOptional() @IsIn(['PUBLIC', 'COMPANY', 'RELIGIOUS', 'OTHER']) type?: string;
  @IsOptional() @IsBoolean() paid?: boolean;
  @IsOptional() @IsIn(['ACTIVE', 'INACTIVE']) status?: 'ACTIVE' | 'INACTIVE';
  @IsOptional() @IsUUID() branchId?: string | null;
  @IsOptional() @IsUUID() departmentId?: string | null;
}

export class HolidayQueryDto {
  @IsOptional() @IsDateString({ strict: true }) from?: string;
  @IsOptional() @IsDateString({ strict: true }) to?: string;
  @IsOptional() @IsIn(['ACTIVE', 'INACTIVE']) status?: 'ACTIVE' | 'INACTIVE';
}
