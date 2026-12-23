'use client';

import { useEffect, useState, type CSSProperties } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { AuthUser } from '@/lib/auth';
import { DashboardBrandLogo } from '@/components/branding/DashboardBrandLogo';
import { BrandMark } from '@/components/branding/BrandLogo';
import { useLocale } from '@/components/providers/LocaleProvider';
import { useTheme } from '@/app/theme-provider';
import { apiFetch } from '@/lib/http';
import { isActiveNavigationPath } from '@/lib/navigation-state';
import { ClipboardCheck, Clock3, GraduationCap, LifeBuoy, Laptop, Megaphone, Briefcase } from 'lucide-react';
import {
  IconDashboard,
  IconEmployees,
  IconAttendance,
  IconLeave,
  IconPayroll,
  IconRecruitment,
  IconVendors,
  IconReports,
  IconSettings,
  IconLogOut,
} from '@/components/ui/icons';

interface NavItem {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  disabled?: boolean;
  permission?: string;
  module?: string;
}

export const mainNav: NavItem[] = [
  { href: '/dashboard', label: 'Dashboard', icon: IconDashboard, module: 'dashboard' },
  { href: '/employees', label: 'Employees', icon: IconEmployees, permission: 'employees.view', module: 'employees' },
  { href: '/lifecycle', label: 'Onboarding & Offboarding', icon: ClipboardCheck, permission: 'lifecycle.view' },
  { href: '/engagement', label: 'Engagement & Culture', icon: Megaphone, permission: 'engagement.view' },
  { href: '/attendance', label: 'Attendance', icon: IconAttendance, permission: 'attendance.view', module: 'attendance' },
  { href: '/attendance/shifts', label: 'Shift Management', icon: Clock3, permission: 'attendance.manage', module: 'attendance' },
  { href: '/leave', label: 'Leave', icon: IconLeave, permission: 'leave.view', module: 'leave' },
  { href: '/payroll', label: 'Payroll', icon: IconPayroll, permission: 'payroll.view', module: 'payroll' },
  { href: '/recruitment', label: 'Recruitment', icon: IconRecruitment, permission: 'recruitment.view.dashboard', module: 'recruitment' },
  { href: '/vendors', label: 'Vendors', icon: IconVendors, permission: 'vendors.view', module: 'vendors' },
  { href: '/projects', label: 'Projects & Tasks', icon: Briefcase, permission: 'projects.view', module: 'projects' },
  { href: '/policies', label: 'Policies & Compliance', icon: ClipboardCheck, permission: 'policies.manage', module: 'policy-compliance' },
  { href: '/reports', label: 'Reports', icon: IconReports, permission: 'reports.view', module: 'reports' },
  { href: '/assets', label: 'Asset Management', icon: Laptop, permission: 'assets.manage', module: 'asset-management' },
  { href: '/helpdesk', label: 'Employee Helpdesk', icon: LifeBuoy, permission: 'helpdesk.manage', module: 'employee-helpdesk' },
  { href: '/training', label: 'Training & Development', icon: GraduationCap, permission: 'training.manage', module: 'training-development' },
];

export const settingsNav: NavItem[] = [
  { href: '/settings', label: 'Settings', icon: IconSettings, module: 'settings' },
];

export const employeePrimaryNav: NavItem[] = [
  { href: '/employee/dashboard', label: 'Dashboard', icon: IconDashboard, module: 'dashboard' },
  { href: '/projects', label: 'Projects & Tasks', icon: Briefcase, permission: 'projects.view', module: 'projects' },
  { href: '/policies', label: 'My Policies', icon: ClipboardCheck, permission: 'policies.employee.view', module: 'policy-compliance' },
  { href: '/employee/profile', label: 'My Profile', icon: IconEmployees, module: 'employees' },
  { href: '/lifecycle', label: 'Onboarding & Offboarding', icon: ClipboardCheck, module: 'onboarding-offboarding' },
  { href: '/engagement', label: 'Engagement & Culture', icon: Megaphone, permission: 'engagement.view', module: 'employee-engagement' },
  { href: '/attendance', label: 'Attendance', icon: IconAttendance, module: 'attendance' },
  { href: '/leave', label: 'Leave', icon: IconLeave, module: 'leave' },
  { href: '/payroll', label: 'Payslips', icon: IconPayroll, module: 'payroll' },
  { href: '/documents', label: 'Documents', icon: IconEmployees, module: 'documents' },
  { href: '/reports', label: 'My Reports', icon: IconReports, module: 'reports' },
  { href: '/assets', label: 'Asset Management', icon: Laptop, module: 'asset-management' },
  { href: '/helpdesk', label: 'Helpdesk', icon: LifeBuoy, module: 'employee-helpdesk' },
  { href: '/training', label: 'Training & Development', icon: GraduationCap, module: 'training-development' },
];

function navLabel(label: string, t: (key: string) => string) {
  const key: Record<string, string> = { Dashboard: 'dashboard', Employees: 'employees', Attendance: 'attendance', Leave: 'leave', Payroll: 'payroll', Payslips: 'payroll', Settings: 'settings', Reports: 'reports', Recruitment: 'recruitment', Documents: 'documents', 'Onboarding & Offboarding': 'onboarding', 'Training & Development': 'training', 'Engagement & Culture': 'engagement', 'Shift Management': 'shifts', 'Asset Management': 'assets', 'Employee Helpdesk': 'helpdesk', Vendors: 'vendors' };
  return key[label] ? t(key[label]!) : label;
}

export function Sidebar({
  open,
  onClose,
  collapsed = false,
  onToggleCollapse,
  user,
  loading = false,
  lifecycleEnabled = false,
  engagementEnabled = false,
  onLogout,
}: {
  open: boolean;
  onClose: () => void;
  collapsed?: boolean;
  onToggleCollapse?: () => void;
  user?: AuthUser | null;
  loading?: boolean;
  lifecycleEnabled?: boolean;
  engagementEnabled?: boolean;
  onLogout?: () => void;
}) {
  const pathname = usePathname() || '/';
  const { t } = useLocale();
  const { sidebarSize } = useTheme();
  const [modulePreferenceState, setModulePreferenceState] = useState<{ scope: string; loaded: boolean; value: Record<string, boolean> | null } | null>(null);
  const preferenceUserId = user?.id;
  const preferenceUserRole = user?.role;
  const preferenceScope = `${user?.organization?.id ?? ''}:${preferenceUserId ?? ''}`;
  useEffect(() => {
    if (!preferenceUserId || !['org_admin', 'hr_manager'].includes(preferenceUserRole ?? '')) { setModulePreferenceState({ scope: preferenceScope, loaded: true, value: null }); return; }
    let active = true;
    setModulePreferenceState({ scope: preferenceScope, loaded: false, value: null });
    void apiFetch('/settings/organization').then((response) => response.ok ? response.json() : null).then((settings: { modulePreferences?: Record<string, boolean> } | null) => { if (active) setModulePreferenceState({ scope: preferenceScope, loaded: true, value: settings?.modulePreferences ?? null }); }).catch(() => { if (active) setModulePreferenceState({ scope: preferenceScope, loaded: true, value: null }); });
    return () => { active = false; };
  }, [preferenceScope, preferenceUserId, preferenceUserRole]);
  useEffect(() => {
    const update = (event: Event) => setModulePreferenceState({ scope: preferenceScope, loaded: true, value: (event as CustomEvent<Record<string, boolean>>).detail });
    window.addEventListener('organization-module-preferences-updated', update);
    return () => window.removeEventListener('organization-module-preferences-updated', update);
  }, [preferenceScope]);

  const isActive = (href: string, links: readonly NavItem[]) =>
    isActiveNavigationPath(pathname, href, links.map((item) => item.href));

  const aliases: Record<string, string[]> = { 'onboarding-offboarding': ['onboarding-offboarding', 'employee-lifecycle', 'lifecycle'], 'employee-engagement': ['employee-engagement', 'engagement'] };
  const entitled = (module: string) => user?.planModules != null && (aliases[module] ?? [module]).some((key) => user.planModules?.includes(key));
  const hasNavigationPermission = (item: NavItem) => !item.permission
    || user?.permissions.includes(item.permission)
    || (item.href === '/projects' && user?.permissions.includes('projects.manage'))
    || (item.href === '/policies' && user?.permissions.some((permission) => ['policies.manage', 'policies.view', 'policies.employee.view', 'policies.acknowledge'].includes(permission)))
    || (item.href === '/lifecycle' && user?.permissions.some((permission) => ['lifecycle.view', 'lifecycle.self', 'lifecycle.approve.manager', 'lifecycle.approve.hr', 'lifecycle.offboarding.initiate', 'lifecycle.manage', 'lifecycle.tasks.manage', 'lifecycle.templates.manage'].includes(permission)))
    || (item.href === '/reports' && user?.role === 'platform_admin' && user.permissions.includes('platform.tenants.view'));
  const visibleSettingsNavigation = settingsNav.filter((item) => (!item.module || entitled(item.module)) && hasNavigationPermission(item));
  const roleNavigation = user?.role === 'employee'
    ? employeePrimaryNav.filter((item) => hasNavigationPermission(item) && (item.href !== '/lifecycle' || (lifecycleEnabled && user.permissions.includes('lifecycle.self'))) && (item.href !== '/engagement' || engagementEnabled) && (!item.module || entitled(item.module)))
      : [...mainNav.filter((item) => (item.href !== '/lifecycle' || lifecycleEnabled) && (item.href !== '/engagement' || engagementEnabled) && hasNavigationPermission(item) && (!item.module || item.href === '/policies' || entitled(item.module))),
      ...(user && ['org_admin', 'hr_manager'].includes(user.role ?? '') && user.permissions.includes('subscriptions.view')
        ? [{ href: '/subscription', label: 'Subscription', icon: IconSettings } as NavItem]
        : []),
      ...(entitled('documents') && (user?.role === 'org_admin' || user?.permissions.includes('documents.view') || user?.permissions.includes('documents.self'))
        ? [{ href: '/documents', label: 'Documents', icon: IconEmployees } as NavItem]
        : [])];
  const modulePreferences = modulePreferenceState?.scope === preferenceScope ? modulePreferenceState.value : null;
  const preferenceLoading = Boolean(user && ['org_admin', 'hr_manager'].includes(user.role ?? '') && (modulePreferenceState?.scope !== preferenceScope || !modulePreferenceState.loaded));
  const navigationLoading = loading || preferenceLoading;
  const preferenceAllowed = (item: NavItem) => {
    if (!modulePreferences) return true;
    const routePreference: Record<string, string[]> = { '/employees': ['employees'], '/projects': ['projects'], '/reports': ['reports'], '/recruitment': ['leads', 'pipeline'], '/engagement': ['activities'], '/payroll': ['accounting'] };
    return (routePreference[item.href] ?? []).every((key) => modulePreferences[key] !== false);
  };
  const navigation = navigationLoading ? [] : roleNavigation.filter(preferenceAllowed);

  return (
    <>
      <aside
        style={{ '--sidebar-expanded-width': sidebarSize === 'compact' ? '13rem' : sidebarSize === 'wide' ? '19rem' : '16rem' } as CSSProperties}
        className={`fixed inset-y-0 start-0 z-40 flex h-dvh min-h-0 shrink-0 flex-col overflow-hidden bg-sidebar text-sidebar-foreground shadow-xl transition-all duration-200 md:translate-x-0 ${open ? 'translate-x-0' : '-translate-x-full'} ${collapsed ? 'w-64 md:w-16' : 'w-64 md:w-[var(--sidebar-expanded-width)]'}`}>
        <div className={`${collapsed ? 'relative flex h-16 items-center justify-center border-b border-white/10 px-1' : 'flex h-16 items-center gap-2 border-b border-white/10 px-3'}`}>
          {collapsed
            ? <BrandMark className="h-6 w-8" priority />
            : <DashboardBrandLogo user={user} className="h-10 w-36 rounded-md" priority />}
          {onToggleCollapse && (
            <button
              type="button"
              className={`${collapsed ? 'absolute end-1 top-0 z-10 flex h-5 w-5 items-center justify-center rounded-md p-1' : 'ml-auto rounded-md p-1.5'} text-slate-400 hover:bg-white/10 hover:text-white focus-visible:ring-2 focus-visible:ring-brand-400`}
              aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              onClick={onToggleCollapse}
            >
              <svg role="img" aria-hidden="true" focusable="false" className={collapsed ? 'h-3 w-3' : 'h-5 w-5'} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                {collapsed ? (
                  <path strokeLinecap="round" strokeLinejoin="round" d="M13 5l7 7-7 7" />
                ) : (
                  <path strokeLinecap="round" strokeLinejoin="round" d="M11 19l-7-7 7-7" />
                )}
              </svg>
            </button>
          )}
          <button
            type="button"
            className={`${collapsed ? 'absolute end-1 bottom-0 flex h-5 w-5 items-center justify-center rounded-md p-1' : 'rounded-md p-1.5'} text-slate-400 hover:bg-white/10 hover:text-white focus-visible:ring-2 focus-visible:ring-brand-400 md:hidden`}
            aria-label="Close navigation"
            onClick={onClose}
          >
            <svg role="img" aria-hidden="true" focusable="false" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        <nav aria-label="Primary navigation" aria-busy={navigationLoading} className={`sidebar-scroll flex min-h-0 flex-1 flex-col overflow-x-hidden overflow-y-auto overscroll-contain py-2 ${collapsed ? 'px-3 md:px-2' : 'px-3'}`}>
          <ul className="space-y-1">
            {navigationLoading ? <li role="status" className="rounded-lg px-3 py-3 text-xs text-slate-400">Loading your permitted modules...</li> : navigation.map((item) => {
              const active = isActive(item.href, navigation);
              const Icon = item.icon;
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    title={collapsed ? item.label : undefined}
                    aria-label={collapsed ? item.label : undefined}
                    className={`group relative flex items-center rounded-lg py-2 text-sm font-medium transition-colors focus-visible:ring-2 focus-visible:ring-brand-400 ${collapsed ? 'gap-3 px-3 md:justify-center md:px-0' : 'gap-3 px-3'} ${
                      active
                        ? 'bg-brand-500/15 text-white'
                        : 'text-slate-300 hover:bg-white/5 hover:text-white'
                    }`}
                    aria-current={active ? 'page' : undefined}
                    onClick={onClose}
                  >
                    <Icon className="h-5 w-5 shrink-0" aria-hidden="true" />
                    <span className={`truncate ${collapsed ? 'md:hidden' : ''}`}>{navLabel(item.label, t)}</span>
                    {active && (
                      <span className={`h-1.5 w-1.5 rounded-full bg-brand-400 ${collapsed ? 'absolute right-1' : 'ml-auto'}`} aria-hidden="true" />
                    )}
                  </Link>
                </li>
              );
            })}
          </ul>

          {!navigationLoading && <div className={`${collapsed ? 'mt-3 md:mt-3' : 'mt-6'} border-t border-white/10 pt-4`}>
            <p className={`px-3 pb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-500 ${collapsed ? 'md:hidden' : ''}`}>
              {t('company')}
            </p>
            <ul className="space-y-1">
              {visibleSettingsNavigation.map((item) => {
                const active = isActive(item.href, visibleSettingsNavigation);
                const Icon = item.icon;
                return (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      title={collapsed ? item.label : undefined}
                      aria-label={collapsed ? item.label : undefined}
                      className={`group relative flex items-center py-2 text-sm font-medium transition-colors focus-visible:ring-2 focus-visible:ring-brand-400 ${collapsed ? 'gap-3 px-3 md:justify-center md:px-0' : 'gap-3 px-3'} ${
                        active
                          ? 'bg-brand-500/15 text-white'
                          : 'text-slate-300 hover:bg-white/5 hover:text-white'
                      }`}
                      aria-current={active ? 'page' : undefined}
                      onClick={onClose}
                    >
                      <Icon className="h-5 w-5 shrink-0" aria-hidden="true" />
                      <span className={`truncate ${collapsed ? 'md:hidden' : ''}`}>{navLabel(item.label, t)}</span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>}

          <div className="mt-auto border-t border-white/10 pt-4">
            <div className={`flex items-center gap-3 rounded-lg py-2 ${collapsed ? 'px-3 md:justify-center md:px-0' : 'px-3'}`}>
              {(() => {
                const displayName = user
                  ? user.firstName
                    ? `${user.firstName} ${user.lastName}`.trim()
                    : user.email.split('@')[0]
                  : null;
                const initials = displayName
                  ? displayName.split(' ').map((p) => p.charAt(0)).join('').slice(0, 2).toUpperCase()
                  : '?';
                return (
                  <>
                  <span className={`flex h-9 w-9 items-center justify-center rounded-full bg-slate-700 text-sm font-semibold text-white ${collapsed ? 'md:hidden' : ''}`}>
                      {initials}
                  </span>
                  <div className={`min-w-0 flex-1 ${collapsed ? 'md:hidden' : ''}`}>
                        <p className="truncate text-sm font-medium text-white">{displayName ?? 'Not signed in'}</p>
                        <p className="truncate text-xs text-slate-400">{user?.role ?? 'Guest'}</p>
                  </div>
                  </>
                );
              })()}
            </div>
            <button
              type="button"
              onClick={() => {
                onClose();
                onLogout?.();
              }}
              title={collapsed ? 'Sign out' : undefined}
              aria-label={collapsed ? 'Sign out' : undefined}
              className={`mt-1 flex w-full items-center rounded-lg py-2 text-sm font-medium text-slate-300 transition-colors hover:bg-white/5 hover:text-white focus-visible:ring-2 focus-visible:ring-brand-400 ${collapsed ? 'gap-3 px-3 md:justify-center md:px-0' : 'gap-3 px-3'}`}
            >
              <IconLogOut className="h-5 w-5 shrink-0" aria-hidden="true" />
              <span className={collapsed ? 'md:hidden' : ''}>Sign out</span>
            </button>
          </div>
        </nav>
      </aside>
      <div aria-hidden="true" className="hidden shrink-0 md:block" style={{ width: collapsed ? '4rem' : sidebarSize === 'compact' ? '13rem' : sidebarSize === 'wide' ? '19rem' : '16rem' }} />

      {open && (
        <button
          type="button"
          className="fixed inset-0 z-30 bg-black/40 md:hidden"
          aria-label="Close navigation"
          onClick={onClose}
        />
      )}
    </>
  );
}
