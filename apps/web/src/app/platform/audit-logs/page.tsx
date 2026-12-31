'use client';

import { useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import * as P from '@/lib/platform';

const shortId = (id: string) => id.length > 16 ? `${id.slice(0, 8)}…${id.slice(-5)}` : id;

export default function PlatformAuditLogsPage() {
  const searchParams = useSearchParams();
  const [logs, setLogs] = useState<P.PlatformAuditLog[]>([]);
  const [search, setSearch] = useState(() => searchParams?.get('search') ?? '');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<P.PlatformAuditLog | null>(null);
  const [copiedId, setCopiedId] = useState('');
  const [copyError, setCopyError] = useState('');

  const load = async () => {
    setLoading(true); setError(null);
    try { const res = await P.fetchAuditLogs({ search, page: 1, pageSize: 50 }); setLogs(res.data); }
    catch (err) { setError(err instanceof Error ? err.message : 'Failed to load audit logs'); }
    finally { setLoading(false); }
  };
  useEffect(() => { void load(); }, []);
  useEffect(() => { const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setSelected(null); }; window.addEventListener('keydown', onKey); return () => window.removeEventListener('keydown', onKey); }, []);

  const copyId = async (event: React.MouseEvent, id: string) => {
    event.stopPropagation();
    try { await navigator.clipboard.writeText(id); setCopiedId(id); setCopyError(''); window.setTimeout(() => setCopiedId(''), 1800); }
    catch { setCopiedId(''); setCopyError(`Could not copy ${shortId(id)}. Select it in the detail view.`); }
  };
  const context = (log: P.PlatformAuditLog) => log.entityType.toLowerCase() === 'organization' && log.organization ? log.organization.name : log.entityType.toLowerCase() === 'user' && log.userId === log.entityId && log.user ? log.user.email : null;
  const metadata = selected ? JSON.stringify(selected.metadata ?? { oldValues: selected.oldValues ?? null, newValues: selected.newValues ?? null }, null, 2) : '';

  return <div className="space-y-6">
    <div><h1 className="text-2xl font-semibold tracking-tight text-foreground">Audit logs</h1><p className="mt-1 text-sm text-muted-foreground">Platform actions and their recorded context.</p></div>
    {error && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}
    {copyError && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{copyError}</div>}
    <form onSubmit={(event) => { event.preventDefault(); void load(); }} className="flex gap-3"><input placeholder="Search action or entity" value={search} onChange={(e) => setSearch(e.target.value)} className="min-w-0 rounded-lg border border-border bg-background px-3 py-2 text-sm" /><button type="submit" disabled={loading} className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-white disabled:opacity-50">Search</button></form>
    <div className="overflow-hidden rounded-xl border border-border bg-card shadow-sm">
      {loading ? <div role="status" className="px-4 py-8 text-sm text-muted-foreground">Loading audit logs…</div> : logs.length === 0 ? <div className="px-4 py-8 text-sm text-muted-foreground">No audit logs.</div> : <div className="overflow-x-auto"><table className="min-w-full text-left text-sm"><thead className="bg-muted/60 text-xs uppercase tracking-wider text-muted-foreground"><tr><th className="px-4 py-3">Action</th><th className="px-4 py-3">Entity</th><th className="px-4 py-3">Entity ID</th><th className="px-4 py-3">Time</th></tr></thead><tbody className="divide-y divide-border">{logs.map((log) => <tr key={log.id} tabIndex={0} role="button" onClick={() => setSelected(log)} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setSelected(log); } }} className="cursor-pointer hover:bg-muted/40 focus:bg-muted/40 focus:outline-none"><td className="px-4 py-3 font-medium">{log.action}<span className="mt-1 block text-xs text-muted-foreground">{log.user ? `${log.user.firstName ?? ''} ${log.user.lastName ?? ''}`.trim() || log.user.email : 'System'}</span></td><td className="px-4 py-3">{log.entityType}{context(log) && <span className="ml-2 text-xs text-muted-foreground">· {context(log)}</span>}</td><td className="px-4 py-3"><span title={log.entityId} className="font-mono text-xs">{shortId(log.entityId)}</span><button type="button" onClick={(event) => void copyId(event, log.entityId)} className="ml-2 rounded px-2 py-1 text-xs text-primary hover:bg-primary/10">{copiedId === log.entityId ? 'Copied' : 'Copy ID'}</button></td><td className="whitespace-nowrap px-4 py-3 text-muted-foreground">{new Date(log.createdAt).toLocaleString()}</td></tr>)}</tbody></table></div>}
    </div>
    {selected && <div className="fixed inset-0 z-[80] flex justify-end bg-slate-950/40" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setSelected(null); }}><aside role="dialog" aria-modal="true" aria-labelledby="audit-detail-title" className="h-full w-full max-w-xl overflow-y-auto border-l border-border bg-card p-5 shadow-2xl sm:p-7"><div className="flex items-start justify-between gap-4"><div><p className="text-xs font-semibold uppercase tracking-wider text-primary">Audit event</p><h2 id="audit-detail-title" className="mt-1 text-xl font-semibold">{selected.action}</h2></div><button type="button" onClick={() => setSelected(null)} className="rounded-lg border border-border px-3 py-1.5 text-sm">Close</button></div><dl className="mt-6 grid gap-4 sm:grid-cols-2">{[['Actor', selected.user ? `${selected.user.firstName ?? ''} ${selected.user.lastName ?? ''}`.trim() || selected.user.email : 'System'], ['Actor email', selected.user?.email ?? '—'], ['Timestamp', new Date(selected.createdAt).toLocaleString()], ['Entity type', selected.entityType], ['Entity ID', selected.entityId], ['IP address', selected.ipAddress ?? '—']].map(([label, value]) => <div key={label} className="min-w-0"><dt className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{label}</dt><dd className="mt-1 break-all text-sm text-foreground">{value}</dd></div>)}</dl><div className="mt-6"><div className="mb-2 flex items-center justify-between"><h3 className="text-sm font-semibold">Metadata and payload</h3><button type="button" onClick={(event) => void copyId(event, selected.entityId)} className="text-xs text-primary">Copy entity ID</button></div><pre className="max-h-[55vh] overflow-auto whitespace-pre-wrap break-words rounded-xl bg-muted/60 p-3 text-xs">{metadata || 'No metadata recorded.'}</pre></div></aside></div>}
  </div>;
}
