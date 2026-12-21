import { Gender } from '@prisma/client';
import { IsDateString, IsEnum, IsOptional, IsString, MaxLength, Matches } from 'class-validator';

export class UpdateOwnProfileDto {
  @IsOptional() @IsString() @MaxLength(100) @Matches(/\S/) firstName?: string;
  @IsOptional() @IsString() @MaxLength(100) @Matches(/\S/) lastName?: string;
  @IsOptional() @IsString() @MaxLength(40) phone?: string | null;
  @IsOptional() @IsDateString() dateOfBirth?: string | null;
  @IsOptional() @IsEnum(Gender) gender?: Gender | null;
  @IsOptional() @IsString() @MaxLength(80) nationality?: string | null;
}
