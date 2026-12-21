import { calculateProductiveMinutes } from './attendance-calculation';

const at = (value: string) => new Date(value);

describe('calculateProductiveMinutes', () => {
  it('calculates 1:21 PM to 4:51 PM as 3h30m', () => {
    expect(calculateProductiveMinutes(at('2026-12-20T13:21:00+05:30'), at('2026-12-20T16:51:00+05:30'))).toBe(210);
  });
  it('deducts completed breaks and handles a valid overnight shift', () => {
    expect(calculateProductiveMinutes(at('2026-12-20T13:00:00Z'), at('2026-12-20T21:00:00Z'), [{ startedAt: at('2026-12-20T17:00:00Z'), endedAt: at('2026-12-20T17:30:00Z') }])).toBe(450);
    expect(calculateProductiveMinutes(at('2026-12-20T20:00:00Z'), at('2026-12-21T04:00:00Z'))).toBe(480);
  });
  it('deducts multiple distinct break intervals exactly once', () => {
    expect(calculateProductiveMinutes(at('2026-12-20T09:00:00Z'), at('2026-12-20T17:00:00Z'), [
      { startedAt: at('2026-12-20T12:00:00Z'), endedAt: at('2026-12-20T12:30:00Z') },
      { startedAt: at('2026-12-20T15:00:00Z'), endedAt: at('2026-12-20T15:15:00Z') },
    ])).toBe(435);
  });
  it.each([
    ['negative duration', at('2026-12-20T10:00:00Z'), at('2026-12-20T09:00:00Z')],
    ['over 24 hours', at('2026-12-20T10:00:00Z'), at('2026-12-21T10:01:00Z')],
  ])('rejects %s', (_label, start, end) => expect(() => calculateProductiveMinutes(start, end)).toThrow());
  it('rejects overlapping or open breaks rather than hiding corrupt data', () => {
    expect(() => calculateProductiveMinutes(at('2026-12-20T10:00:00Z'), at('2026-12-20T14:00:00Z'), [
      { startedAt: at('2026-12-20T11:00:00Z'), endedAt: at('2026-12-20T12:00:00Z') },
      { startedAt: at('2026-12-20T11:30:00Z'), endedAt: at('2026-12-20T12:30:00Z') },
    ])).toThrow('overlap');
    expect(() => calculateProductiveMinutes(at('2026-12-20T10:00:00Z'), at('2026-12-20T14:00:00Z'), [{ startedAt: at('2026-12-20T11:00:00Z'), endedAt: null }])).toThrow('invalid');
  });
});
