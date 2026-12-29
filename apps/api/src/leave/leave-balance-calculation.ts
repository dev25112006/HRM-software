export type LeaveBalanceParts = { entitlementDays: number; accruedDays: number; usedDays: number; pendingDays: number; adjustmentDays: number; openingBalanceDays?: number; carryForwardDays?: number; carryForwardConsumedDays?: number; expiredCarryForwardDays?: number; carryForwardExpiresAt?: Date | null; asOf?: Date };

/** Pending requests remain visible and reserve capacity, but do not reduce confirmed available entitlement. */
export function calculateLeaveBalance(parts: LeaveBalanceParts) {
  const values = Object.entries(parts).filter(([key]) => key !== 'carryForwardExpiresAt' && key !== 'asOf').map(([, value]) => value);
  const malformed = values.some((value) => !Number.isFinite(value))
    || [parts.entitlementDays, parts.accruedDays, parts.openingBalanceDays ?? 0, parts.usedDays, parts.pendingDays, parts.carryForwardDays ?? 0, parts.carryForwardConsumedDays ?? 0, parts.expiredCarryForwardDays ?? 0].some((value) => value < 0)
    || (parts.carryForwardConsumedDays ?? 0) > parts.usedDays;
  const dateExpired = Boolean(parts.carryForwardExpiresAt && parts.asOf && parts.carryForwardExpiresAt <= parts.asOf);
  const validCarryForward = dateExpired ? 0 : Math.max(0, (parts.carryForwardDays ?? 0) - (parts.expiredCarryForwardDays ?? 0));
  const availableDays = parts.entitlementDays + parts.accruedDays + validCarryForward + parts.adjustmentDays + (parts.openingBalanceDays ?? 0) - (parts.usedDays - (parts.carryForwardConsumedDays ?? 0));
  const requestableDays = availableDays - parts.pendingDays;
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
    requestableDays,
    valid: !malformed && availableDays >= 0 && requestableDays >= -0.000001,
    issue: malformed ? 'Leave balance contains invalid component values.' : availableDays < 0 ? 'Leave consumption exceeds available entitlement and adjustments.' : requestableDays < -0.000001 ? 'Pending leave reservations exceed the remaining entitlement.' : null,
  };
}

export function diagnoseLeaveBalanceDiscrepancy(input: {
  reportedAvailableDays: number;
  entitlementDays: number;
  adjustmentDays: number;
  accruedDays?: number;
  openingBalanceDays?: number;
  carryForwardDays?: number;
  carryForwardConsumedDays?: number;
  usedDays?: number;
  pendingDays?: number;
  sourceRecordIds?: Partial<Record<'policy' | 'opening' | 'accrual' | 'carryForward' | 'consumption' | 'pending' | 'adjustment', string[]>>;
}) {
  const calculation = calculateLeaveBalance({ entitlementDays: input.entitlementDays, adjustmentDays: input.adjustmentDays, accruedDays: input.accruedDays ?? 0, openingBalanceDays: input.openingBalanceDays ?? 0, carryForwardDays: input.carryForwardDays ?? 0, carryForwardConsumedDays: input.carryForwardConsumedDays ?? 0, usedDays: input.usedDays ?? 0, pendingDays: input.pendingDays ?? 0 });
  const hasEvidence = (key: keyof NonNullable<typeof input.sourceRecordIds>) => (input.sourceRecordIds?.[key] ?? []).some((id) => typeof id === 'string' && id.trim().length > 0);
  const hasCompleteEvidence = hasEvidence('policy')
    && (hasEvidence('opening') || (input.openingBalanceDays ?? 0) === 0)
    && (hasEvidence('accrual') || (input.accruedDays ?? 0) === 0)
    && (hasEvidence('carryForward') || (input.carryForwardDays ?? 0) === 0)
    && (hasEvidence('consumption') || (input.usedDays ?? 0) === 0)
    && (hasEvidence('pending') || (input.pendingDays ?? 0) === 0)
    && (hasEvidence('adjustment') || input.adjustmentDays === 0);
  return {
    reportedAvailableDays: input.reportedAvailableDays,
    calculatedAvailableDays: calculation.availableDays,
    entitlementDays: input.entitlementDays,
    adjustmentDays: input.adjustmentDays,
    matchesReported: Number.isFinite(input.reportedAvailableDays) && Math.abs(input.reportedAvailableDays - calculation.availableDays) < 0.000001,
    sourceVerified: hasCompleteEvidence,
    status: !hasCompleteEvidence ? 'UNRESOLVED_SOURCE_DATA' as const : Math.abs(input.reportedAvailableDays - calculation.availableDays) < 0.000001 ? 'RECONCILED' as const : 'MISMATCH' as const,
    diagnostic: !hasCompleteEvidence ? 'Displayed values may be algebraically consistent, but source policy and ledger records are incomplete; no historical value should be changed.' : null,
    formula: 'available = entitlement + accrual + valid carry-forward + adjustment + opening - used; requestable = available - pending reservations',
    sourceRecordIds: input.sourceRecordIds ?? {},
    components: {
      entitlementDays: input.entitlementDays,
      accruedDays: input.accruedDays ?? 0,
      openingBalanceDays: input.openingBalanceDays ?? 0,
      carryForwardDays: input.carryForwardDays ?? 0,
      adjustmentDays: input.adjustmentDays,
      carryForwardConsumedDays: input.carryForwardConsumedDays ?? 0,
      usedDays: input.usedDays ?? 0,
      pendingDays: input.pendingDays ?? 0,
    },
    calculation,
  };
}
