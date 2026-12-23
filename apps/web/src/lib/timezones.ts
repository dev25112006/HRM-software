const fallbackTimeZones = ['UTC', 'Asia/Kolkata', 'America/New_York', 'Europe/London'];

export function getIanaTimeZones(current?: string): string[] {
  let values: string[];
  try {
    values = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : fallbackTimeZones;
  } catch {
    values = fallbackTimeZones;
  }
  return [...new Set(['UTC', ...values, ...(current ? [current] : [])])].sort((a, b) => a === 'UTC' ? -1 : b === 'UTC' ? 1 : a.localeCompare(b));
}
