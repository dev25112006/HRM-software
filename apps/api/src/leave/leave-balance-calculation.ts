export type LeaveBalanceParts = { entitlementDays: number; accruedDays: number; usedDays: number; pendingDays: number; adjustmentDays: number; openingBalanceDays?: number; carryForwardDays?: number; carryForwardConsumedDays?: number; expiredCarryForwardDays?: number; carryForwardExpiresAt?: Date | null; asOf?: Date };

/** Pending days are reserved: Available is reduced until the request is rejected or cancelled. */
export function calculateLeaveBalance(parts: LeaveBalanceParts) {
  const values = Object.entries(parts).filter(([key]) => key !== 'carryForwardExpiresAt' && key !== 'asOf').map(([, value]) => value);
  const malformed = values.some((value) => !Number.isFinite(value))
    || [parts.entitlementDays, parts.accruedDays, parts.openingBalanceDays ?? 0, parts.usedDays, parts.pendingDays, parts.carryForwardDays ?? 0, parts.carryForwardConsumedDays ?? 0, parts.expiredCarryForwardDays ?? 0].some((value) => value < 0)
    || (parts.carryForwardConsumedDays ?? 0) > parts.usedDays;
  const dateExpired = Boolean(parts.carryForwardExpiresAt && parts.asOf && parts.carryForwardExpiresAt <= parts.asOf);
  const validCarryForward = dateExpired ? 0 : Math.max(0, (parts.carryForwardDays ?? 0) - (parts.expiredCarryForwardDays ?? 0));
  const availableDays = parts.entitlementDays + parts.accruedDays + validCarryForward + parts.adjustmentDays + (parts.openingBalanceDays ?? 0) - (parts.usedDays - (parts.carryForwardConsumedDays ?? 0)) - parts.pendingDays;
  return {
    entitlementDays: parts.entitlementDays,
    accruedDays: parts.accruedDays,
    carryForwardDays: validCarryForward,
    expiredCarryForwardDays: dateExpired ? parts.carryForwardDays ?? 0 : parts.expiredCarryForwardDays ?? 0,
    adjustmentDays: parts.adjustmentDays,
    openingBalanceDays: parts.openingBalanceDays ?? 0,
    carryForwardConsumedDays: parts.carryForwardConsumedDays ?? 0,
    usedDays: parts.usedDays,
    pendingDays: parts.pendingDays,
    availableDays,
    valid: !malformed && availableDays >= 0,
    issue: malformed ? 'Leave balance contains invalid component values.' : availableDays < 0 ? 'Leave consumption exceeds available entitlement and adjustments.' : null,
  };
}
