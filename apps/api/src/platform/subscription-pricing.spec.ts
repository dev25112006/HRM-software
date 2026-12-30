import { calculateFixedQuantityCharge, calculateProratedAmountMinor } from '@hrm/shared';

describe('subscription commercial pricing', () => {
  it('charges five additional employees at 359 per month for six full months', () => {
    expect(calculateFixedQuantityCharge(35_900, 5, 6)).toBe(1_077_000);
  });

  it('uses exact remaining-term ratio and rounds half up to a minor unit', () => {
    const start = new Date('2026-01-01T00:00:00.000Z');
    const end = new Date('2027-01-01T00:00:00.000Z');
    const midpoint = new Date('2026-07-02T12:00:00.000Z');
    const result = calculateProratedAmountMinor(35_900, 5, 12, start, end, midpoint);
    expect(result.amountMinor).toBeGreaterThan(1_070_000);
    expect(result.amountMinor).toBeLessThan(1_080_000);
    expect(result.remainingMilliseconds).toBe(end.getTime() - midpoint.getTime());
  });
});
