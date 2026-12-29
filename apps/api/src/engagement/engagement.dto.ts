import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayUnique, IsArray, IsDateString, IsEnum, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength } from 'class-validator';
import { EngagementAudienceType, EngagementContentStatus, EngagementContentType } from '@prisma/client';

export class EngagementAudienceSelectionDto {
  @IsOptional() @IsEnum(EngagementAudienceType) audienceType?: EngagementAudienceType;
  @IsOptional() @IsArray() @ArrayUnique() @ArrayMaxSize(1000) @IsUUID('4', { each: true }) employeeProfileIds?: string[];
  @IsOptional() @IsArray() @ArrayUnique() @ArrayMaxSize(1000) @IsUUID('4', { each: true }) departmentIds?: string[];
  @IsOptional() @IsArray() @ArrayUnique() @ArrayMaxSize(1000) @IsUUID('4', { each: true }) designationIds?: string[];
  @IsOptional() @IsArray() @ArrayUnique() @ArrayMaxSize(100) @IsUUID('4', { each: true }) roleIds?: string[];
}

export class EngagementQueryDto {
  @IsOptional() @IsEnum(EngagementContentType) type?: EngagementContentType;
  @IsOptional() @IsEnum(EngagementContentStatus) status?: EngagementContentStatus;
  @IsOptional() @IsString() @MaxLength(120) search?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page = 1;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit = 20;
}

export class CreateEngagementPostDto extends EngagementAudienceSelectionDto {
  @IsEnum(EngagementContentType) type!: EngagementContentType;
  @IsString() @MinLength(3) @MaxLength(160) title!: string;
  @IsString() @MinLength(1) @MaxLength(12000) content!: string;
  @IsOptional() @IsEnum(EngagementContentStatus) status?: EngagementContentStatus;
  @IsOptional() @IsDateString() publishAt?: string | null;
  @IsOptional() @IsDateString() expiresAt?: string | null;
}

export class UpdateEngagementPostDto extends EngagementAudienceSelectionDto {
  @IsOptional() @IsEnum(EngagementContentType) type?: EngagementContentType;
  @IsOptional() @IsString() @MinLength(3) @MaxLength(160) title?: string;
  @IsOptional() @IsString() @MinLength(1) @MaxLength(12000) content?: string;
  @IsOptional() @IsEnum(EngagementContentStatus) status?: EngagementContentStatus;
  @IsOptional() @IsDateString() publishAt?: string | null;
  @IsOptional() @IsDateString() expiresAt?: string | null;
}

export class BirthdayWishDto {
  @IsString() @MinLength(1) @MaxLength(1000) message!: string;
}
