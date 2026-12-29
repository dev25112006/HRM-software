import { IsInt, IsOptional, IsString, Max, MaxLength, Min, MinLength, Matches } from 'class-validator';

export class CreateOvertimeRequestDto {
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  date!: string;

  @IsInt() @Min(1) @Max(1440)
  requestedMinutes!: number;

  @IsString() @MinLength(10) @MaxLength(1000)
  reason!: string;
}

export class ReviewOvertimeRequestDto {
  @IsOptional() @IsString() @MaxLength(1000)
  note?: string;
}
