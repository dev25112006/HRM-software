import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { getConfiguredEmployeeLimit, getConfiguredUserLimit } from './subscription-billing';

export const ENTERPRISE_MONTHLY_PRICE_MINOR = 899_900;
export const ENTERPRISE_YEARLY_PRICE_MINOR = 9_898_900;

const SUPPORTED_ENTITLEMENT_KEYS = new Set([
  'maxUsers', 'maxEmployees', 'employeeLimit', 'maxDepartments', 'maxStorageMb', 'maxDocumentsPerEmployee',
  'perUserMonthlyFeeMinor', 'modules', 'attendanceLocationRequired', 'attendanceImageCapture',
  'minimumBillableEmployees', 'includedEmployees', 'discountBasisPoints', 'creditMinor', 'taxRateBasisPoints', 'taxMode', 'taxByCurrency',
  'salesEnabled', 'planCategory', 'supportLevel', 'displayOrder', 'effectiveDate',
  'advancedLeaveManagement', 'advancedDocuments', 'detailedPayslips', 'aiChatbot',
  'assetManagement', 'employeeHelpdesk', 'trainingDevelopment', 'advancedAnalytics',
  'shiftManagement', 'announcements', 'basicReports', 'statutoryPayroll', 'attritionRisk',
  'attendanceAnomalyReports', 'payrollInsights', 'hrSummaries', 'customRoles', 'apiAccess', 'webhooks',
]);

export const PLAN_MODULES = [
  { key: 'dashboard', label: 'Dashboard', aliases: [], routes: ['/dashboard'] },
  { key: 'employees', label: 'Employee management', aliases: ['employee-management'], routes: ['/employees'] },
  { key: 'onboarding-offboarding', label: 'Onboarding & offboarding', aliases: ['employee-lifecycle', 'lifecycle'], routes: ['/lifecycle'] },
  { key: 'employee-engagement', label: 'Employee engagement', aliases: ['engagement'], routes: ['/engagement'] },
  { key: 'shifts', label: 'Shifts', aliases: [], routes: ['/attendance/shifts'] },
  { key: 'attendance', label: 'Attendance', aliases: [], routes: ['/attendance'] },
  { key: 'announcements', label: 'Announcements', aliases: [], routes: ['/announcements'] },
  { key: 'leave', label: 'Leave management', aliases: ['leave-basic'], routes: ['/leave', '/holidays'] },
  { key: 'recruitment', label: 'Recruitment', aliases: [], routes: ['/recruitment'] },
  { key: 'payroll', label: 'Payroll', aliases: ['payroll-basic'], routes: ['/payroll'] },
  { key: 'vendors', label: 'Vendor management', aliases: [], routes: ['/vendors'] },
  { key: 'projects', label: 'Projects and tasks', aliases: [], routes: ['/projects'] },
  { key: 'policy-compliance', label: 'Company policies and compliance', aliases: [], routes: ['/policies'] },
  { key: 'custom-roles', label: 'Custom roles', aliases: [], routes: ['/settings/roles'] },
  { key: 'api', label: 'API access', aliases: [], routes: ['/api/v1/integrations'] },
  { key: 'webhooks', label: 'Webhooks', aliases: [], routes: ['/api/v1/webhooks'] },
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
  if (entitlements.minimumBillableEmployees === undefined || entitlements.minimumBillableEmployees === null) {
    entitlements.minimumBillableEmployees = 10;
  }
  if (entitlements.attendanceLocationRequired !== undefined && typeof entitlements.attendanceLocationRequired !== 'boolean') throw new BadRequestException('INVALID_PLAN_ENTITLEMENT:attendanceLocationRequired:expected_boolean');
  for (const key of ['attendanceImageCapture', 'advancedLeaveManagement', 'advancedDocuments', 'detailedPayslips', 'aiChatbot', 'assetManagement', 'employeeHelpdesk', 'trainingDevelopment', 'advancedAnalytics', 'shiftManagement', 'announcements', 'basicReports', 'statutoryPayroll', 'attritionRisk', 'attendanceAnomalyReports', 'payrollInsights', 'hrSummaries', 'customRoles', 'apiAccess', 'webhooks']) {
    if (entitlements[key] !== undefined && typeof entitlements[key] !== 'boolean') throw new BadRequestException(`INVALID_PLAN_ENTITLEMENT:${key}:expected_boolean`);
  }
  if (entitlements.salesEnabled !== undefined && typeof entitlements.salesEnabled !== 'boolean') throw new BadRequestException('INVALID_PLAN_ENTITLEMENT:salesEnabled:expected_boolean');
  for (const key of ['planCategory', 'supportLevel', 'effectiveDate']) {
    if (entitlements[key] !== undefined && (typeof entitlements[key] !== 'string' || !(entitlements[key] as string).trim())) throw new BadRequestException(`INVALID_PLAN_ENTITLEMENT:${key}:expected_non_empty_string`);
  }
  if (entitlements.displayOrder !== undefined && (typeof entitlements.displayOrder !== 'number' || !Number.isSafeInteger(entitlements.displayOrder) || entitlements.displayOrder < 0)) throw new BadRequestException('INVALID_PLAN_ENTITLEMENT:displayOrder:expected_non_negative_safe_integer');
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
    if (key === 'minimumBillableEmployees' && amount !== undefined && amount !== null && amount < 10) {
      throw new BadRequestException('INVALID_PLAN_ENTITLEMENT:minimumBillableEmployees:must_be_at_least_10');
    }
  }
  if (entitlements.discountBasisPoints !== undefined && entitlements.discountBasisPoints !== null &&
    (typeof entitlements.discountBasisPoints !== 'number' || !Number.isSafeInteger(entitlements.discountBasisPoints) || entitlements.discountBasisPoints < 0 || entitlements.discountBasisPoints > 10_000)) {
    throw new BadRequestException('INVALID_PLAN_ENTITLEMENT:discountBasisPoints:expected_integer_between_0_and_10000');
  }
  if (entitlements.taxMode !== undefined && entitlements.taxMode !== 'INCLUSIVE' && entitlements.taxMode !== 'EXCLUSIVE') {
    throw new BadRequestException('INVALID_PLAN_ENTITLEMENT:taxMode:expected_INCLUSIVE_or_EXCLUSIVE');
  }
  if (entitlements.taxByCurrency !== undefined) {
    if (!entitlements.taxByCurrency || typeof entitlements.taxByCurrency !== 'object' || Array.isArray(entitlements.taxByCurrency)) {
      throw new BadRequestException('INVALID_PLAN_ENTITLEMENT:taxByCurrency:expected_currency_object');
    }
    const taxByCurrency = entitlements.taxByCurrency as Record<string, unknown>;
    for (const [currency, config] of Object.entries(taxByCurrency)) {
      if (!['INR', 'USD', 'AED', 'SAR'].includes(currency) || !config || typeof config !== 'object' || Array.isArray(config)) {
        throw new BadRequestException(`INVALID_PLAN_ENTITLEMENT:taxByCurrency:${currency}:invalid_configuration`);
      }
      const tax = config as Record<string, unknown>;
      if (tax.taxRateBasisPoints !== undefined && tax.taxRateBasisPoints !== null &&
        (typeof tax.taxRateBasisPoints !== 'number' || !Number.isSafeInteger(tax.taxRateBasisPoints) || tax.taxRateBasisPoints < 0 || tax.taxRateBasisPoints > 1_000_000)) {
        throw new BadRequestException(`INVALID_PLAN_ENTITLEMENT:taxByCurrency:${currency}:invalid_rate`);
      }
      if (tax.taxMode !== undefined && tax.taxMode !== 'INCLUSIVE' && tax.taxMode !== 'EXCLUSIVE') {
        throw new BadRequestException(`INVALID_PLAN_ENTITLEMENT:taxByCurrency:${currency}:invalid_mode`);
      }
      if (Object.keys(tax).some((key) => key !== 'taxRateBasisPoints' && key !== 'taxMode')) {
        throw new BadRequestException(`INVALID_PLAN_ENTITLEMENT:taxByCurrency:${currency}:unsupported_configuration`);
      }
    }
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
  if (activePriceCount < 1) throw new BadRequestException('AN_ACTIVE_BASE_PRICE_IS_REQUIRED_BEFORE_ACTIVATING_A_PLAN');
  const configured = normalized as Record<string, unknown>;
  const userLimit = getConfiguredUserLimit(configured);
  if (userLimit === null || userLimit < 1) throw new BadRequestException('A_POSITIVE_MAXIMUM_REGISTERED_USER_LIMIT_IS_REQUIRED_BEFORE_ACTIVATING_A_PLAN');
  const employeeLimit = getConfiguredEmployeeLimit(configured);
  if (employeeLimit === null || employeeLimit < 1) throw new BadRequestException('A_POSITIVE_MAXIMUM_EMPLOYEE_LIMIT_IS_REQUIRED_BEFORE_ACTIVATING_A_PLAN');
  const minimumBillableEmployees = typeof configured.minimumBillableEmployees === 'number' ? configured.minimumBillableEmployees : 10;
  if (employeeLimit < minimumBillableEmployees) throw new BadRequestException('EMPLOYEE_LIMIT_CANNOT_BE_BELOW_MINIMUM_BILLABLE_EMPLOYEES');
  const modules = configured.modules;
  if (!Array.isArray(modules) || modules.length === 0) throw new BadRequestException('CONFIGURE_SUPPORTED_MODULE_ENTITLEMENTS_BEFORE_ACTIVATING_A_PLAN');
}
