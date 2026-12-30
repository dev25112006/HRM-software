import { BadRequestException } from '@nestjs/common';
import { assertSellablePlan, planModuleOptions, validatePlanEntitlements } from './plan-configuration';

describe('plan entitlement configuration', () => {
  it('accepts the object format with integer limits and supported module key arrays', () => {
    expect(validatePlanEntitlements({
      maxEmployees: 25,
      maxStorageMb: 2500,
      modules: ['employees', 'attendance', 'leave'],
    })).toEqual({ maxEmployees: 25, maxStorageMb: 2500, minimumBillableEmployees: 10, modules: ['employees', 'attendance', 'leave'] });
  });

  it('normalizes whitespace and removes duplicate module keys', () => {
    expect(validatePlanEntitlements({ modules: [' attendance ', 'attendance', 'leave-basic'] })).toEqual({ minimumBillableEmployees: 10, modules: ['attendance', 'leave-basic'] });
  });

  it('rejects an object-shaped module permission value with a clear validation code', () => {
    expect(() => validatePlanEntitlements({ modules: { attendance: true } })).toThrow('INVALID_PLAN_ENTITLEMENT:modules:expected_array_of_module_key_strings');
  });

  it('rejects module keys that subscription enforcement does not recognize', () => {
    expect(() => validatePlanEntitlements({ modules: ['timesheets'] })).toThrow('INVALID_PLAN_ENTITLEMENT:modules:unsupported_key:timesheets');
  });

  it('rejects non-integer and negative employee or storage limits', () => {
    for (const entitlements of [{ maxEmployees: 25.5 }, { maxEmployees: -1 }, { maxStorageMb: '2500' }, { maxDepartments: 5.5 }, { maxDepartments: -1 }]) {
      expect(() => validatePlanEntitlements(entitlements)).toThrow(BadRequestException);
    }
  });

  it('validates document caps, capability switches, and newly supported Enterprise modules', () => {
    expect(validatePlanEntitlements({ maxDocumentsPerEmployee: 2, attendanceImageCapture: true, advancedDocuments: true, modules: ['asset-management', 'employee-helpdesk', 'training-development'] })).toEqual({ maxDocumentsPerEmployee: 2, attendanceImageCapture: true, advancedDocuments: true, minimumBillableEmployees: 10, modules: ['asset-management', 'employee-helpdesk', 'training-development'] });
    expect(() => validatePlanEntitlements({ maxDocumentsPerEmployee: 2.5 })).toThrow(BadRequestException);
    expect(() => validatePlanEntitlements({ detailedPayslips: 'yes' })).toThrow('INVALID_PLAN_ENTITLEMENT:detailedPayslips:expected_boolean');
  });

  it('validates explicit billing rules and tax mode configuration', () => {
    expect(validatePlanEntitlements({ minimumBillableEmployees: 10, includedEmployees: 2, discountBasisPoints: 1250, creditMinor: 500, taxRateBasisPoints: 1800, taxMode: 'INCLUSIVE' })).toEqual({ minimumBillableEmployees: 10, includedEmployees: 2, discountBasisPoints: 1250, creditMinor: 500, taxRateBasisPoints: 1800, taxMode: 'INCLUSIVE' });
    expect(validatePlanEntitlements({ taxByCurrency: { INR: { taxRateBasisPoints: 1800, taxMode: 'INCLUSIVE' }, USD: { taxRateBasisPoints: 0, taxMode: 'EXCLUSIVE' } } })).toEqual({ minimumBillableEmployees: 10, taxByCurrency: { INR: { taxRateBasisPoints: 1800, taxMode: 'INCLUSIVE' }, USD: { taxRateBasisPoints: 0, taxMode: 'EXCLUSIVE' } } });
    for (const invalid of [{ discountBasisPoints: 10001 }, { taxRateBasisPoints: -1 }, { minimumBillableEmployees: -1 }, { minimumBillableEmployees: 1.5 }, { minimumBillableEmployees: 9 }, { minimumBillableEmployees: '10' }, { taxMode: 'UNKNOWN' }]) {
      expect(() => validatePlanEntitlements(invalid)).toThrow(BadRequestException);
    }
    for (const invalid of [{ taxByCurrency: [] }, { taxByCurrency: { EUR: { taxRateBasisPoints: 500 } } }, { taxByCurrency: { USD: { taxRateBasisPoints: 1.5 } } }]) {
      expect(() => validatePlanEntitlements(invalid)).toThrow(BadRequestException);
    }
    expect(() => validatePlanEntitlements({ minimumBillableEmployees: 9 })).toThrow('INVALID_PLAN_ENTITLEMENT:minimumBillableEmployees:must_be_at_least_10');
  });

  it('validates the persisted plan sales gate and administration metadata', () => {
    expect(validatePlanEntitlements({ salesEnabled: false, planCategory: 'SUBSCRIPTION', supportLevel: 'PRIORITY', displayOrder: 2, effectiveDate: '2026-12-20' })).toEqual({ minimumBillableEmployees: 10, salesEnabled: false, planCategory: 'SUBSCRIPTION', supportLevel: 'PRIORITY', displayOrder: 2, effectiveDate: '2026-12-20' });
    expect(() => validatePlanEntitlements({ salesEnabled: 'yes' })).toThrow('INVALID_PLAN_ENTITLEMENT:salesEnabled:expected_boolean');
    expect(() => validatePlanEntitlements({ displayOrder: -1 })).toThrow('INVALID_PLAN_ENTITLEMENT:displayOrder:expected_non_negative_safe_integer');
  });

  it('requires an active base price, user and employee caps, and modules before plan activation', () => {
    const valid = { maxUsers: 10, maxEmployees: 10, modules: ['employees'] };
    expect(() => assertSellablePlan({ ...valid, modules: [] }, 1)).toThrow('CONFIGURE_SUPPORTED_MODULE_ENTITLEMENTS_BEFORE_ACTIVATING_A_PLAN');
    expect(() => assertSellablePlan(valid, 0)).toThrow('AN_ACTIVE_BASE_PRICE_IS_REQUIRED_BEFORE_ACTIVATING_A_PLAN');
    expect(() => assertSellablePlan({ modules: ['employees'] }, 1)).toThrow('A_POSITIVE_MAXIMUM_REGISTERED_USER_LIMIT_IS_REQUIRED_BEFORE_ACTIVATING_A_PLAN');
    expect(() => assertSellablePlan(valid, 1)).not.toThrow();
    expect(() => assertSellablePlan({ ...valid, maxEmployees: 9 }, 1)).toThrow('EMPLOYEE_LIMIT_CANNOT_BE_BELOW_MINIMUM_BILLABLE_EMPLOYEES');
  });

  it('serves UI module choices from the enforced plan module catalog', () => {
    expect(planModuleOptions().map(({ key }) => key)).toContain('employees');
    expect(planModuleOptions().map(({ key }) => key)).toContain('leave-basic');
    expect(planModuleOptions().map(({ key }) => key)).toContain('projects');
  });
});
