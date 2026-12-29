import { IsOptional, IsUUID, IsString, IsNumber, IsDateString, Min, Max } from 'class-validator';
import { Type } from 'class-transformer';

export class CheckOutDto {
  @IsOptional() @Type(() => Number) @IsNumber() @Min(-90) @Max(90)
  latitude?: number;

  @IsOptional() @Type(() => Number) @IsNumber() @Min(-180) @Max(180)
  longitude?: number;

  // Browser GeolocationCoordinates.accuracy is a radius in meters and can
  // legitimately exceed 100m. Company policy may apply a configured limit.
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0)
  accuracy?: number;

  @IsOptional() @IsDateString()
  locationCapturedAt?: string;
  @IsOptional()
  @IsUUID()
  employeeId?: string;

  @IsOptional()
  @IsString()
  notes?: string;
}
