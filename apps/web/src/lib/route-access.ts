export type ApplicationRole = 'platform_admin' | 'org_admin' | 'hr_manager' | 'employee' | string | null | undefined;

const hasAny = (permissions: readonly string[], required: readonly string[]) => required.some((permission) => permissions.includes(permission));
const organizationManager = (role: ApplicationRole) => role === 'org_admin' || role === 'hr_manager';

/** Employee creation is an organization-management action, even if a stale or custom grant leaks onto an employee role. */
export function canManageEmployeeRecords(role: ApplicationRole, permissions: readonly string[]): boolean {
  return organizationManager(role) && permissions.includes('employees.create');
}

/** Mirrors page-level access only. API guards and tenant/ownership checks remain authoritative. */
export function canOpenApplicationRoute(pathname: string, role: ApplicationRole, permissions: readonly string[]): boolean {
  if (!role) return false;
  if (pathname.startsWith('/platform/')) return role === 'platform_admin';
  if (pathname === '/dashboard') return role === 'org_admin' || role === 'hr_manager';
  if (pathname === '/hr' || pathname.startsWith('/hr/')) return role === 'org_admin' || role === 'hr_manager';
  if (pathname === '/employee' || pathname.startsWith('/employee/')) return role === 'employee';
  if (/^\/employees\/new\/?$/.test(pathname)) return canManageEmployeeRecords(role, permissions);
  if (/^\/employees\/[^/]+\/edit\/?$/.test(pathname)) return organizationManager(role) && permissions.includes('employees.update');
  if (pathname === '/employees' || pathname.startsWith('/employees/')) return organizationManager(role) && hasAny(permissions, ['employees.view', 'employees.create', 'employees.update', 'employees.deactivate']);
  if (pathname === '/subscription' || pathname.startsWith('/subscription/')) return hasAny(permissions, ['subscriptions.view', 'subscriptions.billing.manage']);
  if (pathname === '/settings') return role !== 'employee' && (role === 'org_admin' || role === 'hr_manager' || hasAny(permissions, ['settings.organization.view', 'settings.hr.manage', 'roles.manage', 'settings.roles.manage']));
  if (pathname === '/profile' || pathname.startsWith('/profile/')) return Boolean(role);

  if (pathname === '/hub' || pathname.startsWith('/hub/') || pathname === '/company' || pathname.startsWith('/company/')) return role === 'org_admin' || hasAny(permissions, ['policies.manage', 'policies.view', 'policies.employee.view', 'policies.acknowledge', 'documents.view', 'documents.self', 'documents.upload', 'platform.documents.view', 'engagement.view', 'engagement.manage']);

  if (pathname === '/attendance/shifts' || pathname.startsWith('/attendance/shifts/')) return hasAny(permissions, ['attendance.manage']);
  if (pathname === '/attendance' || pathname.startsWith('/attendance/')) return hasAny(permissions, ['attendance.view', 'attendance.manage', 'attendance.checkin', 'attendance.checkout']);
  if (pathname === '/leave/approvals' || pathname.startsWith('/leave/approvals/')) return organizationManager(role) && permissions.includes('leave.approve');
  if (pathname === '/leave/types' || pathname.startsWith('/leave/types/')) return role !== 'employee' && hasAny(permissions, ['leave.view', 'leave.manage.types']);
  if (pathname === '/leave/apply' || pathname.startsWith('/leave/apply/')) return ['employee', 'org_admin', 'hr_manager'].includes(role) && permissions.includes('leave.request');
  if (pathname === '/leave/applications' || pathname.startsWith('/leave/applications/')) return hasAny(permissions, ['leave.request', 'leave.view', 'leave.approve']);
  if (pathname === '/leave' || pathname.startsWith('/leave/')) return hasAny(permissions, ['leave.view', 'leave.request', 'leave.approve']);
  if (pathname === '/payroll' || pathname.startsWith('/payroll/')) return role === 'employee' || hasAny(permissions, ['payroll.view', 'payroll.manage.salary']);
  if (pathname === '/documents' || pathname.startsWith('/documents/')) return role === 'platform_admin' ? permissions.includes('platform.documents.view') : hasAny(permissions, ['documents.view', 'documents.self', 'documents.upload']);
  if (pathname === '/assets' || pathname.startsWith('/assets/')) return hasAny(permissions, ['assets.manage', 'assets.self']);
  if (pathname === '/helpdesk' || pathname.startsWith('/helpdesk/')) return hasAny(permissions, ['helpdesk.manage', 'helpdesk.self']);
  if (pathname === '/training' || pathname.startsWith('/training/')) return hasAny(permissions, ['training.manage', 'training.self']);
  if (pathname === '/engagement' || pathname.startsWith('/engagement/')) return hasAny(permissions, ['engagement.view', 'engagement.manage']);
  if (pathname === '/policies' || pathname.startsWith('/policies/')) return hasAny(permissions, ['policies.manage', 'policies.view', 'policies.employee.view', 'policies.acknowledge']);
  if (pathname === '/vendors' || pathname.startsWith('/vendors/')) return hasAny(permissions, ['vendors.view', 'vendors.manage']);
  if (pathname === '/projects' || pathname.startsWith('/projects/')) return hasAny(permissions, ['projects.view', 'projects.manage']);
  if (pathname === '/recruitment' || pathname.startsWith('/recruitment/')) return hasAny(permissions, ['recruitment.view.dashboard', 'recruitment.view.job-openings', 'recruitment.view.candidates', 'recruitment.view.applications', 'recruitment.view.interviews', 'recruitment.view.offers']);
  if (pathname === '/reports' || pathname.startsWith('/reports/')) {
    if (pathname === '/reports/platform') return role === 'platform_admin' && permissions.includes('platform.tenants.view');
    if (role === 'employee') return pathname === '/reports' || pathname === '/reports/personal';
    if (role === 'org_admin') return true;
    const section = pathname.slice('/reports/'.length).split('/')[0] ?? '';
    const sectionPermission: Record<string, string> = {
      workforce: 'employees.view', attendance: 'attendance.view', leave: 'leave.view', payroll: 'payroll.view',
      recruitment: 'recruitment.view.dashboard', documents: 'documents.view', vendors: 'vendors.view', projects: 'projects.view',
      assets: 'assets.manage', helpdesk: 'helpdesk.manage', training: 'training.manage', onboarding: 'lifecycle.view',
      departments: 'employees.view', lifecycle: 'employees.view', 'recruitment-onboarding': 'recruitment.view.dashboard',
      offboarding: 'lifecycle.view', performance: 'reports.view', engagement: 'engagement.view',
    };
    if (section === 'personal') return Boolean(permissions.length);
    if (section === 'departments') return hasAny(permissions, ['employees.view', 'attendance.view', 'leave.view']);
    if (section === 'recruitment-onboarding') return hasAny(permissions, ['recruitment.view.dashboard', 'lifecycle.view']);
    const required = sectionPermission[section];
    return required ? permissions.includes(required) || (section === 'projects' && permissions.includes('projects.manage')) : permissions.includes('reports.view');
  }

  if (pathname === '/settings/account-access' || pathname.startsWith('/settings/account-access/')) return role === 'org_admin' || role === 'hr_manager';
  if (pathname === '/settings/roles' || pathname.startsWith('/settings/roles/')) return organizationManager(role) && (role === 'org_admin' || hasAny(permissions, ['roles.manage', 'settings.roles.manage']));
  if (pathname === '/settings/email' || pathname.startsWith('/settings/email/')) return role === 'org_admin' || permissions.includes('settings.hr.manage');
  if (pathname === '/settings/organization' || pathname.startsWith('/settings/organization/')) return role !== 'employee' && (role === 'org_admin' || hasAny(permissions, ['settings.organization.view', 'settings.hr.manage', 'hr:manage', 'attendance.manage', 'attendance.view', 'leave.manage', 'leave.view', 'payroll.view', 'payroll.manage.salary', 'recruitment.view.dashboard', 'recruitment.manage.job-openings']));
  return true;
}
