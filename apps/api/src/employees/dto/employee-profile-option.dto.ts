import { EmployeeProfileOptionCategory } from '@prisma/client';
import { IsEnum, IsString, Matches, MaxLength } from 'class-validator';

export class CreateEmployeeProfileOptionDto {
  @IsEnum(EmployeeProfileOptionCategory)
  category!: EmployeeProfileOptionCategory;

  @IsString()
  @MaxLength(120)
  @Matches(/\S/, { message: 'value must not be empty or whitespace' })
  value!: string;
}
