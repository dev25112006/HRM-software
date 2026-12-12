const LIFECYCLE_MODULE_KEYS = new Set([
  'employee-lifecycle',
  'onboarding-offboarding',
  'lifecycle',
]);

export type SubscriptionEntitlementResponse = {
  subscription?: {
    id?: string;
    status?: string;
    accessRestricted?: boolean;
    intentionallyPaused?: boolean;
    plan?: { key?: string; name?: string };
    entitlements?: { modules?: unknown };
  } | null;
};

export function hasAccessibleEnterpriseEngagement(
  response: SubscriptionEntitlementResponse,
): boolean {
  const subscription = response.subscription;
  if (
    !subscription ||
    !['ACTIVE', 'TRIAL'].includes(subscription.status ?? '') ||
    subscription.accessRestricted !== false ||
    subscription.intentionallyPaused === true
  ) {
    return false;
  }

  const planKey = subscription.plan?.key?.trim().toLowerCase();
  const planName = subscription.plan?.name?.trim().toLowerCase();
  if (planKey !== 'enterprise' && planName !== 'enterprise') return false;
  const modules = moduleSet(subscription.entitlements?.modules);
  return modules.has('employee-engagement') || modules.has('engagement');
}

function moduleSet(modules: unknown): Set<string> {
  return new Set(
    Array.isArray(modules)
      ? modules.filter((module): module is string => typeof module === 'string')
      : [],
  );
}

export function hasVerifiedEnterpriseLifecycleEntitlement(
  response: SubscriptionEntitlementResponse,
  fallbackModules: string[] | null | undefined,
): boolean {
  const subscription = response.subscription;
  if (
    !subscription ||
    !['ACTIVE', 'TRIAL'].includes(subscription.status ?? '') ||
    subscription.accessRestricted !== false ||
    subscription.intentionallyPaused === true
  ) {
    return false;
  }

  const planKey = subscription.plan?.key?.trim().toLowerCase();
  const planName = subscription.plan?.name?.trim().toLowerCase();
  if (planKey !== 'enterprise' && planName !== 'enterprise') return false;

  const modules = moduleSet(subscription.entitlements?.modules);
  const entitledModules = modules.size ? modules : moduleSet(fallbackModules);
  return (
    [...entitledModules].some((module) => LIFECYCLE_MODULE_KEYS.has(module))
  );
}
