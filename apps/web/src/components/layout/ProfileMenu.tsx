'use client';

import { useEffect, useRef, useState } from 'react';

import Link from 'next/link';
import { AuthUser } from '@/lib/auth';
import { IconUser, IconChevronDown, IconLogOut, IconMail } from '@/components/ui/icons';
import { Avatar } from '@/components/ui/Avatar';
import { useLocale } from '@/components/providers/LocaleProvider';

export function ProfileMenu({ user, loading = false, onLogout }: { user?: AuthUser | null; loading?: boolean; onLogout?: () => void }) {
  const { t, locale, availableLocales, languageSwitcherEnabled, setLocale } = useLocale();
  const [open, setOpen] = useState(false);
  const [languageError, setLanguageError] = useState('');
  const ref = useRef<HTMLDivElement>(null);

  const displayName = loading ? '' : user
    ? user.firstName
      ? `${user.firstName} ${user.lastName}`.trim()
      : user.email.split('@')[0] ?? 'Guest'
    : 'Guest';
  const email = user?.email ?? '';
  const role = loading ? '' : user ? user.role ?? 'Member' : 'Guest';
  const organization = user?.organization;

  useEffect(() => {
    if (!open) return;
    const handler = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [open]);

  return (
    <div className="relative" ref={ref} aria-label="User profile">
      {loading ? <div aria-busy="true" aria-label="Loading account" className="flex h-10 items-center gap-2 px-1.5"><span className="h-8 w-8 animate-pulse rounded-full bg-muted"/><span className="hidden h-3 w-20 animate-pulse rounded bg-muted sm:block"/></div> : <>
      <button
        type="button"
        className="flex items-center gap-2 rounded-lg px-1.5 py-1 text-sm text-foreground transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-primary/40"
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={() => setOpen((prev) => !prev)}
      >
        <Avatar name={displayName} src={user?.avatarUrl} userId={user?.id} size="sm" className="h-8 w-8 bg-primary text-white" />
        <span className="hidden max-w-[140px] truncate sm:inline font-medium">{displayName}</span>
        <span className="hidden rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground sm:inline">
          {role}
        </span>
        <IconChevronDown className={`h-4 w-4 text-slate-400 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
      </button>

      {open && (
        <div className="absolute right-0 z-40 mt-2 w-64 animate-fade-in rounded-xl border border-border bg-card p-1 shadow-dropdown">
          <div className="px-3 py-2.5">
            <p className="truncate text-sm font-semibold text-foreground">{displayName}</p>
            {email && <p className="truncate text-xs text-muted-foreground">{email}</p>}
            {organization && (
              <p className="truncate text-xs text-muted-foreground">{organization.name}</p>
            )}
            <p className="truncate text-[11px] font-medium text-muted-foreground">{role}</p>
          </div>
          <div className="my-1 h-px bg-muted" />
          <div className="py-1" role="menu">
            <Link
              href="/profile"
              className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              onClick={() => setOpen(false)}
            >
              <IconUser className="h-4 w-4 shrink-0" aria-hidden="true" />
              {t('profile')}
            </Link>
            {user?.role !== 'employee' && <Link
              href="/settings"
              className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              onClick={() => setOpen(false)}
            >
              <IconMail className="h-4 w-4 shrink-0" aria-hidden="true" />
              {t('settings')}
            </Link>}
            {languageSwitcherEnabled && <label className="mx-2 my-1 block rounded-lg px-2 py-2 text-xs font-medium text-muted-foreground">{t('language')}<select aria-label={t('language')} value={locale} onChange={(event) => { setLanguageError(''); void setLocale(event.target.value as 'en' | 'hi').catch((cause: unknown) => setLanguageError(cause instanceof Error ? cause.message : 'Could not save language preference.')); }} className="mt-1.5 h-9 w-full rounded-md border border-border bg-background px-2 text-sm text-foreground"><option value="en" disabled={!availableLocales.includes('en')}>English</option><option value="hi" disabled={!availableLocales.includes('hi')}>हिन्दी</option></select>{languageError && <span role="alert" className="mt-1 block text-[11px] text-red-600">{languageError}</span>}</label>}
            <div className="my-1 h-px bg-muted" />
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onLogout?.();
              }}
              className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm text-red-600 transition-colors hover:bg-red-50 hover:text-red-700"
            >
              <IconLogOut className="h-4 w-4 shrink-0" aria-hidden="true" />
              {t('logout')}
            </button>
          </div>
        </div>
      )}
      </>}
    </div>
  );
}

