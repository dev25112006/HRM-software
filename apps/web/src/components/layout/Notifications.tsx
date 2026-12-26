'use client';

import { useState } from 'react';
import { IconBell, IconBellOff, IconCheck } from '@/components/ui/icons';
import Link from 'next/link';

export interface Notification {
  id: string;
  title: string;
  message: string;
  eventType: string;
  createdAt: string;
  readAt: string | null;
  relatedEntityType?: string | null;
  relatedEntityId?: string | null;
}

export function Notifications({
  notifications,
  onMarkAllRead,
  onMarkRead,
  error,
  loading,
}: {
  notifications: Notification[];
  onMarkAllRead?: () => void;
  onMarkRead?: (id: string) => void;
  error?: string;
  loading?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const unreadCount = notifications.filter((n) => !n.readAt).length;

  const eventHref = (n: Notification) => n.relatedEntityType === 'LeaveApplication' ? `/leave?application=${encodeURIComponent(n.relatedEntityId ?? '')}` : n.relatedEntityType === 'AttendanceRecord' ? '/attendance' : n.relatedEntityType === 'OrganizationMembership' ? '/settings/account-access' : null;

  return (
    <div className="relative" aria-label="Notifications">
      <button
        type="button"
        className="relative flex h-9 w-9 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-primary/40 transition-colors"
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen((prev) => !prev)}
      >
        {unreadCount > 0 ? <IconBell className="h-5 w-5" /> : <IconBellOff className="h-5 w-5" />}
        {unreadCount > 0 && (
          <span className="absolute right-1 top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-danger px-1 text-[10px] font-semibold text-white">
            {unreadCount > 9 ? '9+' : unreadCount}
          </span>
        )}
        <span className="sr-only">{unreadCount} unread notifications</span>
      </button>

      {open && (
        <>
          <button type="button" className="fixed inset-0 z-30 cursor-default" aria-label="Close" onClick={() => setOpen(false)} />
          <div className="absolute right-0 z-40 mt-2 w-[min(22rem,calc(100vw-2rem))] animate-scale-in overflow-hidden rounded-xl border border-border bg-card shadow-dropdown">
            <div className="flex items-center justify-between border-b border-border px-4 py-3">
              <div>
                <h3 className="text-sm font-semibold text-foreground">Notifications</h3>
                <p className="text-xs text-muted-foreground">{unreadCount} unread</p>
              </div>
              {unreadCount > 0 && onMarkAllRead && (
                <button
                  type="button"
                  className="text-xs font-medium text-primary hover:underline"
                  onClick={() => {
                    onMarkAllRead();
                  }}
                >
                  Mark all read
                </button>
              )}
            </div>
            <div className="max-h-96 overflow-y-auto">
              {error && <p role="alert" className="px-4 py-3 text-sm text-danger">{error}</p>}
              {loading ? (
                <div aria-busy="true" aria-label="Notifications" className="space-y-3 px-4 py-4">
                  {Array.from({ length: 4 }, (_, index) => <div key={index} aria-hidden="true" className="flex gap-3 rounded-md border-b border-border py-2">
                    <span className="h-2 w-2 shrink-0 animate-pulse motion-reduce:animate-none rounded-full bg-muted" />
                    <span className="min-w-0 flex-1 space-y-2"><span className="block h-3 w-3/4 animate-pulse motion-reduce:animate-none rounded bg-muted" /><span className="block h-3 w-full animate-pulse motion-reduce:animate-none rounded bg-muted" /><span className="block h-2 w-1/3 animate-pulse motion-reduce:animate-none rounded bg-muted" /></span>
                  </div>)}
                </div>
              ) : notifications.length === 0 ? (
                <div className="px-4 py-8 text-center text-sm text-muted-foreground">No notifications.</div>
              ) : (
                <ul>{notifications.map((n) => {
                  const href = eventHref(n);
                  return <li key={n.id}><div className={`flex items-start gap-3 px-4 py-3 ${!n.readAt ? 'bg-primary/5' : 'hover:bg-muted'}`}>
                    <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${!n.readAt ? 'bg-primary' : 'bg-transparent'}`} />
                    <div className="min-w-0 flex-1">
                      {href ? <Link href={href} onClick={() => { onMarkRead?.(n.id); setOpen(false); }} className="text-sm font-medium text-foreground hover:underline">{n.title}</Link> : <p className="text-sm font-medium text-foreground">{n.title}</p>}
                      <p className="text-xs text-muted-foreground">{n.message}</p>
                      <p className="mt-1 text-[11px] text-muted-foreground">{new Date(n.createdAt).toLocaleString()}</p>
                    </div>
                    {!n.readAt && <button type="button" onClick={() => onMarkRead?.(n.id)} className="text-xs text-primary hover:underline">Read</button>}
                    {n.readAt && <IconCheck className="mt-1 h-3.5 w-3.5 text-muted-foreground" />}
                  </div></li>;
                })}</ul>
              )}
            </div>
            <div className="border-t border-border px-4 py-2 text-right"><Link href="/notifications" onClick={() => setOpen(false)} className="text-xs font-medium text-primary hover:underline">View notification history</Link></div>
          </div>
        </>
      )}
    </div>
  );
}
