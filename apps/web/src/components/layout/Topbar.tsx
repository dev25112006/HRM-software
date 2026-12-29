'use client';

import { useCallback, useEffect, useState } from 'react';
import type { Socket } from 'socket.io-client';
import { useTheme } from '@/components/providers/ThemeProvider';
import { GlobalSearch } from './GlobalSearch';
import { Notifications } from './Notifications';
import { ProfileMenu } from './ProfileMenu';
import { AuthUser } from '@/lib/auth';
import { IconMenu, IconSun, IconMoon, IconSearch, IconX } from '@/components/ui/icons';
import { API_BASE_URL, apiFetch } from '@/lib/http';
import { PrivateImage } from '@/components/PrivateImage';
import { DashboardBrandLogo } from '@/components/branding/DashboardBrandLogo';
import Link from 'next/link';
import { useLocale } from '@/components/providers/LocaleProvider';

type StoredNotification = { id: string; title: string; message: string; eventType: string; createdAt: string; readAt: string | null; relatedEntityType?: string | null; relatedEntityId?: string | null };
type SetupProgress = { completionPercent: number; complete: boolean };
const API = process.env.NEXT_PUBLIC_API_BASE_URL?.replace(/\/$/, '') ?? 'http://localhost:4000';

export function Topbar({
  onMenuClick,
  user,
  authLoading = false,
  onLogout,
  lifecycleEnabled = false,
  engagementEnabled = false,
}: {
  onMenuClick: () => void;
  user?: AuthUser | null;
  authLoading?: boolean;
  onLogout?: () => void;
  lifecycleEnabled?: boolean;
  engagementEnabled?: boolean;
}) {
  const { theme, toggleTheme } = useTheme();
  const { locale, t } = useLocale();
  const [searchOpen, setSearchOpen] = useState(false);
  const [notifications, setNotifications] = useState<StoredNotification[]>([]);
  const [toasts, setToasts] = useState<StoredNotification[]>([]);
  const [notificationsLoading, setNotificationsLoading] = useState(true);
  const [notificationError, setNotificationError] = useState('');
  const [hasOrganizationLogo, setHasOrganizationLogo] = useState(false);
  const [organizationName, setOrganizationName] = useState(user?.organization?.name ?? '');
  const [setupProgress, setSetupProgress] = useState<SetupProgress | null>(null);
  useEffect(() => {
    const openSearch = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setSearchOpen(true);
      }
    };
    window.addEventListener('keydown', openSearch);
    return () => window.removeEventListener('keydown', openSearch);
  }, []);
  useEffect(() => {
    let active = true;
    setOrganizationName(user?.organization?.name ?? '');
    setSetupProgress(null);
    if (!user?.organization?.id) { setHasOrganizationLogo(false); return; }
    void apiFetch('/settings/organization/logo').then((response) => { if (active) setHasOrganizationLogo(response.ok); }).catch(() => { if (active) setHasOrganizationLogo(false); });
    void apiFetch('/settings/organization').then(async (response) => {
      if (!response.ok) return;
      const settings = await response.json() as { companyName?: string };
      if (active && typeof settings.companyName === 'string' && settings.companyName.trim()) setOrganizationName(settings.companyName.trim());
    }).catch(() => undefined);
    const loadSetupProgress = () => {
      if (user?.role !== 'org_admin') return;
      void apiFetch('/settings/setup-wizard', { cache: 'no-store' }).then(async (response) => {
        if (response.ok && active) setSetupProgress(await response.json() as SetupProgress);
      }).catch(() => undefined);
    };
    loadSetupProgress();
    window.addEventListener('organization-setup-readiness-invalidated', loadSetupProgress);
    const updateLogo = (event: Event) => setHasOrganizationLogo(Boolean((event as CustomEvent<string | null>).detail));
    window.addEventListener('company-logo-updated', updateLogo);
    return () => { active = false; window.removeEventListener('company-logo-updated', updateLogo); window.removeEventListener('organization-setup-readiness-invalidated', loadSetupProgress); };
  }, [user?.organization?.id, user?.organization?.name, user?.role]);
  const loadNotifications = useCallback(async () => {
    if (!user?.organization) { setNotificationsLoading(false); return; }
    setNotificationsLoading(true);
    try { const response = await apiFetch('/notifications'); if (!response.ok) throw new Error('Notifications are temporarily unavailable.'); setNotifications(await response.json()); setNotificationError(''); }
    catch { setNotificationError('Notifications are temporarily unavailable.'); }
    finally { setNotificationsLoading(false); }
  }, [user?.organization]);
  useEffect(() => {
    void loadNotifications();
    if (!user?.organization) return;
    let active = true;
    let socket: Socket | undefined;
    void import('socket.io-client').then(({ io }) => {
      if (!active) return;
      // Socket.IO reads the URL path as the namespace, so the /api-backend prefix must not be in it.
      socket = io(`${new URL(API).origin}/notifications`, { withCredentials: true, transports: ['websocket', 'polling'], reconnection: true });
      socket.on('connect', () => void loadNotifications());
      socket.on('notification', (item: StoredNotification) => {
        setNotifications((current) => current.some((n) => n.id === item.id) ? current : [item, ...current].slice(0, 100));
        setToasts((current) => [item, ...current].slice(0, 4));
        window.setTimeout(() => setToasts((current) => current.filter((toast) => toast.id !== item.id)), item.eventType.includes('ATTENDANCE') ? 20000 : 12000);
      });
    }).catch(() => {
      if (active) setNotificationError('Notifications are temporarily unavailable.');
    });
    return () => {
      active = false;
      socket?.removeAllListeners();
      socket?.disconnect();
    };
  }, [loadNotifications, user?.organization]);
  const markAllRead = async () => { await apiFetch('/notifications/read-all', { method: 'PATCH' }); setNotifications((prev) => prev.map((n) => ({ ...n, readAt: n.readAt ?? new Date().toISOString() }))); };
  const markRead = async (id: string) => { await apiFetch(`/notifications/${id}/read`, { method: 'PATCH' }); setNotifications((prev) => prev.map((n) => n.id === id ? { ...n, readAt: n.readAt ?? new Date().toISOString() } : n)); };

  const today = new Date().toLocaleDateString(locale === 'hi' ? 'hi-IN' : 'en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });

  return (
    <>
      <header className="sticky top-0 z-20 flex h-16 items-center gap-3 border-b border-border bg-card/95 px-4 backdrop-blur md:px-6">
        <button
          type="button"
          className="flex h-9 w-9 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-primary/40 md:hidden"
          aria-label="Toggle navigation"
          onClick={onMenuClick}
        >
          <IconMenu className="h-5 w-5" />
        </button>
        <button type="button" onClick={() => setSearchOpen(true)} aria-label="Open global search" className="flex h-9 w-9 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground sm:hidden">
          <IconSearch className="h-5 w-5" />
        </button>

        {user?.organization && <div className="flex min-w-0 shrink-0 items-center gap-2" aria-label={`${organizationName || user.organization.name} workspace`}>
          {hasOrganizationLogo
            ? <PrivateImage src={`${API_BASE_URL}/settings/organization/logo`} alt="" className="h-8 w-8 rounded-md object-contain" />
            : <DashboardBrandLogo user={user} className="h-6 w-20" />}
          <span title={organizationName || user.organization.name} className="hidden max-w-[28vw] truncate text-sm font-semibold text-foreground sm:block xl:max-w-96">{organizationName || user.organization.name}</span>
        </div>}

        <button
          type="button"
          onClick={() => setSearchOpen(true)}
          className="mx-auto hidden h-9 w-full max-w-md items-center gap-2 rounded-lg border border-border bg-muted/50 px-3 text-sm text-muted-foreground transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-primary/40 sm:flex md:max-w-xl"
          aria-label="Open global search"
        >
          <IconSearch className="h-4 w-4" />
          <span className="flex-1 text-left">{t('search')}</span>
          <kbd className="hidden rounded border border-border bg-card px-1.5 py-0.5 text-[10px] font-medium sm:inline">⌘K</kbd>
        </button>

        <div className="ml-auto flex items-center gap-2 sm:ml-0">
          {user?.role === 'org_admin' && setupProgress && !setupProgress.complete && <Link href="/setup" className="inline-flex rounded-lg border border-primary/30 bg-primary/5 px-2 py-2 text-[11px] font-semibold text-primary hover:bg-primary/10 sm:px-3 sm:text-xs">Setup <span className="ml-1 text-muted-foreground">{setupProgress.completionPercent}%</span></Link>}
          <span className="hidden text-xs font-medium text-muted-foreground lg:inline">{today}</span>
          <button
            type="button"
            onClick={toggleTheme}
            className="flex h-9 w-9 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-primary/40"
            aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
          >
            {theme === 'dark' ? <IconSun className="h-5 w-5" /> : <IconMoon className="h-5 w-5" />}
          </button>
          <Notifications
            notifications={notifications}
            onMarkAllRead={markAllRead}
            onMarkRead={markRead}
            error={notificationError}
            loading={notificationsLoading}
          />
          <ProfileMenu user={user} loading={authLoading && !user} onLogout={onLogout} />
        </div>
      </header>
      <GlobalSearch open={searchOpen} onClose={() => setSearchOpen(false)} user={user} lifecycleEnabled={lifecycleEnabled} engagementEnabled={engagementEnabled} />
      <div aria-live="polite" className="fixed bottom-4 right-4 z-[60] flex w-[min(24rem,calc(100vw-2rem))] flex-col gap-3">{toasts.map((item) => {
        const href = item.relatedEntityType === 'LeaveApplication' ? `/leave?application=${encodeURIComponent(item.relatedEntityId ?? '')}` : item.relatedEntityType === 'AttendanceRecord' ? '/attendance' : item.relatedEntityType === 'PayrollRecord' ? '/payroll' : item.relatedEntityType === 'OrganizationMembership' ? '/settings/account-access' : null;
        return <div key={item.id} className="animate-scale-in rounded-xl border border-border bg-card p-4 shadow-dropdown"><div className="flex items-start gap-3"><span className="mt-0.5 text-primary" aria-hidden="true">{item.eventType.includes('LEAVE') ? '◷' : item.eventType.includes('ATTENDANCE') ? '◉' : '●'}</span><div className="min-w-0 flex-1"><p className="text-sm font-semibold">{item.title}</p><p className="mt-1 text-xs text-muted-foreground">{item.message}</p><p className="mt-1 text-[11px] text-muted-foreground">{new Date(item.createdAt).toLocaleTimeString()}</p>{href && <Link href={href} onClick={() => setToasts((current) => current.filter((toast) => toast.id !== item.id))} className="mt-2 inline-block text-xs font-medium text-primary hover:underline">Open update</Link>}</div><button type="button" aria-label="Dismiss notification" onClick={() => setToasts((current) => current.filter((toast) => toast.id !== item.id))} className="rounded p-1 text-muted-foreground hover:bg-muted"><IconX className="h-4 w-4" /></button></div></div>;
      })}</div>
    </>
  );
}
