import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { getSubscriptionLifecycle } from './subscription-lifecycle';
import { PLAN_MODULES } from '../platform/plan-configuration';
import { isPlan2SalesEnabled } from '../commerce/approved-pricing';

const RESTRICTED_MODULES = new Set([
  'payroll', 'recruitment', 'training-development', 'asset-management', 'vendors', 'projects',
  'policy-compliance', 'advanced-analytics', 'ai-reporting',
]);
const PLAN_ONE_INCLUDED_MODULES = new Set([
  'dashboard', 'employees', 'attendance', 'leave', 'onboarding-offboarding',
  'employee-engagement', 'documents', 'employee-helpdesk', 'reports',
]);

@Injectable()
export class SubscriptionAccessGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest();
    const organizationId = request.user?.orgId as string | null | undefined;
    if (!organizationId) return true;

    const path = String(request.path ?? '');
    const module = PLAN_MODULES.find(({ routes }) => routes.some((prefix) => path === prefix || path.startsWith(`${prefix}/`)));
    const coreAttendanceRoutes = new Set([
      '/attendance/check-in',
      '/attendance/check-out',
      '/attendance/me',
      '/attendance/my/history',
      '/attendance/requirements',
      '/attendance/break/start',
      '/attendance/break/resume',
    ]);
    const coreAttendanceRoute = coreAttendanceRoutes.has(path);
    const enterpriseOnly = module?.key === 'policy-compliance';
    const billingRoutes = [
      '/subscriptions/current', '/subscriptions/plans', '/subscriptions/history', '/subscriptions/payments', '/subscriptions/checkout',
      '/api/v1/subscriptions/checkout',
    ];
    if (billingRoutes.some((route) => path === route || path.endsWith(route))) return true;

    const subscription = await this.prisma.tenantSubscription.findUnique({
      where: { organizationId },
      include: { plan: { select: { key: true, entitlements: true } } },
    });
    // Keep legacy tenants without subscription rows accessible for existing
    // modules. Enterprise-only modules always require a concrete entitlement.
    if (!subscription) {
      if (enterpriseOnly) throw new ForbiddenException({ code: 'PLAN_FEATURE_UNAVAILABLE', feature: module?.key, message: `${module?.key} requires an Enterprise subscription.` });
      return true;
    }

    const lifecycle = getSubscriptionLifecycle(subscription);
    if (lifecycle.accessRestricted) {
      throw new ForbiddenException({ code: 'SUBSCRIPTION_RESTRICTED', status: lifecycle.effectiveStatus, renewalRequired: lifecycle.renewalRequired, intentionallyPaused: lifecycle.intentionallyPaused, message: 'This organization subscription does not currently allow workspace access.' });
    }

    const planKey = subscription.plan?.key?.toLowerCase();
    const planOne = planKey ? ['professional', 'essential'].includes(planKey) : false;
    if (module?.key === 'policy-compliance' && planKey !== 'enterprise') {
      throw new ForbiddenException({ code: 'PLAN_FEATURE_UNAVAILABLE', feature: module.key, message: 'Company Policies & Compliance requires an Enterprise subscription.' });
    }

    const reportFeatureByPath: Record<string, string> = {
      '/reports/payroll': 'payroll', '/reports/recruitment': 'recruitment',
      '/reports/projects': 'projects', '/reports/assets': 'asset-management',
      '/reports/vendors': 'vendors', '/reports/training': 'training-development',
      '/reports/overview': 'advanced-analytics',
    };
    const requestedRestrictedFeature = module?.key && RESTRICTED_MODULES.has(module.key)
      ? module.key
      : reportFeatureByPath[path];
    const planTwoBlocked = planKey === 'enterprise' && !isPlan2SalesEnabled();
    if (requestedRestrictedFeature && (planOne || planTwoBlocked)) {
      const message = planTwoBlocked
        ? `${requestedRestrictedFeature} is blocked until Plan 2 receives owner clearance.`
        : `${requestedRestrictedFeature} is not included in the Essential plan.`;
      throw new ForbiddenException({ code: 'PLAN_FEATURE_UNAVAILABLE', feature: requestedRestrictedFeature, message });
    }

    const planOneIncluded = planOne && ((module && PLAN_ONE_INCLUDED_MODULES.has(module.key)) ||
      ['/reports/workforce', '/reports/attendance', '/reports/leave', '/reports/documents'].includes(path));
    const featureGroups: string[][] = module && !coreAttendanceRoute && !planOneIncluded ? [[module.key, ...module.aliases]] : [];
    const featureFlagByModule: Record<string, string> = {
      'ai-reporting': 'aiChatbot',
      'asset-management': 'assetManagement',
      'employee-helpdesk': 'employeeHelpdesk',
      'training-development': 'trainingDevelopment',
    };
    if (path.startsWith('/reports/')) {
      featureGroups.push(['reports']);
      if (path === '/reports/overview') featureGroups.push(['advanced-analytics']);
      if (path === '/reports/documents') featureGroups.push(['documents']);
      if (path === '/reports/vendors') featureGroups.push(['vendors']);
      const reportFeature: Record<string, string[]> = {
        projects: ['projects'], assets: ['asset-management'], helpdesk: ['employee-helpdesk'],
        training: ['training-development'], onboarding: ['onboarding-offboarding'],
      };
      const reportRoute = path.startsWith('/reports/') ? path.slice('/reports/'.length) : '';
      if (reportFeature[reportRoute]) featureGroups.push(reportFeature[reportRoute]!);
      if (path === '/reports/export') {
        const section = String(request.query?.section ?? '');
        if (section === 'overview' || section === 'workforce') featureGroups.push(['advanced-analytics']);
        if (section === 'documents') featureGroups.push(['documents']);
        if (section === 'vendors') featureGroups.push(['vendors']);
        if (reportFeature[section]) featureGroups.push(reportFeature[section]!);
      }
    }
    if (featureGroups.length) {
      const catalogValues = subscription.plan.entitlements && typeof subscription.plan.entitlements === 'object' && !Array.isArray(subscription.plan.entitlements)
        ? subscription.plan.entitlements as Record<string, unknown> : {};
      const snapshotValues = subscription.entitlements && typeof subscription.entitlements === 'object' && !Array.isArray(subscription.entitlements)
        ? subscription.entitlements as Record<string, unknown> : {};
      const entitlements = { ...catalogValues, ...snapshotValues };
      const modules = Array.isArray(snapshotValues.modules) ? snapshotValues.modules : catalogValues.modules;
      const featureFlag = module ? featureFlagByModule[module.key] : undefined;
      if (featureFlag) {
        const moduleEnabled = Array.isArray(modules) && modules.every((value) => typeof value === 'string')
          && featureGroups[0]?.some((feature) => modules.includes(feature));
        if (entitlements[featureFlag] !== true && (!moduleEnabled || entitlements[featureFlag] === false)) {
          throw new ForbiddenException({ code: 'PLAN_FEATURE_UNAVAILABLE', feature: module?.key, message: `${module?.key} is not included in the organization plan.` });
        }
      } else if (Array.isArray(modules) && modules.every((value) => typeof value === 'string')) {
        const unavailable = featureGroups.find((group) => !group.some((feature) => modules.includes(feature)));
        if (unavailable) {
          const feature = unavailable[0]!;
          throw new ForbiddenException({ code: 'PLAN_FEATURE_UNAVAILABLE', feature, message: `${feature} is not included in the organization plan.` });
        }
      }
    }
    return true;
  }
}
