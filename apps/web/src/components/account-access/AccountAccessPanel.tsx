'use client';

import { useCallback, useEffect, useState } from 'react';
import { LayoutGrid, List } from 'lucide-react';
import { apiFetch } from '@/lib/http';
import { resolveAvatarUrl } from '@/lib/http';
import { PrivateImage } from '@/components/PrivateImage';
import { fetchMe, type AuthUser } from '@/lib/auth';

type AccessRow = { userId: string; employeeId: string | null; department: string | null; employmentStatus: string | null; accountAccessStatus: 'ACTIVE' | 'BLOCKED'; accountStatus: string; invitationStatus: string; invitationDeliveryStatus: string; welcomeDeliveryStatus: string; invitationSentAt: string | null; welcomeSentAt: string | null; invitationExpiresAt: string | null; lastLoginAt: string | null; accountCreatedAt: string; blockedAt: string | null; blockingReason: string | null; blockedBy: { firstName: string; lastName: string } | null; role: { key: string; name: string } | null; user: { firstName: string; lastName: string; email: string; avatarUrl: string | null } };
type HistoryRow = { id: string; action: 'BLOCK' | 'UNBLOCK'; reason: string | null; createdAt: string; actorUser: { firstName: string; lastName: string }; targetUser: { firstName: string; lastName: string; email: string } };

export function AccountAccessPanel() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [rows, setRows] = useState<AccessRow[]>([]);
  const [history, setHistory] = useState<HistoryRow[]>([]);
  const [target, setTarget] = useState<AccessRow | null>(null);
  const [reason, setReason] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [viewMode, setViewMode] = useState<'list' | 'grid'>('list');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [detail, setDetail] = useState<AccessRow | null>(null);
  const canManage = user?.role === 'org_admin' || user?.role === 'hr_manager';

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const [accessResponse, historyResponse] = await Promise.all([apiFetch('/account-access'), apiFetch('/account-access/history')]);
      if (!accessResponse.ok || !historyResponse.ok) throw new Error('You do not have permission to view account access, or the service is unavailable.');
      setRows(await accessResponse.json()); setHistory(await historyResponse.json());
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Unable to load account access.'); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void fetchMe().then(setUser).catch(() => setError('Please sign in to manage account access.')); }, []);
  useEffect(() => { if (canManage) void load(); }, [canManage, load]);

  const submit = async () => {
    if (!target) return;
    setBusy(true); setError(''); setMessage('');
    try {
      const blocked = target.accountAccessStatus === 'BLOCKED';
      const response = await apiFetch(`/account-access/${target.userId}/${blocked ? 'unblock' : 'block'}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: blocked ? undefined : JSON.stringify({ reason }) });
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(typeof body?.message === 'string' ? body.message : 'Unable to update account access.');
      setMessage(blocked ? 'Account access restored.' : 'Account blocked. Existing sessions were revoked.'); setTarget(null); setReason(''); await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Unable to update account access.'); }
    finally { setBusy(false); }
  };

  const runAccountAction = async (row: AccessRow, action: 'invitation' | 'password-reset') => {
    const prompt = action === 'invitation' ? 'Send a new activation invitation? Any prior pending activation link will stop working.' : 'Send a secure password reset link to this employee?';
    if (!window.confirm(prompt)) return;
    setBusy(true); setError(''); setMessage('');
    try {
      const response = await apiFetch(`/account-access/${row.userId}/${action}`, { method: 'POST' });
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(typeof body?.message === 'string' ? body.message : 'Unable to complete the account action.');
      setMessage(action === 'invitation' ? body?.status === 'QUEUED' ? 'Activation invitation queued for delivery.' : body?.status === 'SENT' ? 'Activation invitation sent.' : body?.status === 'DISABLED' ? 'Activation email is disabled in Email Management. Enable the account access notification and resend.' : 'Invitation delivery failed. Check email configuration and retry.' : 'Password reset request accepted. The employee will receive a secure reset link when email delivery completes.');
      await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Unable to complete the account action.'); }
    finally { setBusy(false); }
  };

  const toggleMembership = async (row: AccessRow) => {
    const activate = row.accountStatus === 'DEACTIVATED';
    const reason = activate ? undefined : window.prompt('Reason for deactivating this employee account (required):')?.trim();
    if (!activate && (!reason || reason.length < 3)) return;
    if (activate && !window.confirm('Reactivate this employee account for this organization?')) return;
    setBusy(true); setError(''); setMessage('');
    try {
      const response = await apiFetch(`/account-access/${row.userId}/${activate ? 'reactivate' : 'deactivate'}`, { method: 'POST', headers: activate ? undefined : { 'Content-Type': 'application/json' }, body: activate ? undefined : JSON.stringify({ reason }) });
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(typeof body?.message === 'string' ? body.message : 'Unable to update this organization account.');
      setMessage(activate ? 'Organization account reactivated.' : 'Organization account deactivated. Its active sessions were revoked.');
      await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Unable to update this organization account.'); }
    finally { setBusy(false); }
  };

  const visibleRows = rows.filter((row) => {
    const query = search.trim().toLowerCase();
    const matchesSearch = !query || `${row.user.firstName} ${row.user.lastName} ${row.user.email} ${row.employeeId ?? ''} ${row.department ?? ''}`.toLowerCase().includes(query);
    const matchesStatus = statusFilter === 'ALL' || row.invitationStatus === statusFilter || row.accountStatus === statusFilter || (statusFilter === 'INVITATION_FAILED' && row.invitationDeliveryStatus === 'FAILED');
    return matchesSearch && matchesStatus;
  });
  const pageCount = Math.max(1, Math.ceil(visibleRows.length / pageSize));
  const pageRows = visibleRows.slice((page - 1) * pageSize, page * pageSize);

  if (!canManage) return <section className="rounded-xl border border-border bg-card p-6"><h1 className="text-xl font-semibold">Account access</h1><p className="mt-2 text-sm text-muted-foreground">Only organization administrators and HR managers can access this area.</p></section>;

  return <section className={`space-y-5 ${viewMode === 'grid' ? 'account-access-grid' : 'account-access-list'}`}>
    <div><h1 className="text-2xl font-semibold">Account access management</h1><p className="mt-1 text-sm text-muted-foreground">Block or restore organization access without changing employment records or employee history.</p></div>
    {viewMode === 'grid' && <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{pageRows.map((row) => { const canChange = user?.role === 'org_admin' || (user?.role === 'hr_manager' && row.role?.key === 'employee'); const name = `${row.user.firstName} ${row.user.lastName}`; const avatar = resolveAvatarUrl(row.user.avatarUrl, row.userId); return <article key={row.userId} className="rounded-xl border border-border bg-card p-4 shadow-sm"><div className="flex items-start gap-3"><span className="relative grid h-11 w-11 shrink-0 place-items-center overflow-hidden rounded-full bg-indigo-100 text-sm font-semibold text-indigo-700 dark:bg-indigo-950 dark:text-indigo-200">{name.split(/\s+/).map((part)=>part[0]).join('').slice(0,2).toUpperCase()}{avatar && <PrivateImage src={avatar} alt="" className="absolute inset-0 h-full w-full object-cover"/>}</span><div className="min-w-0"><h2 className="truncate font-semibold">{name}</h2><p className="truncate text-xs text-muted-foreground">{row.user.email}</p></div><span className={`ml-auto rounded-full px-2 py-1 text-[10px] font-semibold ${row.accountStatus==='ACTIVE'?'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200':row.accountStatus==='DEACTIVATED'?'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-200':'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-200'}`}>{row.accountStatus}</span></div><dl className="mt-4 grid grid-cols-2 gap-3 text-xs"><div><dt className="text-muted-foreground">Employee ID</dt><dd className="mt-1 font-medium">{row.employeeId??'—'}</dd></div><div><dt className="text-muted-foreground">Department</dt><dd className="mt-1 truncate font-medium">{row.department??'—'}</dd></div><div><dt className="text-muted-foreground">Role</dt><dd className="mt-1 font-medium">{row.role?.name??row.role?.key??'—'}</dd></div><div><dt className="text-muted-foreground">Last login</dt><dd className="mt-1 font-medium">{row.lastLoginAt?new Date(row.lastLoginAt).toLocaleDateString():'Never'}</dd></div></dl><div className="mt-4 flex flex-wrap gap-2 border-t border-border pt-3"><button type="button" onClick={()=>setDetail(row)} className="rounded-md bg-blue-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-blue-700">View</button>{canChange&&<><button type="button" disabled={busy} onClick={()=>void runAccountAction(row,row.accountStatus==='PENDING'?'invitation':'password-reset')} className="rounded-md bg-slate-700 px-2.5 py-1.5 text-xs font-medium text-white disabled:opacity-50">{row.accountStatus==='PENDING'?'Resend invite':'Reset credentials'}</button><button type="button" disabled={busy} onClick={()=>void toggleMembership(row)} className={`rounded-md px-2.5 py-1.5 text-xs font-medium text-white disabled:opacity-50 ${row.accountStatus==='DEACTIVATED'?'bg-emerald-600':'bg-orange-600'}`}>{row.accountStatus==='DEACTIVATED'?'Enable':'Disable'}</button><button type="button" onClick={()=>setTarget(row)} className="rounded-md bg-red-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-red-700">{row.accountAccessStatus==='BLOCKED'?'Restore access':'Revoke access'}</button></>}</div></article>;})}</div>}
    <style>{viewMode === 'grid' ? '.account-access-grid table{display:none}' : '.account-access-list td:last-child button:nth-child(1){background:#334155;border-color:#334155;color:#fff}.account-access-list td:last-child button:nth-child(2){background:#2563eb;border-color:#2563eb;color:#fff}.account-access-list td:last-child button:nth-child(3){background:#f59e0b;border-color:#f59e0b;color:#fff}.account-access-list td:last-child button:nth-child(4){background:#ea580c;border-color:#ea580c;color:#fff}'}</style>
    {message && <p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">{message}</p>}{error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
    <div className="flex flex-wrap items-center gap-3"><input aria-label="Search employee accounts" value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} placeholder="Search employee, email, ID, department" className="min-w-64 flex-1 rounded-lg border border-border bg-card px-3 py-2 text-sm" /><select aria-label="Filter account status" value={statusFilter} onChange={(event) => { setStatusFilter(event.target.value); setPage(1); }} className="rounded-lg border border-border bg-card px-3 py-2 text-sm"><option value="ALL">All statuses</option><option value="ACTIVE">Active</option><option value="PENDING">Pending invitation</option><option value="EXPIRED">Expired invitation</option><option value="SUSPENDED">Suspended</option><option value="DEACTIVATED">Deactivated</option><option value="INVITATION_FAILED">Invitation failed</option></select><div className="inline-flex rounded-lg border border-border bg-card p-1" aria-label="Account access view"><button type="button" aria-label="List view" aria-pressed={viewMode==='list'} onClick={()=>setViewMode('list')} className={`rounded-md p-2 ${viewMode==='list'?'bg-primary text-primary-foreground':'text-muted-foreground hover:bg-muted'}`}><List className="h-4 w-4"/></button><button type="button" aria-label="Grid view" aria-pressed={viewMode==='grid'} onClick={()=>setViewMode('grid')} className={`rounded-md p-2 ${viewMode==='grid'?'bg-primary text-primary-foreground':'text-muted-foreground hover:bg-muted'}`}><LayoutGrid className="h-4 w-4"/></button></div></div>
    {loading ? <p className="rounded-xl border border-border bg-card p-6 text-sm text-muted-foreground">Loading account access...</p> : <div className="overflow-x-auto rounded-xl border border-border bg-card"><table className="w-full min-w-[1400px] text-left text-sm"><thead className="bg-muted/50 text-xs uppercase text-muted-foreground"><tr>{['Employee', 'Employee ID', 'Department', 'Login Email', 'Role', 'Account', 'Invitation', 'Sent At', 'Last Login', 'Created At', 'Actions'].map((head) => <th key={head} className="px-3 py-3">{head}</th>)}</tr></thead><tbody>{pageRows.map((row) => { const canChange = user?.role === 'org_admin' || (user?.role === 'hr_manager' && row.role?.key === 'employee'); const needsInvite = row.accountStatus === 'PENDING' || (row.accountStatus === 'DEACTIVATED' && ['REVOKED', 'EXPIRED', 'PENDING'].includes(row.invitationStatus)); return <tr key={row.userId} className="border-t border-border hover:bg-muted/30"><td className="px-3 py-3 font-medium">{row.user.firstName} {row.user.lastName}</td><td className="px-3 py-3">{row.employeeId ?? '-'}</td><td className="px-3 py-3">{row.department ?? '-'}</td><td className="px-3 py-3">{row.user.email}</td><td className="px-3 py-3">{row.role?.name ?? row.role?.key}</td><td className="px-3 py-3">{row.accountStatus}</td><td className="px-3 py-3">{row.invitationStatus} / {row.invitationDeliveryStatus}</td><td className="px-3 py-3">{row.invitationSentAt ? new Date(row.invitationSentAt).toLocaleString() : '-'}</td><td className="px-3 py-3">{row.lastLoginAt ? new Date(row.lastLoginAt).toLocaleString() : '-'}</td><td className="px-3 py-3">{new Date(row.accountCreatedAt).toLocaleDateString()}</td><td className="px-3 py-3"><div className="flex gap-2">{canChange && <><button type="button" disabled={busy} onClick={() => void runAccountAction(row, needsInvite ? 'invitation' : 'password-reset')} className="rounded-md border border-border px-2 py-1 text-xs hover:bg-muted disabled:opacity-50">{needsInvite ? 'Resend invite' : 'Reset password'}</button><button type="button" onClick={() => setDetail(row)} className="rounded-md border border-border px-2 py-1 text-xs hover:bg-muted">Details</button>{row.accountStatus !== 'DEACTIVATED' && <button type="button" onClick={() => setTarget(row)} className="rounded-md border border-border px-2 py-1 text-xs hover:bg-muted">{row.accountAccessStatus === 'BLOCKED' ? 'Unsuspend' : 'Suspend'}</button>}<button type="button" disabled={busy} onClick={() => void toggleMembership(row)} className="rounded-md border border-border px-2 py-1 text-xs hover:bg-muted disabled:opacity-50">{row.accountStatus === 'DEACTIVATED' ? 'Reactivate' : 'Deactivate'}</button></>}</div></td></tr>; })}{visibleRows.length === 0 && <tr><td colSpan={11} className="px-4 py-8 text-center text-muted-foreground">No accounts match these filters.</td></tr>}</tbody></table><div className="flex items-center justify-between gap-3 border-t border-border px-4 py-3 text-sm"><label className="flex items-center gap-2">Rows per page<select value={pageSize} onChange={(event) => { setPageSize(Number(event.target.value)); setPage(1); }} className="rounded border border-border bg-card px-2 py-1"><option value={10}>10</option><option value={25}>25</option><option value={50}>50</option></select></label><div className="flex items-center gap-3"><span>{visibleRows.length ? (page - 1) * pageSize + 1 : 0}-{Math.min(page * pageSize, visibleRows.length)} of {visibleRows.length}</span><button type="button" disabled={page <= 1} onClick={() => setPage((current) => current - 1)} className="rounded border border-border px-3 py-1 disabled:opacity-50">Previous</button><span>Page {Math.min(page, pageCount)} of {pageCount}</span><button type="button" disabled={page >= pageCount} onClick={() => setPage((current) => Math.min(pageCount, current + 1))} className="rounded border border-border px-3 py-1 disabled:opacity-50">Next</button></div></div></div>}
    <div className="rounded-xl border border-border bg-card p-5"><h2 className="font-semibold">Account access history</h2>{history.length === 0 ? <p className="mt-3 text-sm text-muted-foreground">No account access changes yet.</p> : <ul className="mt-3 divide-y divide-border">{history.map((entry) => <li key={entry.id} className="py-3 text-sm"><span className="font-medium">{entry.targetUser.firstName} {entry.targetUser.lastName}</span> — {entry.action.toLowerCase()} by {entry.actorUser.firstName} {entry.actorUser.lastName}<span className="ml-2 text-xs text-muted-foreground">{new Date(entry.createdAt).toLocaleString()}</span>{entry.reason && <p className="mt-1 text-muted-foreground">Reason: {entry.reason}</p>}</li>)}</ul>}</div>
    {target && <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto overscroll-contain bg-black/40 px-4 py-4 sm:items-center"><div role="dialog" aria-modal="true" aria-labelledby="account-access-title" className={`my-auto max-h-[calc(100dvh_-_2rem)] w-full min-w-0 max-w-md overflow-y-auto overscroll-contain rounded-xl border border-border bg-card p-5 shadow-xl`}><h2 id="account-access-title" className="text-lg font-semibold">{target.accountAccessStatus === 'BLOCKED' ? 'Restore account access?' : 'Block account access?'}</h2><p className="mt-2 text-sm text-muted-foreground">{target.user.firstName} {target.user.lastName} ({target.user.email})</p>{target.accountAccessStatus === 'BLOCKED' ? <p className="mt-3 text-sm">They will be able to sign in again and their organization membership and employment history will remain unchanged.</p> : <label className="mt-4 block text-sm font-medium">Reason<textarea autoFocus value={reason} onChange={(event) => setReason(event.target.value)} maxLength={500} minLength={3} rows={3} className="mt-1 w-full rounded-lg border border-border bg-background p-3" required /></label>}<div className="mt-5 flex justify-end gap-2"><button type="button" onClick={() => { setTarget(null); setReason(''); }} className="rounded-lg border border-border px-4 py-2 text-sm">Cancel</button><button type="button" disabled={busy || (target.accountAccessStatus === 'ACTIVE' && reason.trim().length < 3)} onClick={() => void submit()} className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-white disabled:opacity-50">{busy ? 'Saving…' : target.accountAccessStatus === 'BLOCKED' ? 'Restore access' : 'Confirm block'}</button></div></div></div>}
    {detail && <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto overscroll-contain bg-black/40 px-4 py-4 sm:items-center"><div role="dialog" aria-modal="true" aria-labelledby="account-detail-title" className={`my-auto max-h-[calc(100dvh_-_2rem)] w-full min-w-0 max-w-lg overflow-y-auto overscroll-contain rounded-xl border border-border bg-card p-5 shadow-xl`}><div className="flex items-center justify-between"><h2 id="account-detail-title" className="text-lg font-semibold">Employee account details</h2><button type="button" onClick={() => setDetail(null)} aria-label="Close details">×</button></div><dl className="mt-4 grid grid-cols-2 gap-3 text-sm">{[['Employee', `${detail.user.firstName} ${detail.user.lastName}`], ['Employee ID', detail.employeeId ?? '—'], ['Email', detail.user.email], ['Department', detail.department ?? '—'], ['Role', detail.role?.name ?? detail.role?.key ?? '—'], ['Account status', detail.accountStatus], ['Invitation email', `${detail.invitationStatus} · ${detail.invitationDeliveryStatus}`], ['Welcome email', detail.welcomeDeliveryStatus], ['Last login', detail.lastLoginAt ? new Date(detail.lastLoginAt).toLocaleString() : '—']].map(([label, value]) => <div key={label}><dt className="text-muted-foreground">{label}</dt><dd className="font-medium">{value}</dd></div>)}</dl><button type="button" onClick={() => setDetail(null)} className="mt-5 rounded-lg border border-border px-4 py-2 text-sm">Close</button></div></div>}
  </section>;
}
