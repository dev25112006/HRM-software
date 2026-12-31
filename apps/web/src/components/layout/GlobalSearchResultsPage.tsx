'use client';

import { Suspense, useEffect, useMemo, useState } from 'react';
import { useSearchParams, useRouter, usePathname } from 'next/navigation';
import { Search, Loader2, ChevronLeft, ChevronRight } from 'lucide-react';
import { apiFetch } from '@/lib/http';

type Item = { id: string; category: string; title: string; description: string; href: string; status?: string; date?: string };
type ResultPage = { items: Item[]; total: number; page: number; limit: number; hasMore: boolean; partial?: boolean };
const categories = ['employees', 'attendance', 'leave', 'payroll', 'recruitment', 'documents', 'projects', 'vendors', 'assets', 'helpdesk', 'training', 'lifecycle', 'settings', 'subscription', 'organizations', 'platform_users', 'audit_logs', 'departments', 'designations'];
const labels: Record<string, string> = { employees: 'Employees', attendance: 'Attendance', leave: 'Leave', payroll: 'Payroll', recruitment: 'Recruitment', documents: 'Documents', projects: 'Projects & Tasks', vendors: 'Vendors', assets: 'Assets', helpdesk: 'Helpdesk', training: 'Training', lifecycle: 'Onboarding & Offboarding', settings: 'Organization', subscription: 'Subscription', organizations: 'Organizations', platform_users: 'Platform users', audit_logs: 'Audit logs', departments: 'Departments', designations: 'Designations' };

function SearchResults() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const platform = pathname?.startsWith('/platform/') ?? false;
  const q = params?.get('q') ?? '';
  const page = Math.max(1, Number(params?.get('page')) || 1);
  const category = params?.get('category') ?? '';
  const [data, setData] = useState<ResultPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController(); setLoading(true); setError('');
    void apiFetch(`${platform ? '/global-search/platform' : '/global-search'}?q=${encodeURIComponent(q)}&page=${page}&limit=20${!platform && category ? `&category=${encodeURIComponent(category)}` : ''}`, { signal: controller.signal }).then(async (response) => { if (!response.ok) throw new Error('Search results are unavailable.'); return response.json() as Promise<ResultPage>; }).then((value) => { if (!controller.signal.aborted) setData(value); }).catch((cause: unknown) => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Search results are unavailable.'); }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [category, page, platform, q]);
  const totalPages = useMemo(() => data ? Math.max(page, Math.ceil(data.total / data.limit)) : page, [data, page]);
  const update = (next: { page?: number; category?: string }) => { const nextParams = new URLSearchParams(params?.toString() ?? ''); if (next.page) nextParams.set('page', String(next.page)); else if (next.category !== undefined) { if (next.category) nextParams.set('category', next.category); else nextParams.delete('category'); nextParams.set('page', '1'); } router.replace(`${platform ? '/platform/search' : '/search'}?${nextParams.toString()}`); };
  return <main className="mx-auto w-full max-w-6xl px-4 py-8 md:px-8"><div className="mb-7"><p className="text-xs font-semibold uppercase tracking-[0.16em] text-primary">{platform ? 'Platform' : 'Workspace'}</p><h1 className="mt-2 text-2xl font-semibold text-foreground">Search results</h1><p className="mt-1 text-sm text-muted-foreground">Results for “{q}” across records you can access.</p></div>
    <div className="mb-5 flex flex-col gap-3 rounded-xl border border-border bg-card p-4 sm:flex-row sm:items-center sm:justify-between"><div className="flex items-center gap-2 text-sm text-muted-foreground"><Search className="h-4 w-4" />{loading ? 'Searching…' : `${data?.total ?? 0} result${data?.total === 1 ? '' : 's'}`}</div>{!platform && <select value={category} onChange={(event) => update({ category: event.target.value })} className="rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground"><option value="">All categories</option>{categories.map((item) => <option key={item} value={item}>{labels[item]}</option>)}</select>}</div>
    {loading && <div role="status" className="flex items-center justify-center gap-2 rounded-xl border border-border bg-card py-16 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Searching records…</div>}
    {!loading && error && <div role="alert" className="rounded-xl border border-destructive/30 bg-card p-8 text-center text-sm text-destructive">{error}</div>}
    {!loading && !error && data?.partial && <p className="mb-3 rounded-lg bg-amber-500/10 px-4 py-3 text-sm text-amber-800 dark:text-amber-200">Some search categories are temporarily unavailable.</p>}
    {!loading && !error && data?.items.length === 0 && <div className="rounded-xl border border-border bg-card p-12 text-center"><Search className="mx-auto mb-3 h-6 w-6 text-muted-foreground" /><h2 className="font-medium">No matching records</h2><p className="mt-1 text-sm text-muted-foreground">Try a different name, email, employee ID, or title.</p></div>}
    {!loading && !error && data && data.items.length > 0 && <><div className="space-y-3">{data.items.map((item) => <button key={`${item.category}-${item.id}`} type="button" onClick={() => router.push(item.href)} className="flex w-full items-center gap-4 rounded-xl border border-border bg-card p-4 text-left transition-colors hover:border-primary/30 hover:bg-muted/40"><span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary"><Search className="h-4 w-4" /></span><span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold text-foreground">{item.title}</span><span className="mt-1 block truncate text-xs text-muted-foreground">{item.description}</span></span><span className="flex shrink-0 flex-col items-end gap-1"><span className="text-[11px] font-medium text-primary">{labels[item.category] ?? item.category}</span>{item.status && <span className="text-[10px] text-muted-foreground">{item.status}</span>}</span></button>)}</div><nav aria-label="Search results pages" className="mt-6 flex items-center justify-between"><button type="button" disabled={page <= 1} onClick={() => update({ page: page - 1 })} className="inline-flex items-center gap-1 rounded-lg border border-border px-3 py-2 text-sm disabled:opacity-40"><ChevronLeft className="h-4 w-4" />Previous</button><span className="text-xs text-muted-foreground">Page {page}{data.hasMore ? ` · More results available` : totalPages > 1 ? ` of ${totalPages}` : ''}</span><button type="button" disabled={!data.hasMore} onClick={() => update({ page: page + 1 })} className="inline-flex items-center gap-1 rounded-lg border border-border px-3 py-2 text-sm disabled:opacity-40">Next<ChevronRight className="h-4 w-4" /></button></nav></>}
  </main>;
}

export function GlobalSearchResultsPage() { return <Suspense fallback={<div className="p-12 text-center text-sm text-muted-foreground">Loading search…</div>}><SearchResults /></Suspense>; }
export default GlobalSearchResultsPage;
