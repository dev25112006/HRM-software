'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import * as L from '@/lib/leave';
import { summarizeCurrentLeaveBalances } from '@/lib/leave-balance-summary';

export default function LeavePage() {
  const [balances, setBalances] = useState<L.LeaveBalance[]>([]);
  const [applications, setApplications] = useState<L.LeaveApplication[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [canRequest, setCanRequest] = useState(false);
  const [canApprove, setCanApprove] = useState(false);
  const [canManageTypes, setCanManageTypes] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        const { fetchMe } = await import('@/lib/auth');
        const currentUser = await fetchMe();
        const hasLeaveRequest = currentUser.permissions.includes('leave.request') && ['employee', 'org_admin', 'hr_manager'].includes(currentUser.role ?? '');
        setCanRequest(hasLeaveRequest);
        setCanApprove(currentUser.role !== 'employee' && currentUser.permissions.includes('leave.approve'));
        setCanManageTypes(currentUser.role !== 'employee' && currentUser.permissions.includes('leave.manage.types'));
        const [bals, apps] = await Promise.all([
          // The API scopes this query to the authenticated employee unless the
          // caller has organization-wide balance-management permission.
          hasLeaveRequest ? L.fetchMyBalances() : L.fetchBalances({ pageSize: 50 }),
          hasLeaveRequest ? L.fetchMyApplications({ page: 1, pageSize: 5 }) : L.fetchApplications({ page: 1, pageSize: 5 }),
        ]);
        setBalances(bals.data);
        setApplications(apps.data);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to load leave data';
        if (msg.toLowerCase().includes('unauth') || msg.toLowerCase().includes('invalid token')) {
          window.location.href = '/login';
          return;
        }
        setError(msg);
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const dateKey = new Date().toISOString().slice(0, 10);
  const { currentBalances, totals } = summarizeCurrentLeaveBalances(balances, dateKey);

  if (loading) return <div className="px-4 py-8 text-sm text-muted-foreground">Loading leave…</div>;
  if (error) return <div className="rounded-lg border border-danger/30 bg-danger/5 px-3 py-2 text-sm text-danger">{error}</div>;

  return (
    <div className="space-y-6">
      <div>
        <p className="text-xs font-semibold uppercase tracking-widest text-primary">People operations</p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight text-foreground">Leave</h1>
        <p className="mt-1 text-sm text-muted-foreground">Available reflects confirmed entitlement after approved usage. Pending requests are listed separately and limit new requests.</p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {[
          ['Annual entitlement', totals.annualEntitlement],
          ['Available', totals.available],
          ['Used', totals.used],
          ['Pending', totals.pending],
        ].map(([label, value], index) => (
          <div key={label} className={`rounded-2xl border p-5 shadow-card ${[
            'border-blue-500/25 bg-blue-500/10',
            'border-emerald-500/25 bg-emerald-500/10',
            'border-violet-500/25 bg-violet-500/10',
            'border-orange-500/25 bg-orange-500/10',
          ][index]}`}>
            <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">{label}</p>
            <p className="mt-2 text-2xl font-semibold text-foreground">{Number(value).toFixed(1)}</p>
          </div>
        ))}
      </div>
      {totals.invalid > 0 && <p className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900" role="status">{totals.invalid} balance(s) need policy configuration or reconciliation. Unavailable balances are excluded from the totals.</p>}

      <div className="grid gap-6 lg:grid-cols-2">
        <div className="rounded-2xl border border-border bg-card p-5 shadow-card">
          <h2 className="mb-4 text-base font-semibold text-foreground">Leave type breakdown</h2>
          {currentBalances.length === 0 ? (
            <p className="text-sm text-muted-foreground">No leave allocations are configured yet. An authorized administrator or HR Manager can create an allocation from the organization’s leave policy in Leave balances.</p>
          ) : (
            <div className="space-y-3">
              {currentBalances.map((b) => (
                <div key={b.id} className="flex items-center justify-between rounded-lg border border-border px-3 py-2">
                  <div>
                    <p className="text-sm font-medium text-foreground">{b.leaveType?.name ?? b.leaveTypeId}</p>
                    <p className="text-xs text-muted-foreground">Annual entitlement {Number(b.annualEntitlementDays ?? b.entitlementDays ?? 0).toFixed(1)} · Accrued {Number(b.accruedDays || 0).toFixed(1)} · {b.availableDays === null || b.balanceValid === false ? b.balanceIssue ?? 'Policy configuration required' : `Available ${Number(b.availableDays).toFixed(1)} / Requestable ${Number(b.requestableDays ?? Math.max(0, b.availableDays - b.pendingDays)).toFixed(1)} / Used ${Number(b.usedDays).toFixed(1)}`}</p>
                  </div>
                  <Badge variant="default">{Number(b.pendingDays).toFixed(1)} pending</Badge>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-2xl border border-border bg-card p-5 shadow-card">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-base font-semibold text-foreground">Recent applications</h2>
            {canRequest && <Link href="/leave/applications" className="text-xs font-medium text-primary hover:underline">View all</Link>}
          </div>
          {applications.length === 0 ? (
            <p className="text-sm text-muted-foreground">No applications found.</p>
          ) : (
            <div className="space-y-3">
              {applications.map((a) => (
                <div key={a.id} className="flex items-center justify-between rounded-lg border border-border px-3 py-2">
                  <div>
                  </div>
                  <Badge variant={a.status === 'APPROVED' ? 'success' : a.status === 'REJECTED' ? 'danger' : a.status === 'CANCELLED' ? 'default' : 'warning'}>{a.status}</Badge>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="flex flex-wrap gap-3">
        {canRequest && <><Link href="/leave/apply"><Button>Apply for leave</Button></Link>
        <Link href="/leave/applications"><Button variant="outline">My applications</Button></Link></>}
        {canApprove && <Link href="/leave/approvals"><Button variant="outline">Approvals</Button></Link>}
        {canManageTypes && <Link href="/leave/types"><Button variant="outline">Leave types</Button></Link>}
        <Link href="/leave/balances"><Button variant="outline">Balances</Button></Link>
      </div>
    </div>
  );
}
