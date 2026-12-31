export function localDateInputValue(date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function localDateAfterCalendarDays(days: number, date = new Date()): string {
  if (!Number.isSafeInteger(days)) throw new RangeError('Calendar day offset must be an integer.');
  const localDate = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  localDate.setDate(localDate.getDate() + days);
  return localDateInputValue(localDate);
}

export function localDateTimeInputValue(date = new Date()): string {
  const dateValue = localDateInputValue(date);
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  return `${dateValue}T${hours}:${minutes}`;
}

export function localMonthInputValue(date = new Date()): string {
  return localDateInputValue(date).slice(0, 7);
}
