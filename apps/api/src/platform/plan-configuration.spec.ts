import { BadRequestException } from '@nestjs/common';
import { assertSellablePlan, planModuleOptions, validatePlanEntitlements } from './plan-configuration';

describe('plan entitlement configuration', () => {
  it('accepts the object format with integer limits and supported module key arrays', () => {
    expect(validatePlanEntitlements({
      maxEmployees: 25,
      maxStorageMb: 2500,
      modules: ['employees', 'attendance', 'leave'],
    })).toEqual({ maxEmployees: 25, maxStorageMb: 2500, modules: ['employees', 'attendance', 'leave'] });
  });

  it('normalizes whitespace and removes duplicate module keys', () => {
    expect(validatePlanEntitlements({ modules: [' attendance ', 'attendance', 'leave-basic'] })).toEqual({ modules: ['attendance', 'leave-basic'] });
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
    expect(validatePlanEntitlements({ maxDocumentsPerEmployee: 2, attendanceImageCapture: true, advancedDocuments: true, modules: ['asset-management', 'employee-helpdesk', 'training-development'] })).toEqual({ maxDocumentsPerEmployee: 2, attendanceImageCapture: true, advancedDocuments: true, modules: ['asset-management', 'employee-helpdesk', 'training-development'] });
    expect(() => validatePlanEntitlements({ maxDocumentsPerEmployee: 2.5 })).toThrow(BadRequestException);
    expect(() => validatePlanEntitlements({ detailedPayslips: 'yes' })).toThrow('INVALID_PLAN_ENTITLEMENT:detailedPayslips:expected_boolean');
  });

  it('requires a monthly price, user cap, per-user fee, and module before plan activation', () => {
    const valid = { maxUsers: 10, perUserMonthlyFeeMinor: 4500, modules: ['employees'] };
    expect(() => assertSellablePlan({ ...valid, modules: [] }, 1)).toThrow('CONFIGURE_SUPPORTED_MODULE_ENTITLEMENTS_BEFORE_ACTIVATING_A_PLAN');
    expect(() => assertSellablePlan(valid, 0)).toThrow('AN_ACTIVE_MONTHLY_PRICE_IS_REQUIRED_BEFORE_ACTIVATING_A_PLAN');
    expect(() => assertSellablePlan({ modules: ['employees'] }, 1)).toThrow('A_POSITIVE_MAXIMUM_REGISTERED_USER_LIMIT_IS_REQUIRED_BEFORE_ACTIVATING_A_PLAN');
    expect(() => assertSellablePlan(valid, 1)).not.toThrow();
  });

  it('serves UI module choices from the enforced plan module catalog', () => {
    expect(planModuleOptions().map(({ key }) => key)).toContain('employees');
    expect(planModuleOptions().map(({ key }) => key)).toContain('leave-basic');
    expect(planModuleOptions().map(({ key }) => key)).toContain('projects');
  });
});
