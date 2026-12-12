import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsBoolean, IsDateString, IsIn, IsOptional, IsString, IsUUID, MaxLength, MinLength, ValidateNested } from 'class-validator';

export class TrainingProgramDto {
  @IsString() @MinLength(2) @MaxLength(160) title!: string;
  @IsString() @MinLength(2) @MaxLength(5000) description!: string;
  @IsOptional() @IsString() @MinLength(2) @MaxLength(80) category?: string;
  @IsOptional() @IsString() @MaxLength(2048) videoUrl?: string;
  @IsArray() @ArrayMaxSize(30) @IsString({ each: true }) learningObjectives: string[] = [];
  @IsOptional() @IsString() @MaxLength(160) provider?: string;
  @IsOptional() @IsString() @MaxLength(160) instructor?: string;
  @IsOptional() @IsDateString() startsAt?: string;
  @IsOptional() @IsDateString() endsAt?: string;
  @IsOptional() @Type(() => Boolean) @IsBoolean() isPublished?: boolean;
}

export class UpdateTrainingProgramDto {
  @IsOptional() @IsString() @MinLength(2) @MaxLength(160) title?: string;
  @IsOptional() @IsString() @MinLength(2) @MaxLength(5000) description?: string;
  @IsOptional() @IsString() @MinLength(2) @MaxLength(80) category?: string;
  @IsOptional() @IsString() @MaxLength(2048) videoUrl?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(30) @IsString({ each: true }) learningObjectives?: string[];
  @IsOptional() @IsString() @MaxLength(160) provider?: string;
  @IsOptional() @IsString() @MaxLength(160) instructor?: string;
  @IsOptional() @IsDateString() startsAt?: string;
  @IsOptional() @IsDateString() endsAt?: string;
  @IsOptional() @Type(() => Boolean) @IsBoolean() isPublished?: boolean;
  @IsOptional() @Type(() => Boolean) @IsBoolean() archived?: boolean;
}

export class TrainingAssignmentDto {
  @IsOptional() @IsArray() @ArrayMinSize(1) @ArrayMaxSize(500) @IsUUID('all', { each: true }) employeeProfileIds?: string[];
  @IsOptional() @IsUUID() departmentId?: string;
}

export class CreateSupportTicketDto {
  @IsUUID() departmentId!: string;
  @IsIn(['HR', 'PAYROLL', 'IT', 'FACILITIES', 'OTHER']) category!: string;
  @IsString() @MinLength(4) @MaxLength(160) subject!: string;
  @IsString() @MinLength(10) @MaxLength(5000) description!: string;
  @IsOptional() @IsIn(['LOW', 'NORMAL', 'HIGH']) priority?: string;
}

export class TicketCommentDto {
  @IsString() @MinLength(1) @MaxLength(5000) body!: string;
  @IsOptional() @Type(() => Boolean) @IsBoolean() isInternal?: boolean;
}

export class TicketManagementDto {
  @IsOptional() @IsIn(['OPEN', 'IN_PROGRESS', 'WAITING_FOR_EMPLOYEE', 'RESOLVED', 'CLOSED']) status?: string;
  @IsOptional() @IsUUID() assigneeId?: string | null;
  @IsOptional() @IsUUID() departmentId?: string;
}

export class CreateAssetDto {
  @IsString() @MinLength(2) @MaxLength(160) name!: string;
  @IsString() @MinLength(2) @MaxLength(80) category!: string;
  @IsString() @MinLength(2) @MaxLength(100) tagNumber!: string;
  @IsOptional() @IsString() @MaxLength(160) serialNumber?: string;
  @IsOptional() @IsIn(['NEW', 'GOOD', 'FAIR', 'DAMAGED']) condition?: string;
}

export class AssignAssetDto {
  @IsUUID() employeeProfileId!: string;
}

export class BulkAssetAssignmentItemDto {
  @IsUUID() assetId!: string;
  @IsUUID() employeeProfileId!: string;
}

export class BulkAssetAssignmentDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(100) @ArrayUnique((item: BulkAssetAssignmentItemDto) => item.assetId) @ValidateNested({ each: true }) @Type(() => BulkAssetAssignmentItemDto)
  assignments!: BulkAssetAssignmentItemDto[];
}

export class AssetRequestDto {
  @IsIn(['ISSUE', 'RETURN']) requestType!: string;
  @IsString() @MinLength(5) @MaxLength(3000) description!: string;
  @IsOptional() @IsIn(['NEW', 'GOOD', 'FAIR', 'DAMAGED']) returnCondition?: string;
}

export class ResolveAssetRequestDto {
  @IsIn(['IN_PROGRESS', 'RESOLVED', 'REJECTED']) status!: string;
  @IsOptional() @IsIn(['NEW', 'GOOD', 'FAIR', 'DAMAGED']) condition?: string;
}

export class ReturnAssetDto {
  @IsIn(['NEW', 'GOOD', 'FAIR', 'DAMAGED']) condition!: string;
}

export class UpdateAssetDto {
  @IsOptional() @IsIn(['NEW', 'GOOD', 'FAIR', 'DAMAGED']) condition?: string;
  @IsOptional() @IsIn(['AVAILABLE', 'MAINTENANCE', 'RETIRED']) status?: string;
}
