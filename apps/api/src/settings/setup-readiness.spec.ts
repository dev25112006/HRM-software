import { buildSetupReadiness, setupStepCount, type SetupReadinessSnapshot } from './setup-readiness';

const ready: SetupReadinessSnapshot = {
  organizationProfileComplete: true,
  activeDepartments: 1,
  designationUsageCount: 0,
  employeesWithActiveDesignation: 0,
  activeEmployees: 2,
  attendanceConfigured: true,
  leavePoliciesConfigured: true,
  payrollEntitled: false,
  payrollConfigured: false,
  activeMemberships: 2,
  activeMembershipsWithPermissionedOrganizationRole: 2,
  permissionedOrganizationRoles: 2,
};

describe('setup readiness', () => {
  it('computes completion from the centralized applicable criteria', () => {
    const result = buildSetupReadiness(ready);
    expect(result).toMatchObject({ completionPercent: 100, complete: true, currentStep: 8 });
    expect(result.items).toHaveLength(setupStepCount());
    expect(result.items[2]).toMatchObject({ required: false, complete: true });
    expect(result.items[6]).toMatchObject({ required: false, complete: true });
  });

  it('keeps incomplete configured designations and entitled payroll visible in progress', () => {
    const result = buildSetupReadiness({ ...ready, designationUsageCount: 1, employeesWithActiveDesignation: 0, payrollEntitled: true });
    expect(result).toMatchObject({ completionPercent: 75, complete: false, currentStep: 3 });
    expect(result.items[2]).toMatchObject({ required: true, complete: false });
    expect(result.items[6]).toMatchObject({ required: true, complete: false });
  });

  it('requires every active member to have an organization role with permission grants', () => {
    const missingRole = buildSetupReadiness({ ...ready, activeMembershipsWithPermissionedOrganizationRole: 1 });
    const missingPermission = buildSetupReadiness({ ...ready, permissionedOrganizationRoles: 0 });
    expect(missingRole.items[7]?.complete).toBe(false);
    expect(missingPermission.items[7]?.complete).toBe(false);
  });

  it('ignores skipped steps when calculating setup readiness and clamps legacy navigation state', () => {
    const result = buildSetupReadiness({ ...ready, activeDepartments: 0 }, { currentStep: 10, skippedSteps: [2, 2, 99], reviewedSteps: [4] });
    expect(result).toMatchObject({ completionPercent: 88, currentStep: 2, skippedSteps: [2], reviewedSteps: [4] });
    expect(result.completedSteps).not.toContain(2);
  });
});
