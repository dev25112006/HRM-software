const routePermissions: ReadonlyArray<{ prefix: string; any: readonly string[] }> = [
  { prefix: '/documents', any: ['platform.documents.view'] },
  { prefix: '/platform/users', any: ['platform.users.view', 'platform.users.manage'] },
  { prefix: '/platform/admin-invitations', any: ['platform.users.manage'] },
  { prefix: '/platform/plans', any: ['platform.tenants.view', 'platform.plans.manage'] },
  { prefix: '/platform/catalogue', any: ['platform.tenants.view', 'platform.plans.manage'] },
  { prefix: '/platform/documents', any: ['platform.documents.view'] },
  { prefix: '/platform/settings', any: ['platform.tenants.manage'] },
  { prefix: '/platform', any: ['platform.tenants.view'] },
  { prefix: '/reports/platform', any: ['platform.tenants.view'] },
];

/** Client-side page gate; platform APIs independently enforce persisted grants. */
export function canOpenPlatformRoute(pathname: string, permissions: readonly string[]): boolean {
  const route = routePermissions.find(({ prefix }) => pathname === prefix || pathname.startsWith(`${prefix}/`));
  return Boolean(route && route.any.some((permission) => permissions.includes(permission)));
}
