export type AttendanceBreakInterval = { startedAt: Date; endedAt: Date | null };

/** Computes productive minutes from timestamps and rejects corrupt or impossible sessions. */
export function calculateProductiveMinutes(checkInAt: Date, checkOutAt: Date, breaks: AttendanceBreakInterval[] = []): number {
  const start = checkInAt.getTime();
  const end = checkOutAt.getTime();
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) throw new Error('Attendance timestamps are invalid: check-out must be after check-in.');
  if (end - start > 24 * 60 * 60_000) throw new Error('Attendance session exceeds 24 hours and requires correction.');
  const intervals = breaks.map(({ startedAt, endedAt }) => {
    const from = startedAt.getTime();
    const to = endedAt?.getTime();
    if (!Number.isFinite(from) || to === undefined || !Number.isFinite(to) || to <= from || from < start || to > end) {
      throw new Error('Attendance break timestamps are invalid and require correction.');
    }
    return { from, to };
  }).sort((a, b) => a.from - b.from);
  let breakMs = 0;
  for (let index = 0; index < intervals.length; index += 1) {
    const interval = intervals[index];
    if (!interval) continue;
    const previous = intervals[index - 1];
    if (previous && previous.to > interval.from) throw new Error('Attendance breaks overlap and require correction.');
    breakMs += interval.to - interval.from;
  }
  return Math.floor((end - start - breakMs) / 60_000);
}
