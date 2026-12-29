import { PolicyFieldType, PolicyStatus } from "@prisma/client";
import { Type } from "class-transformer";
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from "class-validator";

export class PolicyListQueryDto {
  @IsOptional() @IsString() @MaxLength(120) q?: string;
  @IsOptional() @IsUUID() categoryId?: string;
  @IsOptional() @IsEnum(PolicyStatus) status?: PolicyStatus;
  @IsOptional() @IsDateString() effectiveFrom?: string;
  @IsOptional() @IsDateString() effectiveTo?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page = 1;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit = 20;
}

export class PolicyInputDto {
  @IsOptional() @IsString() @MaxLength(40) reference?: string;
  @IsString() @MinLength(2) @MaxLength(200) title!: string;
  @IsOptional() @IsString() @MaxLength(3000) description?: string | null;
  @IsString() @MinLength(1) @MaxLength(100000) content!: string;
  @IsUUID() categoryId!: string;
  @IsOptional() @IsDateString() effectiveDate?: string | null;
  @IsOptional() @IsDateString() reviewDate?: string | null;
  @IsOptional() @IsBoolean() acknowledgementRequired?: boolean;
  @IsOptional() @IsDateString() acknowledgementDeadline?: string | null;
  @IsOptional() @IsBoolean() allEmployees?: boolean;
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(500)
  @IsUUID("4", { each: true })
  departmentIds?: string[];
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(500)
  @IsUUID("4", { each: true })
  designationIds?: string[];
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(2000)
  @IsUUID("4", { each: true })
  employeeProfileIds?: string[];
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(100)
  @IsUUID("4", { each: true })
  roleIds?: string[];
  @IsOptional() @IsObject() customValues?: Record<string, unknown>;
  @IsOptional() @IsBoolean() renewAcknowledgement?: boolean;
  @IsOptional() @IsString() @MaxLength(2000) revisionNotes?: string | null;
}

export class PolicyCategoryDto {
  @IsString() @MinLength(2) @MaxLength(80) name!: string;
  @IsOptional() @IsString() @MaxLength(500) description?: string | null;
  @IsOptional() @IsString() @MaxLength(40) icon?: string;
  @IsOptional() @IsString() @MaxLength(24) color?: string;
}

export class PolicyFieldDto {
  @IsString() @MinLength(2) @MaxLength(100) label!: string;
  @IsOptional() @IsString() @MaxLength(500) helpText?: string | null;
  @IsEnum(PolicyFieldType) type!: PolicyFieldType;
  @IsOptional() @IsBoolean() required?: boolean;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  options?: string[];
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(10000)
  position?: number;
  @IsOptional() @IsBoolean() isActive?: boolean;
}

export class PolicyAckQueryDto {
  @IsOptional() @IsUUID() departmentId?: string;
  @IsOptional() @IsUUID() employeeProfileId?: string;
  @IsOptional() @IsUUID() categoryId?: string;
  @IsOptional() @IsIn(["pending", "accepted", "overdue"]) status?:
    "pending" | "accepted" | "overdue";
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page = 1;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit = 50;
}

export class PublishPolicyDto {
  @IsOptional() @IsBoolean() renewAcknowledgement?: boolean;
}
