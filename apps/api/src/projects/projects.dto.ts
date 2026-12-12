import { IsArray, IsDateString, IsIn, IsNumber, IsOptional, IsString, IsUUID, MaxLength, Min } from 'class-validator';

export class ProjectInput {
  @IsString() @MaxLength(160) name!: string;
  @IsOptional() @IsString() @MaxLength(3000) description?: string;
  @IsOptional() @IsString() @MaxLength(32) code?: string;
  @IsOptional() @IsUUID() managerId?: string;
  @IsOptional() @IsArray() @IsUUID('4', { each: true }) memberIds?: string[];
  @IsOptional() @IsDateString() startDate?: string;
  @IsOptional() @IsDateString() deadline?: string;
  @IsOptional() @IsIn(['LOW','MEDIUM','HIGH','CRITICAL']) priority?: string;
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
  @IsOptional() @IsIn(['LOW','MEDIUM','HIGH','CRITICAL']) priority?: string;
  @IsOptional() @IsIn(['TODO','IN_PROGRESS','IN_REVIEW','BLOCKED','COMPLETED']) status?: string;
  @IsOptional() @IsDateString() startDate?: string;
  @IsOptional() @IsDateString() dueDate?: string;
  @IsOptional() @IsNumber() @Min(0) estimatedHours?: number;
  @IsOptional() @IsArray() @IsString({ each: true }) labels?: string[];
}
export class TaskPatch {
  @IsOptional() @IsString() @MaxLength(200) title?: string;
  @IsOptional() @IsString() @MaxLength(5000) description?: string;
  @IsOptional() @IsIn(['LOW','MEDIUM','HIGH','CRITICAL']) priority?: string;
  @IsOptional() @IsIn(['TODO','IN_PROGRESS','IN_REVIEW','BLOCKED','COMPLETED']) status?: string;
  @IsOptional() @IsDateString() dueDate?: string;
  @IsOptional() @IsArray() @IsUUID('4', { each: true }) assigneeIds?: string[];
}
export class ProjectPatch {
  @IsOptional() @IsString() @MaxLength(160) name?: string;
  @IsOptional() @IsString() @MaxLength(3000) description?: string;
  @IsOptional() @IsString() @MaxLength(32) code?: string;
  @IsOptional() @IsUUID() managerId?: string;
  @IsOptional() @IsArray() @IsUUID('4', { each: true }) memberIds?: string[];
  @IsOptional() @IsDateString() startDate?: string;
  @IsOptional() @IsDateString() deadline?: string;
  @IsOptional() @IsIn(['LOW','MEDIUM','HIGH','CRITICAL']) priority?: string;
  @IsOptional() @IsIn(['PLANNING','ACTIVE','ON_HOLD','COMPLETED','CANCELLED']) status?: string;
  @IsOptional() @IsString() @MaxLength(100) category?: string;
  @IsOptional() @IsArray() @IsString({ each: true }) tags?: string[];
  @IsOptional() @IsString() @MaxLength(20) color?: string;
}
export class TaskQuery {
  @IsOptional() @IsUUID() projectId?: string;
  @IsOptional() @IsUUID() assigneeId?: string;
  @IsOptional() @IsIn(['LOW','MEDIUM','HIGH','CRITICAL']) priority?: string;
  @IsOptional() @IsIn(['TODO','IN_PROGRESS','IN_REVIEW','BLOCKED','COMPLETED']) status?: string;
  @IsOptional() @IsDateString() dueFrom?: string;
  @IsOptional() @IsDateString() dueTo?: string;
  @IsOptional() @IsString() @MaxLength(160) search?: string;
}
