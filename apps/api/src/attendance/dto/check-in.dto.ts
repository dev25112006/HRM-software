import { IsOptional, IsUUID, IsEnum, IsString, IsNumber, IsDateString, Min, Max, registerDecorator, ValidationOptions } from 'class-validator';
import { Type } from 'class-transformer';
import { AttendanceSource, AttendanceWorkLocation } from '@prisma/client';

function IsCalendarDate(validationOptions?: ValidationOptions) {
  return (object: object, propertyName: string) => {
    registerDecorator({
      name: 'isCalendarDate',
      target: object.constructor,
      propertyName,
      options: validationOptions,
      validator: {
        validate(value: unknown) {
          if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
          const [year, month, day] = value.split('-').map(Number) as [number, number, number];
          const date = new Date(Date.UTC(year, month - 1, day));
          return (
            date.getUTCFullYear() === year &&
            date.getUTCMonth() === month - 1 &&
            date.getUTCDate() === day
          );
        },
        defaultMessage() {
          return 'date must be a valid calendar date (YYYY-MM-DD)';
        },
      },
    });
  };
}


export class CheckInDto {
  @IsOptional() @IsEnum(AttendanceWorkLocation)
  workLocation?: AttendanceWorkLocation;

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
  @IsEnum(AttendanceSource)
  source?: AttendanceSource;

  @IsOptional()
  @IsString()
  notes?: string;

  @IsOptional()
  @IsCalendarDate()

  date?: string;
}
