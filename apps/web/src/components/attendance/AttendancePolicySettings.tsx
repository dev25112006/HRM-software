'use client';

import { FormEvent, useEffect, useState } from 'react';
import { apiFetch } from '@/lib/http';

type Policy = {
  officialStartTime: string; gracePeriodMinutes: number; lateMarkAfterMinutes: number; halfDayAfterLateMinutes: number;
  fullDayWorkMinutes: number; lateAffectsPayroll: boolean; payrollAttendanceDeduction: 'EXISTING_PRORATION' | 'NONE';
  maxGpsAccuracyMeters: number;
  lunchStartTime: string; lunchEndTime: string; lunchDurationMinutes: number; lunchFlexible: boolean;
  permittedShortBreaks: number; maxShortBreakMinutes: number; totalShortBreakMinutes: number;
};
const defaults: Policy = { officialStartTime: '09:00', gracePeriodMinutes: 0, lateMarkAfterMinutes: 0, halfDayAfterLateMinutes: 240, fullDayWorkMinutes: 480, lateAffectsPayroll: false, payrollAttendanceDeduction: 'EXISTING_PRORATION', maxGpsAccuracyMeters: 200, lunchStartTime: '13:00', lunchEndTime: '14:00', lunchDurationMinutes: 60, lunchFlexible: true, permittedShortBreaks: 2, maxShortBreakMinutes: 15, totalShortBreakMinutes: 30 };

function mergePolicy(value: Partial<Policy> | null | undefined): Policy {
  const policy = { ...defaults, ...(value ?? {}) };
  if (policy.permittedShortBreaks < 1) policy.permittedShortBreaks = defaults.permittedShortBreaks;
  if (policy.maxShortBreakMinutes < 1) policy.maxShortBreakMinutes = defaults.maxShortBreakMinutes;
  if (policy.totalShortBreakMinutes < 1) policy.totalShortBreakMinutes = defaults.totalShortBreakMinutes;
  return policy;
}

export function AttendancePolicySettings() {
  const [policy, setPolicy] = useState<Policy>(defaults); const [busy, setBusy] = useState(false); const [error, setError] = useState(''); const [notice, setNotice] = useState('');
  useEffect(() => { let alive = true; void apiFetch('/settings/organization').then(async (response) => { if (!response.ok) throw new Error('Attendance policy could not be loaded.'); const data = await response.json(); if (alive) setPolicy(mergePolicy(data.attendancePolicy)); }).catch((cause) => { if (alive) setError(cause instanceof Error ? cause.message : 'Attendance policy could not be loaded.'); }); return () => { alive = false; }; }, []);
  const save = async (event: FormEvent) => { event.preventDefault(); setBusy(true); setError(''); setNotice(''); try { const response = await apiFetch('/settings/organization', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ attendancePolicy: policy }) }); const body = await response.json().catch(() => ({})); if (!response.ok) throw new Error(body.message ?? 'Attendance policy could not be saved.'); setPolicy(mergePolicy(body.attendancePolicy ?? policy)); setNotice('Attendance policy saved.'); } catch (cause) { setError(cause instanceof Error ? cause.message : 'Attendance policy could not be saved.'); } finally { setBusy(false); } };
  const number = (key: keyof Policy, label: string, min = 0, max = 1440) => <label className="text-sm">{label}<input type="number" min={min} max={max} value={Number(policy[key])} onChange={(event) => setPolicy({ ...policy, [key]: Number(event.target.value) })} className="mt-1 h-10 w-full rounded-lg border border-border bg-background px-3" /></label>;
  return <section className="rounded-2xl border border-border bg-card p-5 shadow-sm sm:p-7"><h2 className="text-lg font-semibold">Attendance policy</h2><p className="mt-1 text-sm text-muted-foreground">Configure late marking, half-day thresholds, lunch, and permitted short breaks. Payroll follows the selected organization rule.</p>
    {error && <p role="alert" className="mt-4 rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}</p>}{notice && <p role="status" className="mt-4 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p>}
    <form onSubmit={(event) => void save(event)} className="mt-5 space-y-5">
      <fieldset className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3"><legend className="mb-2 font-semibold">Late arrival and attendance</legend><label className="text-sm">Official start time<input type="time" value={policy.officialStartTime} onChange={(event) => setPolicy({ ...policy, officialStartTime: event.target.value })} className="mt-1 h-10 w-full rounded-lg border border-border bg-background px-3" /></label>{number('gracePeriodMinutes', 'Grace period (minutes)', 0, 240)}{number('lateMarkAfterMinutes', 'Late mark threshold (minutes)', 0, 720)}{number('halfDayAfterLateMinutes', 'Half-day threshold after grace (minutes)', 1, 720)}{number('fullDayWorkMinutes', 'Minimum full-day work (minutes)', 60, 1440)}{number('maxGpsAccuracyMeters', 'Maximum GPS accuracy (meters)', 1, 10000)}<p className="self-center text-xs text-muted-foreground">Browser accuracy is an estimated radius. Default: 200 meters. This limit applies only when attendance policy requires location.</p><label className="flex items-center gap-2 self-end pb-2 text-sm"><input type="checkbox" checked={policy.lateAffectsPayroll} onChange={(event) => setPolicy({ ...policy, lateAffectsPayroll: event.target.checked })} />Flag late arrivals for payroll review</label><label className="text-sm sm:col-span-2">Attendance payroll rule<select value={policy.payrollAttendanceDeduction} onChange={(event) => setPolicy({ ...policy, payrollAttendanceDeduction: event.target.value as Policy['payrollAttendanceDeduction'] })} className="mt-1 h-10 w-full rounded-lg border border-border bg-background px-3"><option value="EXISTING_PRORATION">Use configured existing absence/half-day proration</option><option value="NONE">No attendance-based salary deduction</option></select></label></fieldset>
      <fieldset className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"><legend className="mb-2 font-semibold">Lunch schedule</legend><label className="text-sm">Start<input type="time" value={policy.lunchStartTime} onChange={(event) => setPolicy({ ...policy, lunchStartTime: event.target.value })} className="mt-1 h-10 w-full rounded-lg border border-border bg-background px-3" /></label><label className="text-sm">End<input type="time" value={policy.lunchEndTime} onChange={(event) => setPolicy({ ...policy, lunchEndTime: event.target.value })} className="mt-1 h-10 w-full rounded-lg border border-border bg-background px-3" /></label>{number('lunchDurationMinutes', 'Duration (minutes)', 0, 240)}<label className="flex items-center gap-2 self-end pb-2 text-sm"><input type="checkbox" checked={policy.lunchFlexible} onChange={(event) => setPolicy({ ...policy, lunchFlexible: event.target.checked })} />Flexible lunch window</label></fieldset>
      <fieldset className="grid gap-3 sm:grid-cols-3"><legend className="mb-2 font-semibold">Short break limits</legend>{number('permittedShortBreaks', 'Breaks per day', 1, 20)}{number('maxShortBreakMinutes', 'Maximum each (minutes)', 1, 240)}{number('totalShortBreakMinutes', 'Total per day (minutes)', 1, 480)}</fieldset>
      <div className="flex justify-end"><button disabled={busy} className="rounded-lg bg-blue-700 px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-50">{busy ? 'Saving…' : 'Save attendance policy'}</button></div>
    </form>
  </section>;
}
