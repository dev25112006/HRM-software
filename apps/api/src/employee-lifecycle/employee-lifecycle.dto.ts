import { Type } from "class-transformer";
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from "class-validator";
import {
  EmployeeLifecycleApprovalStatus,
  EmployeeLifecyclePriority,
  EmployeeLifecycleTaskKind,
  EmployeeLifecycleTaskStatus,
  EmployeeLifecycleType,
} from "@prisma/client";

export class CreateLifecycleCaseDto {
  @IsUUID()
  employeeProfileId!: string;

  @IsDateString()
  effectiveDate!: string;

  @IsOptional()
  @IsDateString()
  lastWorkingDate?: string;

  @IsOptional()
  @IsUUID()
  templateId?: string;

  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(160)
  title?: string;

  @IsOptional()
  @IsString()
  @MaxLength(3000)
  reason?: string;

  @IsOptional()
  @IsIn(["RESIGNATION", "TERMINATION", "RETIREMENT", "OTHER"])
  separationType?: string;
}

export class UpdateLifecycleCaseDto {
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(160)
  title?: string;

  @IsOptional()
  @IsDateString()
  effectiveDate?: string;

  @IsOptional()
  @IsDateString()
  lastWorkingDate?: string;

  @IsOptional()
  @IsString()
  @MaxLength(3000)
  reason?: string | null;

  @IsOptional()
  @IsIn(["RESIGNATION", "TERMINATION", "RETIREMENT", "OTHER"])
  separationType?: string;
}

export class ResignationRequestDto {
  @IsDateString()
  lastWorkingDate!: string;

  @IsString()
  @MinLength(5)
  @MaxLength(3000)
  reason!: string;
}

export class LifecycleCaseQueryDto {
  @IsOptional()
  @IsEnum(EmployeeLifecycleType)
  type?: EmployeeLifecycleType;

  @IsOptional()
  @IsIn(["ACTIVE", "PENDING_APPROVAL", "IN_PROGRESS", "COMPLETED", "CANCELLED"])
  status?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  search?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit = 20;
}

export class LifecycleApprovalDto {
  @IsEnum(EmployeeLifecycleApprovalStatus)
  status!: EmployeeLifecycleApprovalStatus;

  @IsOptional()
  @IsString()
  @MaxLength(3000)
  comment?: string;
}

export class CreateLifecycleTaskDto {
  @IsUUID()
  stageId!: string;

  @IsString()
  @MinLength(2)
  @MaxLength(180)
  title!: string;

  @IsOptional()
  @IsString()
  @MaxLength(3000)
  description?: string;

  @IsOptional()
  @IsEnum(EmployeeLifecycleTaskKind)
  kind?: EmployeeLifecycleTaskKind;

  @IsOptional()
  @IsEnum(EmployeeLifecyclePriority)
  priority?: EmployeeLifecyclePriority;

  @IsOptional()
  @IsBoolean()
  required?: boolean;

  @IsOptional()
  @IsDateString()
  dueAt?: string;

  @IsOptional()
  @IsUUID()
  assignedToId?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  relatedEntityType?: string;

  @IsOptional()
  @IsUUID()
  relatedEntityId?: string;
}

export class UpdateLifecycleTaskDto {
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(180)
  title?: string;

  @IsOptional()
  @IsString()
  @MaxLength(3000)
  description?: string | null;

  @IsOptional()
  @IsEnum(EmployeeLifecycleTaskStatus)
  status?: EmployeeLifecycleTaskStatus;

  @IsOptional()
  @IsEnum(EmployeeLifecyclePriority)
  priority?: EmployeeLifecyclePriority;

  @IsOptional()
  @IsBoolean()
  required?: boolean;

  @IsOptional()
  @IsDateString()
  dueAt?: string | null;

  @IsOptional()
  @IsUUID()
  assignedToId?: string | null;
}

export class LifecycleTaskCommentDto {
  @IsString()
  @MinLength(1)
  @MaxLength(3000)
  body!: string;
}

export class LifecycleTemplateTaskDto {
  @IsString()
  @MinLength(2)
  @MaxLength(180)
  title!: string;

  @IsOptional()
  @IsString()
  @MaxLength(3000)
  description?: string;

  @IsEnum(EmployeeLifecycleTaskKind)
  kind!: EmployeeLifecycleTaskKind;

  @IsEnum(EmployeeLifecyclePriority)
  priority!: EmployeeLifecyclePriority;

  @IsBoolean()
  required!: boolean;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(365)
  dueDays?: number;

  @IsOptional()
  @IsIn(["EMPLOYEE", "MANAGER", "INITIATOR", "UNASSIGNED"])
  assignee?: string;
}

export class LifecycleTemplateStageDto {
  @IsString()
  @MinLength(2)
  @MaxLength(60)
  key!: string;

  @IsString()
  @MinLength(2)
  @MaxLength(120)
  title!: string;

  @IsInt()
  @Min(0)
  @Max(20)
  sortOrder!: number;

  @IsArray()
  @ArrayMaxSize(30)
  @ValidateNested({ each: true })
  @Type(() => LifecycleTemplateTaskDto)
  tasks!: LifecycleTemplateTaskDto[];
}

export class CreateLifecycleTemplateDto {
  @IsEnum(EmployeeLifecycleType)
  type!: EmployeeLifecycleType;

  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => LifecycleTemplateStageDto)
  stages!: LifecycleTemplateStageDto[];
}

export class UpdateLifecycleTemplateDto {
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string | null;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => LifecycleTemplateStageDto)
  stages?: LifecycleTemplateStageDto[];
}
