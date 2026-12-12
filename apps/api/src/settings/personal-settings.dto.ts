import {
  MaxLength,
  Matches,
  IsOptional,
  IsString,
} from 'class-validator';
import { IsIn } from 'class-validator';

export class PersonalSettingsDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  @Matches(/\S/)
  firstName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  @Matches(/\S/)
  lastName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  phone?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  timeZone?: string;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  @IsIn(['en', 'hi'])
  locale?: string;

}
