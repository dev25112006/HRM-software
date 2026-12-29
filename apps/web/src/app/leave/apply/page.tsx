'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Button } from '@/components/ui/Button';
import * as L from '@/lib/leave';
import { fetchMe } from '@/lib/auth';
import { localDateInputValue } from '@/lib/date-input';
import { useRouter } from 'next/navigation';

export default function ApplyLeavePage() {
  const router = useRouter();
  const [canManageTypes, setCanManageTypes] = useState(false);
  const [leaveTypes, setLeaveTypes] = useState<L.LeaveType[]>([]);
  const [balances, setBalances] = useState<L.LeaveBalance[]>([]);
  const [leaveTypeId, setLeaveTypeId] = useState('');
  const [startDate, setStartDate] = useState(localDateInputValue());
  const [endDate, setEndDate] = useState(localDateInputValue());
  const [halfDay, setHalfDay] = useState(false);
  const [halfDayPeriod, setHalfDayPeriod] = useState('FULL_DAY');
  const [reason, setReason] = useState('');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  useEffect(() => {
    void fetchMe().then((currentUser) => {
      if (!currentUser.permissions.includes('leave.request') || !['employee', 'org_admin', 'hr_manager'].includes(currentUser.role ?? '')) { router.replace('/leave'); return; }
      setCanManageTypes(currentUser.permissions.includes('leave.manage.types'));
    }).catch(() => router.replace('/login'));
    (async () => {
      try {
        const [types, currentBalances] = await Promise.all([L.fetchLeaveTypes({ activeOnly: true, pageSize: 100 }), L.fetchMyBalances()]);
        setLeaveTypes(types.data);
        setBalances(currentBalances.data);
        if (types.data.length && types.data[0]) setLeaveTypeId(types.data[0].id);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load');
      } finally {
        setLoading(false);
      }
    })();
  }, [router]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    if (!leaveTypeId || !startDate || !reason.trim()) {
      setError('Leave type, start date and reason are required.');
      return;
    }
    const end = halfDay ? startDate : endDate;
    if (!halfDay && endDate < startDate) {
      setError('End date must be on or after start date.');
      return;
    }
    setSubmitting(true);
    try {
      await L.createApplication({
        leaveTypeId,
        startDate,
        endDate: end,
        halfDayPeriod: halfDay ? halfDayPeriod : 'FULL_DAY',
        reason: reason.trim(),
      });
      setSuccess('Leave application submitted successfully.');
      setReason('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Submission failed');
    } finally {
      setSubmitting(false);
    }
  };

  const balanceDate = startDate || new Date().toISOString().slice(0, 10);
  const selectedLeaveType = leaveTypes.find((type) => type.id === leaveTypeId);
  const effectivePolicy = selectedLeaveType?.policies?.filter((policy) => policy.effectiveFrom.slice(0, 10) <= balanceDate).sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom))[0];
  const selectedBalance = balances.find((balance) => balance.leaveTypeId === leaveTypeId && balance.periodStart.slice(0, 10) <= balanceDate && balance.periodEnd.slice(0, 10) >= balanceDate);

  if (loading) return <div className="px-4 py-8 text-sm text-slate-500">Loading…</div>;

  return (
    <div className="w-full min-w-0 space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Apply for leave</h1>
        <p className="mt-1 text-sm text-slate-500">Submit a leave request for approval.</p>
      </div>
      {error && <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">Could not load or submit leave: {error}</div>}
      {selectedLeaveType?.paid && !selectedBalance && <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900" role="status">No leave allocation is configured for this leave type and period. Ask your organization administrator or authorized HR Manager to create your allocation in Leave balances.</div>}
      {selectedLeaveType && !effectivePolicy && <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900" role="alert">A dated leave policy is not configured for this leave type. Ask an authorized administrator to configure the effective date, accrual, carry-forward, day counting, holiday, weekly-off, and partial-day rules.</div>}
      {effectivePolicy && <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-700">Effective policy from {effectivePolicy.effectiveFrom.slice(0, 10)}: {effectivePolicy.dayCountingMode.toLowerCase().replace('_', ' ')}; weekends {effectivePolicy.countWeekends ? 'count' : 'excluded'}; configured weekly offs {effectivePolicy.countWeeklyOffs ? 'count' : 'excluded'}; holidays {effectivePolicy.countHolidays ? 'count' : 'excluded'}; {effectivePolicy.partialDayAllowed ? 'half days allowed' : 'half days not allowed'}; accrual {effectivePolicy.accrualFrequency.toLowerCase()} {effectivePolicy.monthlyAccrualPostingDay ? `on day ${effectivePolicy.monthlyAccrualPostingDay}` : ''}{effectivePolicy.annualAccrualMonth ? `on ${effectivePolicy.annualAccrualMonth}/${effectivePolicy.annualAccrualDay}` : ''}; joiner/exit proration {effectivePolicy.joinerProrationRule.toLowerCase()}/{effectivePolicy.exitProrationRule.toLowerCase()}, rounding {effectivePolicy.prorationRounding.toLowerCase()}, effective-date rule {effectivePolicy.effectiveDateRule.toLowerCase().replace('_', ' ')}; carry-forward {effectivePolicy.carryForwardEligible ? `up to ${effectivePolicy.carryForwardCapDays} days, expires after ${effectivePolicy.carryForwardExpiryMonths} months` : 'disabled'}.</div>}
      {selectedBalance && (selectedBalance.availableDays === null || selectedBalance.balanceValid === false ? <p className="text-sm text-amber-800" role="alert">{selectedBalance.balanceIssue ?? 'This balance needs policy configuration or reconciliation before applying.'}</p> : <p className="text-sm text-slate-600">Available entitlement for {selectedBalance.leaveType?.name ?? 'this leave type'}: {Number(selectedBalance.availableDays).toFixed(1)} days · {Number(selectedBalance.pendingDays).toFixed(1)} pending · {Number(selectedBalance.requestableDays ?? Math.max(0, selectedBalance.availableDays - selectedBalance.pendingDays)).toFixed(1)} requestable · {Number(selectedBalance.usedDays).toFixed(1)} used (period {selectedBalance.periodStart.slice(0, 10)} to {selectedBalance.periodEnd.slice(0, 10)}).</p>)}
      {success && <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-700">{success}</div>}
      <form onSubmit={submit} className="w-full max-w-4xl space-y-4 rounded-xl border border-slate-200 bg-white p-6 shadow-card">
        <div>
          <label className="mb-1 block text-sm font-medium text-slate-700">Leave type</label>
          <select aria-label="Leave type" required disabled={!leaveTypes.length} value={leaveTypeId} onChange={(e) => setLeaveTypeId(e.target.value)} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm disabled:opacity-60">
            {!leaveTypes.length && <option value="">No active leave types configured</option>}
            {leaveTypes.map((t) => <option key={t.id} value={t.id}>{t.name} ({t.code})</option>)}
          </select>
          {!leaveTypes.length && !error && <p className="mt-1 text-xs text-slate-500" role="status">No active leave types are configured for your organization. {canManageTypes ? <Link className="underline" href="/leave/types">Configure leave types</Link> : 'Ask an organization administrator or authorized HR Manager to configure one.'}</p>}
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-sm font-medium text-slate-700">Start date</label>
            <input type="date" value={startDate} onChange={(e) => { const next = e.target.value; setStartDate(next); if (endDate < next) setEndDate(next); }} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" required />
          </div>
          {!halfDay && (
            <div>
              <label className="mb-1 block text-sm font-medium text-slate-700">End date</label>
              <input type="date" min={startDate || undefined} value={endDate} onChange={(e) => setEndDate(e.target.value)} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" required />
            </div>
          )}
        </div>
        <div>
          <label className="inline-flex items-center gap-2 text-sm text-slate-700">
            <input type="checkbox" checked={halfDay} onChange={(e) => { setHalfDay(e.target.checked); if (e.target.checked) setHalfDayPeriod('FIRST_HALF'); }} />
            Half-day request
          </label>
        </div>
        {halfDay && (
          <div>
            <label className="mb-1 block text-sm font-medium text-slate-700">Half-day period</label>
            <select value={halfDayPeriod} onChange={(e) => setHalfDayPeriod(e.target.value)} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm">
              <option value="FIRST_HALF">First half</option>
              <option value="SECOND_HALF">Second half</option>
            </select>
          </div>
        )}
        <div>
          <label className="mb-1 block text-sm font-medium text-slate-700">Reason</label>
          <textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={4} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" required />
        </div>
        <Button type="submit" disabled={submitting || !leaveTypes.length || !selectedBalance}>{submitting ? 'Submitting…' : 'Submit application'}</Button>
      </form>
    </div>
  );
}
