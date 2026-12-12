import { IsBoolean, IsObject, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class EmployeeAiChatDto {
  @IsString()
  @MinLength(1)
  @MaxLength(1200)
  question!: string;

  @IsOptional()
  @IsBoolean()
  confirmed?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  confirmationToken?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  dashboard?: string;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  date?: string;

  @IsOptional()
  @IsObject()
  filters?: Record<string, unknown>;
}
