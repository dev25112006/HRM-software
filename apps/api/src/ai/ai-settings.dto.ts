import { IsIn, IsOptional, IsString, IsUrl, MaxLength, MinLength } from 'class-validator';

export class AiSettingsDto {
  @IsOptional() @IsIn(['gemini', 'openai-compatible']) provider?: 'gemini' | 'openai-compatible';
  @IsOptional() @IsUrl({ protocols: ['https'], require_protocol: true }) @MaxLength(500) endpoint?: string;
  @IsOptional() @IsString() @MinLength(16) @MaxLength(500) apiKey?: string;
  @IsString() @MinLength(1) @MaxLength(160) model!: string;
}

export class AiSettingsTestDto {
  @IsOptional() @IsIn(['gemini', 'openai-compatible']) provider?: 'gemini' | 'openai-compatible';
  @IsOptional() @IsUrl({ protocols: ['https'], require_protocol: true }) @MaxLength(500) endpoint?: string;
  @IsOptional() @IsString() @MinLength(16) @MaxLength(500) apiKey?: string;
  @IsString() @MinLength(1) @MaxLength(160) model!: string;
}

export class AiModeDto {
  @IsIn(['BYOK', 'PEOPLE_PILOT_TOKENS']) mode!: 'BYOK' | 'PEOPLE_PILOT_TOKENS';
}

export class AiTokenPurchaseDto {
  @IsString() @MinLength(1) @MaxLength(80) packageKey!: string;
  @IsString() @MinLength(16) @MaxLength(100) idempotencyKey!: string;
}

export class AiModelsDto {
  @IsOptional() @IsIn(['gemini', 'openai-compatible']) provider?: 'gemini' | 'openai-compatible';
  @IsOptional() @IsString() @MinLength(16) @MaxLength(500) apiKey?: string;
}
