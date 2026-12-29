import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { getConfiguredEmployeeLimit, getConfiguredUserLimit, getPerUserMonthlyFeeMinor } from './subscription-billing';

export const ENTERPRISE_MONTHLY_PRICE_MINOR = 899_900;
export const ENTERPRISE_YEARLY_PRICE_MINOR = 9_898_900;

const SUPPORTED_ENTITLEMENT_KEYS = new Set([
  'maxUsers', 'maxEmployees', 'employeeLimit', 'maxDepartments', 'maxStorageMb', 'maxDocumentsPerEmployee',
  'perUserMonthlyFeeMinor', 'modules', 'attendanceLocationRequired', 'attendanceImageCapture',
  'minimumBillableEmployees', 'includedEmployees', 'discountBasisPoints', 'creditMinor', 'taxRateBasisPoints', 'taxMode',
  'advancedLeaveManagement', 'advancedDocuments', 'detailedPayslips', 'aiChatbot',
  'assetManagement', 'employeeHelpdesk', 'trainingDevelopment', 'advancedAnalytics',
]);

export const PLAN_MODULES = [
  { key: 'dashboard', label: 'Dashboard', aliases: [], routes: ['/dashboard'] },
  { key: 'employees', label: 'Employee management', aliases: ['employee-management'], routes: ['/employees'] },
  { key: 'onboarding-offboarding', label: 'Onboarding & offboarding', aliases: ['employee-lifecycle', 'lifecycle'], routes: ['/lifecycle'] },
  { key: 'employee-engagement', label: 'Employee engagement', aliases: ['engagement'], routes: ['/engagement'] },
  { key: 'attendance', label: 'Attendance', aliases: [], routes: ['/attendance'] },
  { key: 'leave', label: 'Leave management', aliases: ['leave-basic'], routes: ['/leave', '/holidays'] },
  { key: 'recruitment', label: 'Recruitment', aliases: [], routes: ['/recruitment'] },
  { key: 'payroll', label: 'Payroll', aliases: ['payroll-basic'], routes: ['/payroll'] },
  { key: 'vendors', label: 'Vendor management', aliases: [], routes: ['/vendors'] },
  { key: 'projects', label: 'Projects and tasks', aliases: [], routes: ['/projects'] },
  { key: 'policy-compliance', label: 'Company policies and compliance', aliases: [], routes: ['/policies'] },
  { key: 'reports', label: 'Reports', aliases: [], routes: ['/reports'] },
  { key: 'advanced-analytics', label: 'Advanced reports & analytics', aliases: [], routes: [] },
  { key: 'ai-reporting', label: 'AI employee chatbot', aliases: [], routes: ['/ai'] },
  { key: 'asset-management', label: 'Asset management', aliases: [], routes: ['/assets'] },
  { key: 'employee-helpdesk', label: 'Employee helpdesk', aliases: [], routes: ['/helpdesk'] },
  { key: 'training-development', label: 'Training and development', aliases: [], routes: ['/training'] },
  { key: 'documents', label: 'Documents management', aliases: [], routes: ['/documents'] },
  { key: 'settings', label: 'Settings', aliases: [], routes: ['/settings'] },
] as const;

const PLAN_MODULE_KEYS: Set<string> = new Set(PLAN_MODULES.flatMap(({ key, aliases }) => [key, ...aliases]));

export function planModuleOptions() {
  return PLAN_MODULES.flatMap(({ key, label, aliases }) => [
    { key, label },
    ...aliases.map((alias) => ({ key: alias, label: `${label} (legacy key)` })),
  ]);
}

export function validatePlanEntitlements(value: unknown): Prisma.InputJsonValue {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new BadRequestException('PLAN_ENTITLEMENTS_MUST_BE_AN_OBJECT');
  const entitlements = value as Record<string, unknown>;
  if (entitlements.attendanceLocationRequired !== undefined && typeof entitlements.attendanceLocationRequired !== 'boolean') throw new BadRequestException('INVALID_PLAN_ENTITLEMENT:attendanceLocationRequired:expected_boolean');
  for (const key of ['attendanceImageCapture', 'advancedLeaveManagement', 'advancedDocuments', 'detailedPayslips', 'aiChatbot', 'assetManagement', 'employeeHelpdesk', 'trainingDevelopment', 'advancedAnalytics']) {
    if (entitlements[key] !== undefined && typeof entitlements[key] !== 'boolean') throw new BadRequestException(`INVALID_PLAN_ENTITLEMENT:${key}:expected_boolean`);
  }
  for (const key of Object.keys(entitlements)) {
    if (!SUPPORTED_ENTITLEMENT_KEYS.has(key)) throw new BadRequestException(`UNSUPPORTED_PLAN_ENTITLEMENT:${key}`);
  }
  for (const key of ['maxUsers', 'maxEmployees', 'employeeLimit', 'maxDepartments', 'maxStorageMb', 'maxDocumentsPerEmployee', 'perUserMonthlyFeeMinor']) {
    const limit = entitlements[key];
    if (limit !== undefined && limit !== null && (typeof limit !== 'number' || !Number.isSafeInteger(limit) || limit < 0)) {
      throw new BadRequestException(`INVALID_PLAN_ENTITLEMENT:${key}:expected_non_negative_safe_integer`);
    }
  }
  for (const key of ['minimumBillableEmployees', 'includedEmployees', 'creditMinor', 'taxRateBasisPoints']) {
    const amount = entitlements[key];
    if (amount !== undefined && amount !== null && (typeof amount !== 'number' || !Number.isSafeInteger(amount) || amount < 0 || (key === 'taxRateBasisPoints' && amount > 1_000_000))) {
      throw new BadRequestException(`INVALID_PLAN_ENTITLEMENT:${key}:expected_non_negative_safe_integer`);
    }
  }
  if (entitlements.discountBasisPoints !== undefined && entitlements.discountBasisPoints !== null &&
    (typeof entitlements.discountBasisPoints !== 'number' || !Number.isSafeInteger(entitlements.discountBasisPoints) || entitlements.discountBasisPoints < 0 || entitlements.discountBasisPoints > 10_000)) {
    throw new BadRequestException('INVALID_PLAN_ENTITLEMENT:discountBasisPoints:expected_integer_between_0_and_10000');
  }
  if (entitlements.taxMode !== undefined && entitlements.taxMode !== 'INCLUSIVE' && entitlements.taxMode !== 'EXCLUSIVE') {
    throw new BadRequestException('INVALID_PLAN_ENTITLEMENT:taxMode:expected_INCLUSIVE_or_EXCLUSIVE');
  }
  if (entitlements.modules !== undefined) {
    if (!Array.isArray(entitlements.modules) || !entitlements.modules.every((item) => typeof item === 'string' && item.trim().length > 0)) {
      throw new BadRequestException('INVALID_PLAN_ENTITLEMENT:modules:expected_array_of_module_key_strings');
    }
    const modules = [...new Set(entitlements.modules.map((item) => (item as string).trim()))];
    const unsupported = modules.find((module) => !PLAN_MODULE_KEYS.has(module as string));
    if (unsupported) {
      throw new BadRequestException(`INVALID_PLAN_ENTITLEMENT:modules:unsupported_key:${unsupported}`);
    }
    entitlements.modules = modules;
  }
  return entitlements as Prisma.InputJsonValue;
}

export function assertSellablePlan(entitlements: unknown, activePriceCount: number) {
  const normalized = validatePlanEntitlements(entitlements);
  if (activePriceCount < 1) throw new BadRequestException('AN_ACTIVE_MONTHLY_PRICE_IS_REQUIRED_BEFORE_ACTIVATING_A_PLAN');
  const configured = normalized as Record<string, unknown>;
  const userLimit = getConfiguredUserLimit(configured);
  if (userLimit === null || userLimit < 1) throw new BadRequestException('A_POSITIVE_MAXIMUM_REGISTERED_USER_LIMIT_IS_REQUIRED_BEFORE_ACTIVATING_A_PLAN');
  const employeeLimit = getConfiguredEmployeeLimit(configured);
  if (employeeLimit === null || employeeLimit < 1) throw new BadRequestException('A_POSITIVE_MAXIMUM_EMPLOYEE_LIMIT_IS_REQUIRED_BEFORE_ACTIVATING_A_PLAN');
  if (getPerUserMonthlyFeeMinor(configured) < 0 || !Number.isSafeInteger(configured.perUserMonthlyFeeMinor)) throw new BadRequestException('A_PER_USER_MONTHLY_FEE_IS_REQUIRED_BEFORE_ACTIVATING_A_PLAN');
  const modules = configured.modules;
  if (!Array.isArray(modules) || modules.length === 0) throw new BadRequestException('CONFIGURE_SUPPORTED_MODULE_ENTITLEMENTS_BEFORE_ACTIVATING_A_PLAN');
}
