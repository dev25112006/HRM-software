
'use client';

import {
  useState,
  useEffect,
  useCallback,
} from 'react';

import type { ReactNode } from 'react';
import dynamic from 'next/dynamic';
import { usePathname, useRouter } from 'next/navigation';

import { Sidebar } from './Sidebar';
import { Topbar } from './Topbar';
import { Breadcrumbs } from './Breadcrumbs';

import {
  fetchMe,
  getCachedAuthUser,
  logout as apiLogout,
  AuthError,
} from '@/lib/auth';

import type { AuthUser } from '@/lib/auth';
import { apiFetch } from '@/lib/http';
import { Skeleton } from '@/components/ui/Skeleton';
import {
  hasAccessibleEnterpriseEngagement,
  hasVerifiedEnterpriseLifecycleEntitlement,
} from '@/lib/employee-lifecycle-access';
import { EngagementAccessProvider } from '@/lib/engagement-access-context';
import { DashboardFooter } from './DashboardFooter';
import { canOpenApplicationRoute } from '@/lib/route-access';

export type { AuthUser };

// These optional tools are not needed to render the shared HRM shell. Keeping
// them in deferred chunks reduces JavaScript downloaded on every authenticated
// route, especially for users without AI reporting enabled.
const DashboardSubscriptionBar = dynamic(
  () => import('@/components/dashboard/DashboardSubscriptionBar').then((module) => module.DashboardSubscriptionBar),
  { ssr: false, loading: () => null },
);
const EnterpriseEmployeeChatbot = dynamic(
  () => import('@/components/employee/EnterpriseEmployeeChatbot').then((module) => module.EnterpriseEmployeeChatbot),
  { ssr: false, loading: () => null },
);

/**
 * Public routes must not display the authenticated HRM shell.
 */
function isPublicRoute(pathname: string): boolean {
  const publicRoutes = [
    '/',
    '/login',
    '/register',
    '/verify-email',
    '/forgot-password',
    '/reset-password',
    '/activate',
    '/change-password',
    '/accept-platform-invitation',
    '/pricing',
    '/features',
    '/solutions',
    '/contact',
    '/book-demo',
    '/terms',
    '/privacy',
    '/careers',
  ];

  if (publicRoutes.includes(pathname)) {
    return true;
  }

  const publicPrefixes = [
    '/accept-invitation',
    '/jobs',
  ];

  return publicPrefixes.some(
    (route) =>
      pathname === route ||
      pathname.startsWith(`${route}/`),
  );
}

export function AppShell({
  children,
}: {
  children: ReactNode;
}) {
  const pathname = usePathname() ?? '/';
  const router = useRouter();

  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [user, setUser] = useState<AuthUser | null>(() => getCachedAuthUser());
  useEffect(() => {
    const updatePhoto = (event: Event) => { const photo = (event as CustomEvent<string | null>).detail; setUser((current) => current ? { ...current, avatarUrl: photo } : current); };
    window.addEventListener('profile-photo-updated', updatePhoto);
    return () => window.removeEventListener('profile-photo-updated', updatePhoto);
  }, []);
  const [authLoading, setAuthLoading] = useState(() => getCachedAuthUser() === null);
  const [lifecycleEntitlement, setLifecycleEntitlement] = useState<'checking' | 'allowed' | 'denied'>('checking');
  const [lifecycleEntitlementError, setLifecycleEntitlementError] = useState('');
  const [engagementEntitlement, setEngagementEntitlement] = useState<'checking' | 'allowed' | 'denied'>('checking');
  const [engagementEntitlementError, setEngagementEntitlementError] = useState('');
  const [engagementSubscriptionStatus, setEngagementSubscriptionStatus] = useState<string | null>(null);
  const lifecycleRoute = pathname.startsWith('/lifecycle');
  const engagementRoute = pathname === '/engagement' || pathname.startsWith('/engagement/');
  const pageOwnsBreadcrumb = pathname === '/attendance' || pathname.startsWith('/attendance/')
    || pathname === '/recruitment' || pathname.startsWith('/recruitment/')
    || pathname === '/employees' || pathname.startsWith('/employees/');

  const isPlatformRoute = pathname.startsWith('/platform');
  const isPublic = isPublicRoute(pathname);
  const subscriptionPage = pathname.startsWith('/subscription');
  const requiredPermissions = (() => {
    if (pathname.startsWith('/lifecycle/templates')) return ['lifecycle.templates.manage'];
    if (pathname.startsWith('/lifecycle')) {
      return ['lifecycle.view', 'lifecycle.self', 'lifecycle.approve.manager', 'lifecycle.approve.hr', 'lifecycle.manage', 'lifecycle.tasks.manage', 'lifecycle.offboarding.initiate', 'lifecycle.templates.manage'];
    }
    if (pathname === '/employees' || pathname.startsWith('/employees/')) {
      if (pathname === '/employees/new') return ['employees.create'];
      if (/^\/employees\/[^/]+\/edit$/.test(pathname)) return ['employees.update'];
      return ['employees.view'];
    }
    if (pathname === '/recruitment' || pathname.startsWith('/recruitment/')) return ['recruitment.view.dashboard'];
    if (pathname === '/vendors' || pathname.startsWith('/vendors/')) return ['vendors.view'];
    if (pathname === '/projects' || pathname.startsWith('/projects/')) return ['projects.view', 'projects.manage'];
    if (pathname.startsWith('/training')) return ['training.self', 'training.manage'];
    if (pathname.startsWith('/helpdesk')) return ['helpdesk.self', 'helpdesk.manage'];
    if (pathname.startsWith('/assets')) return ['assets.self', 'assets.manage'];
    if (pathname.startsWith('/ai/chat')) return ['ai.chat'];
    return null;
  })();
  const requiredModule = pathname.startsWith('/projects') ? 'projects'
    : pathname.startsWith('/vendors') ? 'vendors'
    : pathname.startsWith('/lifecycle') ? null
    : pathname.startsWith('/documents') ? 'documents'
      : pathname.startsWith('/ai/chat') || pathname.startsWith('/ai-assistant') ? 'ai-reporting'
        : pathname.startsWith('/training') ? 'training-development'
          : pathname.startsWith('/helpdesk') ? 'employee-helpdesk'
            : pathname.startsWith('/assets') ? 'asset-management'
              : pathname === '/reports' ? 'reports'
                : null;
  const accountAccessDenied = pathname.startsWith('/settings/account-access') && user?.role !== 'org_admin' && user?.role !== 'hr_manager';
  const moduleAliases: Record<string, string[]> = { employees: ['employees', 'employee-management'] };
  const planDenied = Boolean(user && requiredModule && user.planModules != null
    && !(moduleAliases[requiredModule] ?? [requiredModule]).some((module) => user.planModules?.includes(module)));
  const reportsDenied = pathname === '/reports' && user && user.role !== 'employee' && user.role !== 'org_admin'
    && !(user.role === 'platform_admin' ? user.permissions.includes('platform.tenants.view') : user.permissions.includes('reports.view'));
  const routeDenied = Boolean(user && (accountAccessDenied || reportsDenied || (requiredPermissions && !requiredPermissions.some((permission) => user.permissions.includes(permission))) || (requiredModule && user.planModules != null && !user.planModules.includes(requiredModule))));
  const lifecyclePermissionDenied = Boolean(user && lifecycleRoute && (
    user.role === 'platform_admin'
      ? !user.permissions.includes('platform.tenants.view')
      : !user.permissions.some((permission) => [
          'lifecycle.view',
          'lifecycle.self',
          'lifecycle.approve.manager',
          'lifecycle.approve.hr',
          'lifecycle.manage',
          'lifecycle.tasks.manage',
          'lifecycle.offboarding.initiate',
          'lifecycle.templates.manage',
        ].includes(permission))
  ));
  const lifecyclePlanDenied = Boolean(
    user &&
    lifecycleRoute &&
    lifecycleEntitlement === 'denied',
  );
  const engagementPlanDenied = Boolean(
    user &&
    engagementRoute &&
    engagementEntitlement === 'denied' &&
    user.role !== 'platform_admin' &&
    user.organization,
  );
  const engagementRoleDenied = Boolean(
    user &&
    engagementRoute &&
    (user.role === 'platform_admin' || !user.organization),
  );
  const applicationRouteDenied = Boolean(user && !canOpenApplicationRoute(pathname, user.role, user.permissions));
  const routeIsDenied = routeDenied || applicationRouteDenied || lifecyclePermissionDenied || lifecyclePlanDenied || engagementPlanDenied || engagementRoleDenied;

  useEffect(() => {
    if (!user?.organization?.id || user.role === 'platform_admin') {
      setLifecycleEntitlement('denied');
      setLifecycleEntitlementError('');
      return;
    }

    const subscriptionDetailsAvailable = Boolean(
      user.subscriptionPlanKey &&
        user.subscriptionStatus &&
        user.subscriptionAccessRestricted !== undefined,
    );
    const validLifecycle = hasVerifiedEnterpriseLifecycleEntitlement(
      {
        subscription: {
          status: user.subscriptionStatus ?? undefined,
          accessRestricted: user.subscriptionAccessRestricted,
          plan: { key: user.subscriptionPlanKey ?? undefined },
          entitlements: { modules: user.planModules },
        },
      },
      user.planModules,
    );
    setLifecycleEntitlement(validLifecycle ? 'allowed' : 'denied');
    setLifecycleEntitlementError(
      validLifecycle
        ? ''
        : !subscriptionDetailsAvailable
          ? 'Enterprise subscription details could not be verified for this organization.'
          : user.subscriptionAccessRestricted
            ? 'The organization subscription does not currently allow lifecycle access.'
          : 'Onboarding & Offboarding requires the Enterprise onboarding-offboarding entitlement.',
    );
  }, [user]);

  useEffect(() => {
    if (!user?.organization?.id || user.role === 'platform_admin') {
      setEngagementEntitlement('denied');
      setEngagementEntitlementError('');
      setEngagementSubscriptionStatus(null);
      return;
    }

    const entitled = hasAccessibleEnterpriseEngagement({
      subscription: {
        status: user.subscriptionStatus ?? undefined,
        accessRestricted: user.subscriptionAccessRestricted,
        plan: { key: user.subscriptionPlanKey ?? undefined },
        entitlements: { modules: user.planModules },
      },
    });
    setEngagementEntitlement(entitled ? 'allowed' : 'denied');
    setEngagementEntitlementError(
      entitled
        ? ''
        : user.subscriptionPlanKey && user.subscriptionStatus
          ? 'Engagement & Culture is available only to organizations with an accessible Enterprise subscription.'
          : 'Subscription entitlement could not be verified for this account. Please ask an organization administrator to review the plan status.',
    );
    setEngagementSubscriptionStatus(entitled ? user.subscriptionStatus ?? null : null);
  }, [user]);

  // Restore sidebar preference.
  useEffect(() => {
    try {
      const collapsed = window.localStorage.getItem(
        'hrm.sidebar.collapsed',
      );

      if (collapsed === 'true') {
        setSidebarCollapsed(true);
      }
    } catch {
      // Ignore storage access errors.
    }
  }, []);

  // Save sidebar preference.
  useEffect(() => {
    try {
      window.localStorage.setItem(
        'hrm.sidebar.collapsed',
        String(sidebarCollapsed),
      );
    } catch {
      // Ignore storage access errors.
    }
  }, [sidebarCollapsed]);

  // Logout.
  const handleLogout = useCallback(() => {
    void (async () => {
      try {
        await apiLogout();
      } catch {
        // Clear local state even if the API request fails.
      }

      setUser(null);
      router.replace('/login');
    })();
  }, [router]);

  // Authentication and protected-route handling.
  useEffect(() => {
    let cancelled = false;

    const loadUser = async () => {
      // Public pages, including login, never authenticate from an existing cookie.
      if (isPublic || isPlatformRoute) {
        setUser(null);
        setAuthLoading(false);
        return;
      }

      const cachedUser = getCachedAuthUser();
      if (cachedUser) {
        setUser(cachedUser);
        setAuthLoading(false);
      } else {
        setAuthLoading(true);
      }

      try {
        const me = await fetchMe();

        if (cancelled) return;

        setUser(me);
        window.dispatchEvent(new CustomEvent('auth-user-locale', { detail: me.locale ?? 'en' }));
        if (me.role === 'org_admin' && me.organization?.id && pathname === '/dashboard') {
          try {
            const response = await apiFetch('/settings/setup-wizard', { cache: 'no-store' });
            if (response.ok) {
              const setup = await response.json() as { complete?: boolean; dismissed?: boolean };
              if (!cancelled && !setup.complete && !setup.dismissed) router.replace('/setup');
            }
          } catch { /* Setup availability must not block access to the application. */ }
        }

      } catch (error) {
        if (cancelled) return;

        if (
          error instanceof AuthError ||
          error instanceof Error
        ) {
          setUser(null);
        }

        if (!isPublic && !isPlatformRoute) {
          router.replace(
            `/login?redirect=${encodeURIComponent(pathname)}`,
          );
        }
      } finally {
        if (!cancelled) {
          setAuthLoading(false);
        }
      }
    };

    void loadUser();

    return () => {
      cancelled = true;
    };
  }, [
    pathname,
    router,
    isPublic,
    isPlatformRoute,
  ]);

  // The API guard is authoritative; this redirect keeps restricted tenants in the accessible billing flow.
  useEffect(() => {
    if (!user || !['org_admin', 'hr_manager'].includes(user.role ?? '') || subscriptionPage) return;
    let cancelled = false;
    void (async () => {
      try {
        const response = await apiFetch('/subscriptions/current', { cache: 'no-store' });
        if (!response.ok) return;
        const body = await response.json();
        if (!cancelled && body?.subscription?.accessRestricted) router.replace('/subscription?required=1');
      } catch { /* Subscription API failures remain visible through the normal guarded API behavior. */ }
    })();
    return () => { cancelled = true; };
  }, [user, subscriptionPage, router]);

  // Public and platform routes use their own page layouts.
  if (isPublic || isPlatformRoute) {
    return <>{children}</>;
  }

  // Authenticated HRM application layout.
  return (
    <EngagementAccessProvider value={{
      state: engagementEntitlement,
      user,
      subscriptionStatus: engagementSubscriptionStatus,
      error: engagementEntitlementError,
    }}>
    <div className="flex min-h-screen overflow-x-hidden bg-background text-foreground">
      <Sidebar
        open={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        collapsed={sidebarCollapsed}
        onToggleCollapse={() =>
          setSidebarCollapsed((value) => !value)
        }
        user={user}
        loading={authLoading || !user}
        lifecycleEnabled={lifecycleEntitlement === 'allowed'}
        engagementEnabled={engagementEntitlement === 'allowed'}
        onLogout={handleLogout}
      />

      <div className="flex min-h-screen min-w-0 flex-1 flex-col">
        <Topbar
          onMenuClick={() =>
            setSidebarOpen((value) => !value)
          }
          user={user}
          onLogout={handleLogout}
          lifecycleEnabled={lifecycleEntitlement === 'allowed'}
          engagementEnabled={engagementEntitlement === 'allowed'}
        />

        {!pageOwnsBreadcrumb && <div className="min-w-0 border-b border-border bg-background/80 px-4 py-2 backdrop-blur md:px-6">
          <div className="w-full min-w-0"><Breadcrumbs /></div>
        </div>}

        {(user?.role === 'org_admin' || user?.role === 'hr_manager') && <DashboardSubscriptionBar />}

        <main className="min-w-0 flex-1 px-4 py-6 sm:px-5 lg:px-6">
          {authLoading && !user ? (
            <div aria-busy="true" aria-label="Application content" className="w-full min-w-0 space-y-5">
              <div className="flex items-center justify-between gap-4">
                <Skeleton className="h-8 w-52" />
                <Skeleton className="h-9 w-28" />
              </div>
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                {Array.from({ length: 4 }, (_, index) => <Skeleton key={index} className="h-28 rounded-xl" />)}
              </div>
              <Skeleton className="h-72 rounded-xl" />
            </div>
          ) : (
            <div className="w-full min-w-0">
              {engagementRoute && engagementEntitlement === 'checking' && !engagementRoleDenied ? (
                <div className="rounded-xl border border-border bg-card p-6 text-sm text-muted-foreground" role="status">
                  Verifying Enterprise Engagement access…
                </div>
              ) : routeIsDenied ? (
                <section className="rounded-xl border border-border bg-card p-6" role="alert">
                  <h1 className="text-xl font-semibold">{planDenied || lifecyclePlanDenied || engagementPlanDenied ? 'Enterprise feature' : 'Access denied'}</h1>
                  <p className="mt-2 text-sm text-muted-foreground">
                    {engagementPlanDenied
                      ? engagementEntitlementError || 'Engagement & Culture requires an accessible Enterprise subscription.'
                      : engagementRoleDenied
                        ? 'Engagement & Culture is available to organization members, not platform administration accounts.'
                        : lifecyclePlanDenied
                          ? lifecycleEntitlementError || 'Onboarding & Offboarding requires an active Enterprise subscription with the employee-management entitlement.'
                          : planDenied
                            ? pathname.startsWith('/payroll') && user?.subscriptionPlanKey?.toLowerCase() === 'enterprise'
                              ? 'Payroll access is awaiting global Plan 2 availability. Contact your platform administrator; reloading will not change this status.'
                              : 'This feature is not included in your current plan. Upgrade to Enterprise to unlock it.'
                            : 'Your organization role does not have permission to open this module.'}
                  </p>
                  {(planDenied || engagementPlanDenied) && user && (user.role === 'org_admin' || user.permissions.includes('subscriptions.billing.manage')) && <button type="button" onClick={() => router.push('/subscription')} className="mt-4 rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white">View subscription</button>}
                </section>
              ) : lifecycleRoute && lifecycleEntitlement === 'checking' && !lifecyclePermissionDenied ? (
                <div className="rounded-xl border border-border bg-card p-6 text-sm text-muted-foreground" role="status">
                  Verifying Enterprise lifecycle access…
                </div>
              ) : children}
            </div>
          )}
        </main>
        <DashboardFooter />
      </div>

      {user && ['employee', 'hr_manager', 'org_admin'].includes(user.role ?? '') && user.planModules?.includes('ai-reporting') && <EnterpriseEmployeeChatbot />}
    </div>
    </EngagementAccessProvider>
  );
}
