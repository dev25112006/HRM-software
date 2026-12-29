import { IsISO8601, IsOptional, IsString, Matches, MaxLength, MinLength, registerDecorator } from 'class-validator';

function IsCalendarDate() {
  return (target: object, property: string) => registerDecorator({
    name: 'isCalendarDate', target: target.constructor, propertyName: property,
    validator: { validate(value: unknown) {
      if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
      const [year, month, day] = value.split('-').map(Number) as [number, number, number];
      const date = new Date(Date.UTC(year, month - 1, day));
      return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
    } },
  });
}

export class CreateAttendanceRegularisationDto {
  @IsCalendarDate()
  date!: string;

  @IsOptional() @IsISO8601({ strict: true }) @Matches(/(?:Z|[+-]\d{2}:\d{2})$/, { message: 'checkInAt must include a timezone offset.' })
  checkInAt?: string;

  @IsOptional() @IsISO8601({ strict: true }) @Matches(/(?:Z|[+-]\d{2}:\d{2})$/, { message: 'checkOutAt must include a timezone offset.' })
  checkOutAt?: string;

  @IsString() @MinLength(10) @MaxLength(1000)
  reason!: string;
}

export class ReviewAttendanceRegularisationDto {
  @IsOptional() @IsString() @MaxLength(1000)
  note?: string;
}
