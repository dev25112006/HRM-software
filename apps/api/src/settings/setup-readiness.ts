export type SetupReadinessSnapshot = {
  organizationProfileComplete: boolean;
  activeDepartments: number;
  designationUsageCount: number;
  employeesWithActiveDesignation: number;
  activeEmployees: number;
  attendanceConfigured: boolean;
  leavePoliciesConfigured: boolean;
  payrollEntitled: boolean;
  payrollConfigured: boolean;
  activeMemberships: number;
  activeMembershipsWithPermissionedOrganizationRole: number;
  permissionedOrganizationRoles: number;
};

export type StoredSetupProgress = {
  currentStep?: number;
  skippedSteps?: number[];
  reviewedSteps?: number[];
  dismissed?: boolean;
  updatedAt?: string | null;
};

export const SETUP_STEP_COUNT = 8;
export function setupStepCount() { return SETUP_STEP_COUNT; }

export function buildSetupReadiness(snapshot: SetupReadinessSnapshot, stored: StoredSetupProgress = {}) {
  const designationsApplicable = snapshot.designationUsageCount > 0;
  const membershipsHaveRoles = snapshot.activeMemberships > 0
    && snapshot.activeMemberships === snapshot.activeMembershipsWithPermissionedOrganizationRole;
  const complete = [
    snapshot.organizationProfileComplete,
    snapshot.activeDepartments > 0,
    !designationsApplicable || snapshot.employeesWithActiveDesignation === snapshot.designationUsageCount,
    snapshot.activeEmployees > 0,
    snapshot.attendanceConfigured,
    snapshot.leavePoliciesConfigured,
    !snapshot.payrollEntitled || snapshot.payrollConfigured,
    membershipsHaveRoles && snapshot.permissionedOrganizationRoles > 0,
  ];
  const completedSteps = complete.flatMap((isComplete, index) => isComplete ? [index + 1] : []);
  const currentStep = Number.isInteger(stored.currentStep) && stored.currentStep! >= 1 && stored.currentStep! <= setupStepCount()
    ? stored.currentStep! : (complete.findIndex((isComplete) => !isComplete) + 1 || setupStepCount());
  const filterSteps = (steps: number[] | undefined) => Array.isArray(steps)
    ? [...new Set(steps.filter((step) => Number.isInteger(step) && step >= 1 && step <= setupStepCount()))].sort((a, b) => a - b)
    : [];
  const items = [
    { step: 1, title: 'Organization profile', required: true, complete: complete[0]!, href: '/settings#business-settings', missing: complete[0] ? [] : ['Organization name, address, country, timezone and currency'] },
    { step: 2, title: 'Departments', required: true, complete: complete[1]!, href: '/settings/departments', missing: complete[1] ? [] : ['Add at least one active department'] },
    { step: 3, title: 'Designations', required: designationsApplicable, complete: complete[2]!, href: '/settings/departments', missing: complete[2] ? [] : ['Assign active designations to employees that use designations'] },
    { step: 4, title: 'Employees', required: true, complete: complete[3]!, href: '/employees', missing: complete[3] ? [] : ['Add at least one employee profile'] },
    { step: 5, title: 'Attendance configuration', required: true, complete: complete[4]!, href: '/attendance/shifts', missing: complete[4] ? [] : ['Configure organization workdays or an active shift with workdays'] },
    { step: 6, title: 'Leave policies', required: true, complete: complete[5]!, href: '/leave/types', missing: complete[5] ? [] : ['Add an effective leave policy for an active leave type'] },
    { step: 7, title: 'Payroll configuration', required: snapshot.payrollEntitled, complete: complete[6]!, href: '/payroll', missing: complete[6] ? [] : ['Create an active salary structure'] },
    { step: 8, title: 'Roles and permissions', required: true, complete: complete[7]!, href: '/settings/roles', missing: complete[7] ? [] : ['Assign organization roles and permission grants to active members'] },
  ];
  const allComplete = complete.every(Boolean);
  return {
    currentStep: allComplete ? setupStepCount() : currentStep,
    completedSteps,
    skippedSteps: filterSteps(stored.skippedSteps),
    reviewedSteps: filterSteps(stored.reviewedSteps),
    dismissed: stored.dismissed === true,
    completionPercent: Math.round(completedSteps.length / setupStepCount() * 100),
    complete: allComplete,
    updatedAt: typeof stored.updatedAt === 'string' ? stored.updatedAt : null,
    items,
  };
}
