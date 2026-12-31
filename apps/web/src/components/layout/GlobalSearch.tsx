'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Activity, Briefcase, Building2, Calendar, DollarSign, FileText, GraduationCap, Laptop, LifeBuoy, Loader2, Search, Users, X } from 'lucide-react';
import { apiFetch } from '@/lib/http';

type SearchItem = { id: string; category: string; title: string; description: string; href: string; date?: string; status?: string };
type SearchResponse = { items: SearchItem[]; total: number; page: number; limit: number; hasMore: boolean; partial?: boolean };
const LABELS: Record<string, string> = { employees: 'Employees', attendance: 'Attendance', leave: 'Leave', payroll: 'Payroll', recruitment: 'Recruitment', documents: 'Documents', projects: 'Projects & Tasks', vendors: 'Vendors', assets: 'Assets', helpdesk: 'Helpdesk', training: 'Training', lifecycle: 'Onboarding & Offboarding', settings: 'Organization', subscription: 'Subscription', organizations: 'Organizations', platform_users: 'Platform users', audit_logs: 'Audit logs', departments: 'Departments', designations: 'Designations' };
const ICONS: Record<string, typeof Search> = { employees: Users, attendance: Calendar, leave: FileText, payroll: DollarSign, recruitment: Briefcase, documents: FileText, projects: Briefcase, vendors: Building2, assets: Laptop, helpdesk: LifeBuoy, training: GraduationCap, lifecycle: Users, settings: Building2, subscription: DollarSign, organizations: Building2, platform_users: Users, audit_logs: FileText, departments: Building2, designations: Users };
const RECENTS_KEY = 'people-pilot.global-search.recent';

function readRecents(): string[] { try { const value = JSON.parse(localStorage.getItem(RECENTS_KEY) ?? '[]'); return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string').slice(0, 5) : []; } catch { return []; } }
function saveRecent(value: string) { try { localStorage.setItem(RECENTS_KEY, JSON.stringify([value, ...readRecents().filter((item) => item !== value)].slice(0, 5))); } catch { /* storage can be disabled */ } }
function Highlight({ text, query }: { text: string; query: string }) {
  if (!query) return <>{text}</>;
  const parts = text.split(new RegExp(`(${query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'ig'));
  return <>{parts.map((part, index) => part.toLocaleLowerCase() === query.toLocaleLowerCase() ? <mark key={index} className="rounded bg-primary/15 text-inherit">{part}</mark> : part)}</>;
}

export function GlobalSearch({ open, onClose, platform = false }: { open: boolean; onClose: () => void; platform?: boolean; user?: unknown; lifecycleEnabled?: boolean; engagementEnabled?: boolean }) {
  const router = useRouter();
  const [query, setQuery] = useState('');
  const [items, setItems] = useState<SearchItem[]>([]);
  const [recent, setRecent] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [partial, setPartial] = useState(false);
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const flattened = useMemo(() => items, [items]);
  const grouped = useMemo(() => items.reduce<Record<string, SearchItem[]>>((groups, item) => { (groups[item.category] ??= []).push(item); return groups; }, {}), [items]);
  const navigate = useCallback((href: string) => { const value = query.trim(); if (value) saveRecent(value); onClose(); router.push(href); }, [onClose, query, router]);

  useEffect(() => { if (open) { setRecent(readRecents()); setQuery(''); setItems([]); setError(''); setActive(0); requestAnimationFrame(() => inputRef.current?.focus()); } }, [open]);
  useEffect(() => {
    const normalized = query.trim();
    setActive(0);
    if (normalized.length < 3) { setItems([]); setLoading(false); setError(''); return; }
    const controller = new AbortController();
    setItems([]);
    setLoading(true); setError('');
    const timer = window.setTimeout(async () => {
      try {
        const endpoint = platform ? '/global-search/platform' : '/global-search';
        const response = await apiFetch(`${endpoint}?q=${encodeURIComponent(normalized)}&limit=10&page=1`, { signal: controller.signal });
        if (!response.ok) throw new Error('Search is temporarily unavailable.');
        const data = await response.json() as SearchResponse;
        if (!controller.signal.aborted) { setItems(data.items); setPartial(data.partial ?? false); }
      } catch (cause) {
        if (!controller.signal.aborted) { setItems([]); setError(cause instanceof Error ? cause.message : 'Search is temporarily unavailable.'); }
      } finally { if (!controller.signal.aborted) setLoading(false); }
    }, 300);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [platform, query]);
  useEffect(() => { if (!open) return; const closeOnOutside = (event: PointerEvent) => { if (event.target instanceof Node && !dialogRef.current?.contains(event.target)) onClose(); }; window.addEventListener('pointerdown', closeOnOutside); return () => window.removeEventListener('pointerdown', closeOnOutside); }, [onClose, open]);

  if (!open) return null;
  const openActive = () => { const item = flattened[active]; if (item) navigate(item.href); else if (query.trim().length >= 3) navigate(`${platform ? '/platform/search' : '/search'}?q=${encodeURIComponent(query.trim())}`); };
  return <div className="fixed inset-0 z-[70] bg-slate-950/35 px-3 pt-[8vh] backdrop-blur-[2px] sm:px-5" role="dialog" aria-modal="true" aria-label="Global search">
    <div ref={dialogRef} className="mx-auto w-full max-w-2xl overflow-hidden rounded-2xl border border-border bg-card shadow-dropdown">
      <div className="flex items-center gap-3 border-b border-border px-4 py-3.5"><Search className="h-5 w-5 shrink-0 text-muted-foreground" /><input ref={inputRef} value={query} onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => { if (event.key === 'Escape') onClose(); if (event.key === 'ArrowDown') { event.preventDefault(); setActive((index) => Math.min(index + 1, flattened.length)); } if (event.key === 'ArrowUp') { event.preventDefault(); setActive((index) => Math.max(index - 1, 0)); } if (event.key === 'Enter') { event.preventDefault(); openActive(); } }} placeholder="Search employees, leave, payroll, and more…" className="min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground" aria-label="Search records" aria-controls="global-search-results" aria-activedescendant={flattened[active] ? `global-result-${active}` : undefined} /><kbd className="hidden rounded border border-border px-1.5 py-0.5 text-[10px] text-muted-foreground sm:inline">ESC</kbd><button type="button" aria-label="Close search" onClick={onClose} className="rounded-md p-1.5 text-muted-foreground hover:bg-muted"><X className="h-4 w-4" /></button></div>
      <div id="global-search-results" className="max-h-[65vh] min-h-32 overflow-y-auto p-2" role="listbox">
        {query.trim().length < 3 ? <div className="p-3">{recent.length ? <><p className="mb-2 px-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Recent searches</p>{recent.map((term) => <button key={term} type="button" onClick={() => setQuery(term)} className="block w-full rounded-lg px-3 py-2 text-left text-sm text-foreground hover:bg-muted">{term}</button>)}</> : <p className="px-3 py-7 text-center text-sm text-muted-foreground">Type at least 3 characters to search records.</p>}</div> : <>
          {loading && <div role="status" className="flex items-center gap-2 px-3 py-3 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Searching your workspace…</div>}
          {!loading && error && <p role="alert" className="px-3 py-8 text-center text-sm text-destructive">{error}</p>}
          {!loading && !error && partial && <p className="mx-2 mb-2 rounded-lg bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">Some search categories are temporarily unavailable.</p>}
          {!loading && !error && items.length === 0 && <div className="px-3 py-9 text-center"><Activity className="mx-auto mb-2 h-5 w-5 text-muted-foreground" /><p className="text-sm font-medium">No matching records</p><p className="mt-1 text-xs text-muted-foreground">Try a name, email, employee ID, or record title.</p></div>}
          {!loading && !error && Object.entries(grouped).map(([category, records]) => { const Icon = ICONS[category] ?? Search; return <section key={category} className="py-1"><h2 className="px-3 py-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{LABELS[category] ?? category}</h2>{records.map((item) => { const index = flattened.indexOf(item); return <button key={`${item.category}-${item.id}`} id={`global-result-${index}`} role="option" aria-selected={active === index} type="button" onMouseEnter={() => setActive(index)} onClick={() => navigate(item.href)} className={`flex w-full items-start gap-3 rounded-xl px-3 py-2.5 text-left transition-colors ${active === index ? 'bg-muted' : 'hover:bg-muted/70'}`}><span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary"><Icon className="h-4 w-4" /></span><span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium text-foreground"><Highlight text={item.title} query={query.trim()} /></span><span className="mt-0.5 block truncate text-xs text-muted-foreground"><Highlight text={item.description} query={query.trim()} /></span></span><span className="flex shrink-0 flex-col items-end gap-1">{item.status && <span className="max-w-24 truncate rounded-full bg-muted px-2 py-0.5 text-[10px] text-muted-foreground">{item.status}</span>}{item.date && <time className="text-[10px] text-muted-foreground">{new Date(item.date).toLocaleDateString()}</time>}</span></button>; })}</section>; })}
          {items.length > 0 && <button type="button" onClick={() => navigate(`${platform ? '/platform/search' : '/search'}?q=${encodeURIComponent(query.trim())}`)} className="mt-1 w-full border-t border-border px-3 py-3 text-left text-sm font-medium text-primary hover:bg-muted">View all results for “{query.trim()}” <span className="float-right text-xs text-muted-foreground">Enter</span></button>}
        </>}
      </div>
      <footer className="flex items-center justify-between border-t border-border px-4 py-2.5 text-[10px] text-muted-foreground"><span>Search results follow your access permissions.</span><span>↑ ↓ Navigate · Enter Open · Esc Close</span></footer>
    </div>
  </div>;
}
