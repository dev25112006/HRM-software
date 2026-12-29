'use client';

import { useEffect, useState } from 'react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import * as L from '@/lib/leave';

type Pending = { id: string; level: number; leaveApplication: L.LeaveApplication };

export default function ApprovalsPage() {
  const [items, setItems] = useState<Pending[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await L.fetchPendingApprovals();
      setItems(res as unknown as Pending[]);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load';
      if (msg.toLowerCase().includes('unauth') || msg.toLowerCase().includes('invalid token')) {
        window.location.href = '/login';
        return;
      }
      setError(msg);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);

  const approve = async (id: string) => {
    setMessage(null);
    try {
      await L.approveApplication(id);
      setMessage('Approved successfully.');
      load();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Approval failed');
    }
  };

  const reject = async (id: string) => {
    const reason = window.prompt('Rejection reason (required):');
    if (!reason || reason.trim().length < 1) return;
    setMessage(null);
    try {
      await L.rejectApplication(id, reason.trim());
      setMessage('Rejected successfully.');
      load();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Rejection failed');
    }
  };

  if (loading) return <div className="px-4 py-8 text-sm text-slate-500">Loading…</div>;
  if (error) return <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Leave approvals</h1>
        <p className="mt-1 text-sm text-slate-500">Pending leave requests awaiting your decision.</p>
      </div>
      {message && <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-700">{message}</div>}
      {items.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white px-4 py-8 text-sm text-slate-500 shadow-card">No pending approvals.</div>
      ) : (
        <div className="space-y-4">
          {items.map((p) => {
            const a = p.leaveApplication;
            return (
              <div key={p.id} className="rounded-xl border border-slate-200 bg-white p-5 shadow-card">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="text-base font-semibold text-slate-900">{a.employeeProfile?.user ? `${a.employeeProfile.user.firstName} ${a.employeeProfile.user.lastName}` : a.employeeProfile?.employeeId ?? 'Employee'}</p>
                    <p className="text-sm text-slate-500">{a.leaveType?.name ?? a.leaveTypeId}</p>
                  </div>
                  <Badge variant="warning">Level {p.level}</Badge>
                </div>
                <div className="mt-3 grid gap-2 text-sm text-slate-700 sm:grid-cols-2">
                  <div><span className="font-medium">Dates:</span> {a.startDate.slice(0, 10)} → {a.endDate.slice(0, 10)}</div>
                  <div><span className="font-medium">Days:</span> {Number(a.daysRequested)}</div>
                  {a.leavePolicy && <div className="sm:col-span-2 rounded-lg bg-slate-50 p-3"><span className="font-medium">Policy effective {a.leavePolicy.effectiveFrom?.slice(0, 10)}:</span> {a.leavePolicy.dayCountingMode?.toLowerCase().replace('_', ' ')}; weekends {a.leavePolicy.countWeekends ? 'count' : 'excluded'}; configured weekly offs {a.leavePolicy.countWeeklyOffs ? 'count' : 'excluded'}; holidays {a.leavePolicy.countHolidays ? 'count' : 'excluded'}; {a.leavePolicy.partialDayAllowed ? 'half-day allowed' : 'half-day not allowed'}; carry-forward {a.leavePolicy.carryForwardEligible ? `cap ${a.leavePolicy.carryForwardCapDays} days, expires in ${a.leavePolicy.carryForwardExpiryMonths} months` : 'disabled'}.</div>}
                  {a.leaveType?.paid && <div className="sm:col-span-2" role={a.balance?.balanceValid === false ? 'alert' : undefined}>{a.balance?.balanceValid ? `${Number(a.balance.availableDays).toFixed(2)} available entitlement; ${Number(a.balance.requestableDays ?? Math.max(0, Number(a.balance.availableDays) - Number(a.balance.pendingDays ?? 0))).toFixed(2)} requestable; ${Number(a.balance.usedDays).toFixed(2)} used; ${Number(a.balance.pendingDays).toFixed(2)} pending.` : a.balance?.balanceIssue ?? 'Balance is unavailable; verify the allocation before approval.'}</div>}
                  <div className="sm:col-span-2"><span className="font-medium">Reason:</span> {a.reason}</div>
                </div>
                <div className="mt-4 flex gap-2">
                  <Button onClick={() => approve(a.id)}>Approve</Button>
                  <Button variant="outline" onClick={() => reject(a.id)}>Reject</Button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
