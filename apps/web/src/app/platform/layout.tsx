'use client';

import { useEffect, useState } from 'react';
import { useRouter, usePathname } from 'next/navigation';
import Link from 'next/link';
import {
  BarChart, Building2, ChevronLeft, ChevronRight, CreditCard, FileText, Search,
  LayoutDashboard, Mail, Package, Settings, ShieldCheck, ShoppingCart, Users, UserPlus,
  Moon, Sun,
} from 'lucide-react';
import { fetchMe, logout as apiLogout } from '@/lib/auth';
import * as P from '@/lib/platform';
import { BrandLogo } from '@/components/branding/BrandLogo';
import { GlobalSearch } from '@/components/layout/GlobalSearch';
import { canOpenPlatformRoute } from '@/lib/platform-route-access';
import { useTheme } from '@/components/providers/ThemeProvider';

const navItems = [
  { href: '/platform', label: 'Dashboard', Icon: LayoutDashboard },
  { href: '/platform/organizations', label: 'Organizations', Icon: Building2 },
  { href: '/platform/provisioning', label: 'Customer Provisioning', Icon: UserPlus },
  { href: '/platform/users', label: 'Platform Users', Icon: Users },
  { href: '/platform/invitations', label: 'Member Invitations', Icon: Mail },
  { href: '/platform/admin-invitations', label: 'Admin Invitations', Icon: ShieldCheck },
  { href: '/platform/subscriptions', label: 'Subscriptions', Icon: CreditCard },
  { href: '/platform/plans', label: 'Plans', Icon: Package },
  { href: '/platform/catalogue', label: 'Product Catalogue', Icon: ShoppingCart },
  { href: '/platform/orders', label: 'Orders & Payments', Icon: CreditCard },
  { href: '/documents', label: 'Documents', Icon: FileText },
  { href: '/reports/platform', label: 'Reports', Icon: BarChart },
  { href: '/platform/settings', label: 'Platform Settings', Icon: Settings },
  { href: '/platform/audit-logs', label: 'Audit Logs', Icon: FileText },
];

function IconMenu(props: React.SVGProps<SVGSVGElement>) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" {...props}><path strokeLinecap="round" strokeLinejoin="round" d="M4 6h16M4 12h16M4 18h16" /></svg>;
}

export default function PlatformLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [allowed, setAllowed] = useState<boolean | null>(null);
  const [user, setUser] = useState<P.PlatformUser | null>(null);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [sidebarPreferenceLoaded, setSidebarPreferenceLoaded] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const { theme, setTheme } = useTheme();

  useEffect(() => {
    const openSearch = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); setSearchOpen(true); }
    };
    window.addEventListener('keydown', openSearch);
    return () => window.removeEventListener('keydown', openSearch);
  }, []);

  useEffect(() => {
    try { setCollapsed(window.localStorage.getItem('myr-platform-sidebar-collapsed') === 'true'); }
    finally { setSidebarPreferenceLoaded(true); }
  }, []);

  useEffect(() => {
    if (sidebarPreferenceLoaded) window.localStorage.setItem('myr-platform-sidebar-collapsed', String(collapsed));
  }, [collapsed, sidebarPreferenceLoaded]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const session = await fetchMe();
        if (session.role !== 'platform_admin' || session.organization !== null) {
          const destination: Record<string, string> = { org_admin: '/dashboard', hr_manager: '/hr/dashboard', employee: '/employee/dashboard' };
          const tenantRoute = destination[session.role ?? ''];
          if (tenantRoute) router.replace(tenantRoute);
          else setAllowed(false);
          return;
        }
        const me = await P.fetchPlatformMe();
        if (me.id !== session.id) throw new Error('Platform profile does not match the authenticated session.');
        if (cancelled) return;
        setUser(me);
        setAllowed(canOpenPlatformRoute(pathname ?? '/platform', me.platformPermissions ?? []));
      } catch (err) {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : '';
        const status = err && typeof err === 'object' && 'status' in err ? Number((err as { status?: unknown }).status) : undefined;
        if (status === 401 || msg.toLowerCase().includes('unauth') || msg.toLowerCase().includes('invalid token')) {
          router.replace(`/login?redirect=${encodeURIComponent(pathname ?? '')}`);
        } else {
          setAllowed(false);
        }
      }
    })();
    return () => { cancelled = true; };
  }, [pathname, router]);

  const handleLogout = async () => {
    try { await apiLogout(); } catch {}
    router.replace('/login');
  };

  if (allowed === null) {
    return <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-background text-sm text-muted-foreground"><BrandLogo className="h-14 w-56 rounded-md" priority /><span>Checking platform access...</span></div>;
  }
  if (!allowed) {
    return <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-background text-sm text-red-700"><BrandLogo className="h-14 w-56 rounded-md" /><span>You do not have access to the platform administration area.</span></div>;
  }

  const activeLabel = navItems.find((item) => item.href === pathname || (item.href !== '/platform' && pathname?.startsWith(`${item.href}/`)))?.label ?? 'Platform';

  const sidebar = (
      <div className="flex h-full flex-col bg-navy-900 text-slate-200">
      <div className={`flex h-16 items-center ${collapsed ? 'justify-center px-2 lg:px-0' : 'justify-between px-5'}`}>
        <div className={`flex min-w-0 flex-col gap-1 ${collapsed ? 'lg:hidden' : ''}`}>
          <BrandLogo className="h-9 w-36 rounded-md" priority />
          <p className="text-xs text-slate-400">Platform Administration</p>
        </div>
        <BrandLogo className={`hidden h-4 w-14 rounded-md ${collapsed ? 'lg:inline-flex' : ''}`} />
        <button type="button" onClick={() => setCollapsed((value) => !value)} className="hidden rounded-lg p-2 text-slate-300 hover:bg-white/10 hover:text-white lg:block" aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}>
          {collapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
        </button>
      </div>
      <nav className={`flex-1 space-y-1 overflow-y-auto py-4 ${collapsed ? 'px-2 lg:px-2' : 'px-3'}`}>
        {navItems.filter((item) => canOpenPlatformRoute(item.href, user?.platformPermissions ?? [])).map((item) => {
          const active = item.href === '/platform' ? pathname === item.href : pathname === item.href || Boolean(pathname?.startsWith(`${item.href}/`));
          const Icon = item.Icon;
          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={() => setMobileOpen(false)}
              title={collapsed ? item.label : undefined}
              aria-label={collapsed ? item.label : undefined}
              aria-current={active ? 'page' : undefined}
              className={`flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-all duration-200 ${collapsed ? 'lg:justify-center lg:px-2' : ''} ${active ? 'bg-blue-600 text-white shadow-sm' : 'text-slate-300 hover:bg-white/10 hover:text-white'}`}
            >
              <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className={collapsed ? 'lg:sr-only' : ''}>{item.label}</span>
            </Link>
          );
        })}
      </nav>
      <div className="border-t border-white/10 p-4">
        <p className="truncate text-sm font-medium text-white">{user?.firstName} {user?.lastName}</p>
        <p className="truncate text-xs text-slate-400">{user?.email}</p>
        <button onClick={handleLogout} className="mt-3 w-full rounded-lg border border-white/10 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-white/10">Sign out</button>
      </div>
    </div>
  );

  return (
      <div className="min-h-screen bg-background text-foreground lg:h-screen lg:overflow-hidden">
      <div className="flex min-h-screen lg:h-screen">
        <aside className={`fixed inset-y-0 left-0 z-30 hidden transition-[width] duration-200 lg:block ${collapsed ? 'w-20' : 'w-64'}`}>{sidebar}</aside>
        {mobileOpen && (
          <div className="fixed inset-0 z-40 lg:hidden">
            <button className="absolute inset-0 bg-black/40" onClick={() => setMobileOpen(false)} aria-label="Close navigation" />
            <aside className="relative h-full w-72">{sidebar}</aside>
          </div>
        )}
        <div className={`flex min-w-0 flex-1 flex-col transition-[margin] duration-200 ${collapsed ? 'lg:ml-20' : 'lg:ml-64'} lg:h-screen lg:overflow-y-auto`}>
          <header className="sticky top-0 z-30 border-b border-border bg-card">
            <div className="flex h-16 items-center justify-between px-4 sm:px-6">
              <div className="flex items-center gap-3">
                <button className="rounded-lg p-2 text-muted-foreground hover:bg-muted lg:hidden" onClick={() => setMobileOpen(true)} aria-label="Open navigation">
                  <IconMenu className="h-5 w-5" />
                </button>
                <div>
                  <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">Platform</p>
                  <h1 className="text-lg font-semibold text-foreground">{activeLabel}</h1>
                </div>
              </div>
              <div className="flex items-center gap-3">
                <div role="group" aria-label="Theme" className="inline-flex rounded-lg border border-border bg-muted/40 p-0.5">
                  <button type="button" aria-label="Light theme" aria-pressed={theme === 'light'} onClick={() => setTheme('light')} className={`inline-flex h-9 items-center gap-1 rounded-md px-2 text-xs font-medium transition-colors sm:px-3 ${theme === 'light' ? 'bg-card text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'}`}><Sun className="h-4 w-4" /><span className="hidden sm:inline">Light</span></button>
                  <button type="button" aria-label="Dark theme" aria-pressed={theme === 'dark'} onClick={() => setTheme('dark')} className={`inline-flex h-9 items-center gap-1 rounded-md px-2 text-xs font-medium transition-colors sm:px-3 ${theme === 'dark' ? 'bg-card text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'}`}><Moon className="h-4 w-4" /><span className="hidden sm:inline">Dark</span></button>
                </div>
                <button type="button" onClick={() => setSearchOpen(true)} aria-label="Search organizations" className="inline-flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm text-muted-foreground hover:bg-muted"><Search className="h-4 w-4" /><span className="hidden sm:inline">Search</span><kbd className="hidden rounded border border-border px-1 text-[10px] sm:inline">Ctrl K</kbd></button>
                <div className="text-right">
                <p className="text-sm font-medium text-foreground">{user?.firstName} {user?.lastName}</p>
                <p className="text-xs text-muted-foreground">Super Admin</p>
                </div>
              </div>
            </div>
          </header>
          <main className="min-w-0 flex-1 px-4 py-6 sm:px-5 lg:px-6">
            <div className="w-full min-w-0">{children}</div>
          </main>
        </div>
      </div>
      <GlobalSearch open={searchOpen} onClose={() => setSearchOpen(false)} platform />
    </div>
  );
}
