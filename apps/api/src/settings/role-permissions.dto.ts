import { ArrayUnique, IsArray, IsString, MaxLength, MinLength, IsOptional } from 'class-validator';

export class UpdateRolePermissionsDto {
  @IsArray()
  @ArrayUnique()
  @IsString({ each: true })
  @MaxLength(120, { each: true })
  permissionKeys!: string[];
}

export class CreateOrganizationRoleDto extends UpdateRolePermissionsDto {
  @IsString() @MinLength(2) @MaxLength(80)
  name!: string;

  @IsOptional() @IsString() @MaxLength(500)
  description?: string | null;
}
