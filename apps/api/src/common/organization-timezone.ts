const dateParts = (date: Date, timeZone: string) => {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const value = (type: string) => parts.find((part) => part.type === type)?.value;
  return `${value('year')}-${value('month')}-${value('day')}`;
};

export function organizationLocalDate(date: Date, timeZone: string): string {
  return dateParts(date, timeZone);
}

/** Converts a wall-clock shift time to UTC without relying on the host timezone. */
export function organizationWallTimeToUtc(date: string, time: string, timeZone: string): Date {
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(`${date}T${time}`);
  if (!match) throw new RangeError('Invalid organization wall time');
  const day = match[1]!;
  const hour = match[2]!;
  const minute = match[3]!;
  const second = match[4] ?? '0';
  const wallAsUtc = Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10)), Number(hour), Number(minute), Number(second));
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  });
  let guess = wallAsUtc;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const values = Object.fromEntries(formatter.formatToParts(new Date(guess)).map(({ type, value }) => [type, value]));
    const representedAsUtc = Date.UTC(Number(values.year), Number(values.month) - 1, Number(values.day), Number(values.hour), Number(values.minute), Number(values.second));
    const correction = wallAsUtc - representedAsUtc;
    if (correction === 0) break;
    guess += correction;
  }
  return new Date(guess);
}
