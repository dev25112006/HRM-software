import { Type } from 'class-transformer';
import { IsArray, IsDateString, IsIn, IsInt, IsNumber, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength } from 'class-validator';

const PROJECT_PRIORITIES = ['LOW', 'MEDIUM', 'HIGH', 'URGENT', 'CRITICAL'];
const TASK_STATUSES = ['TODO', 'IN_PROGRESS', 'IN_REVIEW', 'BLOCKED', 'COMPLETED'];

export class ProjectQuery {
  @IsOptional() @IsString() @MaxLength(160) search?: string;
  @IsOptional() @IsIn(['PLANNING', 'ACTIVE', 'ON_HOLD', 'COMPLETED', 'CANCELLED']) status?: string;
  @IsOptional() @IsIn(PROJECT_PRIORITIES) priority?: string;
  @IsOptional() @IsIn(['name', 'createdAt', 'updatedAt', 'deadline']) sortBy?: string;
  @IsOptional() @IsIn(['asc', 'desc']) sortOrder?: 'asc' | 'desc';
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page = 1;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit = 20;
}

export class ProjectInput {
  @IsString() @MinLength(2) @MaxLength(160) name!: string;
  @IsOptional() @IsString() @MaxLength(3000) description?: string;
  @IsOptional() @IsString() @MaxLength(32) code?: string;
  @IsOptional() @IsUUID() managerId?: string;
  @IsOptional() @IsArray() @IsUUID('4', { each: true }) memberIds?: string[];
  @IsOptional() @IsDateString() startDate?: string;
  @IsOptional() @IsDateString() deadline?: string;
  @IsOptional() @IsIn(PROJECT_PRIORITIES) priority?: string;
  @IsOptional() @IsIn(['PLANNING','ACTIVE','ON_HOLD','COMPLETED','CANCELLED']) status?: string;
  @IsOptional() @IsString() @MaxLength(100) category?: string;
  @IsOptional() @IsArray() @IsString({ each: true }) tags?: string[];
  @IsOptional() @IsString() @MaxLength(20) color?: string;
}
export class TaskInput {
  @IsString() @MaxLength(200) title!: string;
  @IsOptional() @IsString() @MaxLength(5000) description?: string;
  @IsUUID() projectId!: string;
  @IsOptional() @IsArray() @IsUUID('4', { each: true }) assigneeIds?: string[];
  @IsOptional() @IsIn(PROJECT_PRIORITIES) priority?: string;
  @IsOptional() @IsIn(['TODO','IN_PROGRESS','IN_REVIEW','BLOCKED','COMPLETED']) status?: string;
  @IsOptional() @IsDateString() startDate?: string;
  @IsOptional() @IsDateString() dueDate?: string;
  @IsOptional() @IsNumber() @Min(0) estimatedHours?: number;
  @IsOptional() @IsArray() @IsString({ each: true }) labels?: string[];
}
export class TaskPatch {
  @IsOptional() @IsString() @MaxLength(200) title?: string;
  @IsOptional() @IsString() @MaxLength(5000) description?: string;
  @IsOptional() @IsIn(PROJECT_PRIORITIES) priority?: string;
  @IsOptional() @IsIn(TASK_STATUSES) status?: string;
  @IsOptional() @IsDateString() dueDate?: string | null;
  @IsOptional() @IsDateString() startDate?: string | null;
  @IsOptional() @IsNumber() @Min(0) estimatedHours?: number;
  @IsOptional() @IsArray() @IsString({ each: true }) labels?: string[];
  @IsOptional() @IsArray() @IsUUID('4', { each: true }) assigneeIds?: string[];
}
export class ProjectPatch {
  @IsOptional() @IsString() @MaxLength(160) name?: string;
  @IsOptional() @IsString() @MaxLength(3000) description?: string;
  @IsOptional() @IsString() @MaxLength(32) code?: string;
  @IsOptional() @IsUUID() managerId?: string | null;
  @IsOptional() @IsArray() @IsUUID('4', { each: true }) memberIds?: string[];
  @IsOptional() @IsDateString() startDate?: string | null;
  @IsOptional() @IsDateString() deadline?: string | null;
  @IsOptional() @IsIn(PROJECT_PRIORITIES) priority?: string;
  @IsOptional() @IsIn(['PLANNING','ACTIVE','ON_HOLD','COMPLETED','CANCELLED']) status?: string;
  @IsOptional() @IsString() @MaxLength(100) category?: string;
  @IsOptional() @IsArray() @IsString({ each: true }) tags?: string[];
  @IsOptional() @IsString() @MaxLength(20) color?: string;
}
export class TaskQuery {
  @IsOptional() @IsUUID() projectId?: string;
  @IsOptional() @IsUUID() assigneeId?: string;
  @IsOptional() @IsIn(PROJECT_PRIORITIES) priority?: string;
  @IsOptional() @IsIn(TASK_STATUSES) status?: string;
  @IsOptional() @IsDateString() dueFrom?: string;
  @IsOptional() @IsDateString() dueTo?: string;
  @IsOptional() @IsString() @MaxLength(160) search?: string;
  @IsOptional() @IsIn(['createdAt', 'updatedAt', 'dueDate', 'priority', 'title']) sortBy?: string;
  @IsOptional() @IsIn(['asc', 'desc']) sortOrder?: 'asc' | 'desc';
}
