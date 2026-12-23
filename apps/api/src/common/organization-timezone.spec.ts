import { organizationLocalDate, organizationWallTimeToUtc } from './organization-timezone';

describe('organization timezone calculations', () => {
  it('uses Asia/Kolkata local calendar dates independently of UTC', () => {
    expect(organizationLocalDate(new Date('2026-12-23T19:00:00Z'), 'Asia/Kolkata')).toBe('2026-12-24');
    expect(organizationLocalDate(new Date('2026-12-23T19:00:00Z'), 'UTC')).toBe('2026-12-23');
  });

  it('converts wall-clock shift times using DST rules', () => {
    expect(organizationWallTimeToUtc('2026-07-01', '09:00', 'America/New_York').toISOString()).toBe('2026-07-01T13:00:00.000Z');
    expect(organizationWallTimeToUtc('2026-01-01', '09:00', 'America/New_York').toISOString()).toBe('2026-01-01T14:00:00.000Z');
  });

  it('keeps overnight shift start and end on their respective local days', () => {
    const start = organizationWallTimeToUtc('2026-12-24', '22:00', 'Asia/Kolkata');
    const end = organizationWallTimeToUtc('2026-12-25', '06:00', 'Asia/Kolkata');
    expect(end.getTime() - start.getTime()).toBe(8 * 60 * 60 * 1000);
  });
});
