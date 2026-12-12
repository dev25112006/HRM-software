'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, Gift, Megaphone } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { useEngagementAccess } from '@/lib/engagement-access-context';
import { EngagementFeed, fetchEngagementFeed } from '@/lib/engagement';

export function EngagementDashboardSection() {
  const { state, subscriptionStatus } = useEngagementAccess();
  const [feed, setFeed] = useState<EngagementFeed | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (state !== 'allowed') { setFeed(null); return; }
    let active = true;
    void fetchEngagementFeed({ limit: 5 }).then((data) => { if (active) setFeed(data); })
      .catch((cause: unknown) => { if (active) setError(cause instanceof Error ? cause.message : 'Engagement updates could not be loaded.'); });
    return () => { active = false; };
  }, [state]);
  if (state !== 'allowed') return null;
  return <section className="overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
    <div className="flex flex-wrap items-center justify-between gap-4 border-b border-border px-5 py-4 sm:px-6"><div><div className="flex flex-wrap items-center gap-2"><h2 className="text-lg font-semibold">Engagement &amp; Culture</h2><Badge variant="success">Enterprise{subscriptionStatus === 'TRIAL' ? ' trial' : ''}</Badge></div><p className="mt-1 text-sm text-muted-foreground">Company updates, celebrations, and birthdays.</p></div><Link href="/engagement" className="inline-flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm font-medium hover:bg-muted">View all <ArrowRight className="h-4 w-4" aria-hidden="true" /></Link></div>
    {error && <p role="alert" className="px-5 py-3 text-sm text-red-700">{error}</p>}
    {!feed && !error && <div aria-busy="true" className="m-5 h-24 animate-pulse rounded-xl bg-muted" />}
    {feed && <div className="grid gap-5 p-5 sm:p-6 lg:grid-cols-[1.4fr_1fr]"><div className="space-y-3">{feed.data.slice(0, 2).map((post) => <article key={post.id} className="flex gap-3 rounded-xl border border-border p-4"><span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-blue-700 dark:text-blue-300"><Megaphone className="h-5 w-5" aria-hidden="true" /></span><div className="min-w-0 flex-1"><p className="text-sm font-semibold">{post.title}</p><p className="mt-1 line-clamp-2 text-sm text-muted-foreground">{post.content}</p></div></article>)}{!feed.data.length && <p className="rounded-xl border border-dashed border-border p-5 text-sm text-muted-foreground">No published company updates yet.</p>}</div><div className="rounded-xl bg-muted/50 p-4"><div className="flex items-center gap-2"><Gift className="h-4 w-4 text-rose-600 dark:text-rose-400" aria-hidden="true" /><h3 className="text-sm font-semibold">Upcoming birthdays</h3></div><ul className="mt-3 space-y-3">{feed.birthdays.slice(0, 3).map((birthday) => <li key={birthday.id} className="flex items-center justify-between gap-3 text-sm"><span className="min-w-0 truncate font-medium">{birthday.employeeName}</span><time className="shrink-0 text-xs text-muted-foreground">{new Date(`${birthday.date}T00:00:00`).toLocaleDateString()}</time></li>)}{!feed.birthdays.length && <li className="text-sm text-muted-foreground">No upcoming birthdays.</li>}</ul></div></div>}
  </section>;
}
