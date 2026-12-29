'use client';

import { useCallback, useEffect, useState } from 'react';
import { createAttendanceRegularisation, createOvertimeRequest, fetchAttendanceRegularisations, fetchMyAttendanceRegularisations, fetchOvertimeRequests, fetchMyOvertimeRequests, reviewAttendanceRegularisation, reviewOvertimeRequest, type AttendanceRegularisation, type OvertimeRequest } from '@/lib/attendance';

const today = () => new Date().toISOString().slice(0, 10);
const inputClass = 'min-h-10 w-full rounded-md border border-border bg-background px-3 text-sm';

export function AttendanceRegularisationPanel({ canReview }: { canReview: boolean }) {
  const [requests, setRequests] = useState<AttendanceRegularisation[]>([]);
  const [date, setDate] = useState(today());
  const [checkIn, setCheckIn] = useState('');
  const [checkOut, setCheckOut] = useState('');
  const [reason, setReason] = useState('');
  const [note, setNote] = useState<Record<string, string>>({});
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => setRequests(canReview ? await fetchAttendanceRegularisations() : await fetchMyAttendanceRegularisations()), [canReview]);
  useEffect(() => { void load().catch((cause) => setError(cause instanceof Error ? cause.message : 'Requests could not be loaded.')); }, [load]);
  const submit = async (event: React.FormEvent) => {
    event.preventDefault(); setBusy(true); setError(''); setMessage('');
    try {
      // The form explicitly accepts UTC wall time so browser timezone cannot silently change the employee's request.
      await createAttendanceRegularisation({ date, ...(checkIn ? { checkInAt: `${date}T${checkIn}:00Z` } : {}), ...(checkOut ? { checkOutAt: `${date}T${checkOut}:00Z` } : {}), reason });
      setReason(''); setMessage('Attendance correction request submitted.'); await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Request could not be submitted.'); }
    finally { setBusy(false); }
  };
  const review = async (request: AttendanceRegularisation, decision: 'approve' | 'reject') => {
    setBusy(true); setError(''); setMessage('');
    try { await reviewAttendanceRegularisation(request.id, decision, note[request.id] ?? ''); setMessage(`Request ${decision === 'approve' ? 'approved' : 'rejected'}.`); await load(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Review could not be saved.'); }
    finally { setBusy(false); }
  };
  return <section id="attendance-corrections-panel" className="space-y-4 rounded-md border border-border bg-card p-4 sm:p-5" aria-labelledby="regularisation-title">
    <div><h2 id="regularisation-title" className="text-base font-semibold">Attendance corrections</h2><p className="mt-1 text-sm text-muted-foreground">Request a correction with a reason. Times are entered in UTC.</p></div>
    {!canReview && <form onSubmit={(event) => void submit(event)} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
      <label className="text-xs font-medium">Attendance date<input className={`${inputClass} mt-1`} type="date" required value={date} onChange={(event) => setDate(event.target.value)}/></label>
      <label className="text-xs font-medium">Check-in (UTC)<input className={`${inputClass} mt-1`} type="time" value={checkIn} onChange={(event) => setCheckIn(event.target.value)}/></label>
      <label className="text-xs font-medium">Check-out (UTC)<input className={`${inputClass} mt-1`} type="time" value={checkOut} onChange={(event) => setCheckOut(event.target.value)}/></label>
      <label className="text-xs font-medium sm:col-span-2">Reason<textarea className={`${inputClass} mt-1 min-h-10 py-2`} required minLength={10} maxLength={1000} value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Explain what needs correction"/></label>
      <button disabled={busy || (!checkIn && !checkOut)} className="min-h-10 rounded-md bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:opacity-50 sm:col-span-2 lg:col-span-5">Submit request</button>
    </form>}
    {message && <p role="status" className="text-sm text-green-700">{message}</p>}{error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    <div className="space-y-3">{requests.length ? requests.map((request) => <article key={request.id} className="grid gap-3 rounded-md border border-border p-3 sm:grid-cols-[1fr_auto]">
      <div><p className="text-sm font-semibold">{request.employeeProfile ? `${request.employeeProfile.user.firstName} ${request.employeeProfile.user.lastName} · ` : ''}{request.date.slice(0, 10)} <span className="ml-1 rounded bg-muted px-2 py-0.5 text-xs">{request.status}</span></p><p className="mt-1 text-sm">{request.proposedCheckInAt ? `Check-in ${new Date(request.proposedCheckInAt).toLocaleString()}` : ''}{request.proposedCheckInAt && request.proposedCheckOutAt ? ' · ' : ''}{request.proposedCheckOutAt ? `Check-out ${new Date(request.proposedCheckOutAt).toLocaleString()}` : ''}</p><p className="mt-1 text-sm text-muted-foreground">{request.reason}</p>{request.reviewNote && <p className="mt-1 text-xs text-muted-foreground">Review: {request.reviewNote}</p>}</div>
      {canReview && request.status === 'PENDING' && <div className="flex flex-wrap items-center gap-2"><input aria-label="Review note" className={`${inputClass} w-44`} value={note[request.id] ?? ''} onChange={(event) => setNote({ ...note, [request.id]: event.target.value })} placeholder="Review note"/><button disabled={busy} onClick={() => void review(request, 'approve')} className="min-h-10 rounded-md bg-primary px-3 text-sm text-primary-foreground disabled:opacity-50">Approve</button><button disabled={busy || (note[request.id] ?? '').trim().length < 5} onClick={() => void review(request, 'reject')} className="min-h-10 rounded-md border border-border px-3 text-sm disabled:opacity-50">Reject</button></div>}
    </article>) : <p className="text-sm text-muted-foreground">No attendance correction requests.</p>}</div>
  </section>;
}

export function OvertimeApprovalPanel({ canReview }: { canReview: boolean }) {
  const [requests, setRequests] = useState<OvertimeRequest[]>([]);
  const [date, setDate] = useState(today()); const [minutes, setMinutes] = useState('60'); const [reason, setReason] = useState('');
  const [note, setNote] = useState<Record<string, string>>({}); const [message, setMessage] = useState(''); const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const load = useCallback(async () => setRequests(canReview ? await fetchOvertimeRequests() : await fetchMyOvertimeRequests()), [canReview]);
  useEffect(() => { void load().catch((cause) => setError(cause instanceof Error ? cause.message : 'Overtime requests could not be loaded.')); }, [load]);
  const submit = async (event: React.FormEvent) => { event.preventDefault(); setBusy(true); setError(''); setMessage(''); try { await createOvertimeRequest({ date, requestedMinutes: Number(minutes), reason }); setReason(''); setMessage('Overtime request submitted.'); await load(); } catch (cause) { setError(cause instanceof Error ? cause.message : 'Overtime request could not be submitted.'); } finally { setBusy(false); } };
  const review = async (item: OvertimeRequest, decision: 'approve' | 'reject') => { setBusy(true); setError(''); try { await reviewOvertimeRequest(item.id, decision, note[item.id] ?? ''); setMessage(`Overtime request ${decision}d.`); await load(); } catch (cause) { setError(cause instanceof Error ? cause.message : 'Review could not be saved.'); } finally { setBusy(false); } };
  return <section className="space-y-4 rounded-md border border-border bg-card p-4 sm:p-5" aria-labelledby="overtime-title">
    <div><h2 id="overtime-title" className="text-base font-semibold">Overtime approvals</h2><p className="mt-1 text-sm text-muted-foreground">Approved minutes appear in payroll calculation details. Monetary pay remains governed by configured salary components and verified organization policy.</p></div>
    {!canReview && <form onSubmit={(event) => void submit(event)} className="grid gap-3 sm:grid-cols-3"><label className="text-xs font-medium">Attendance date<input className={`${inputClass} mt-1`} type="date" required value={date} onChange={(event) => setDate(event.target.value)}/></label><label className="text-xs font-medium">Overtime minutes<input className={`${inputClass} mt-1`} type="number" min="1" max="1440" required value={minutes} onChange={(event) => setMinutes(event.target.value)}/></label><label className="text-xs font-medium">Reason<textarea className={`${inputClass} mt-1 min-h-10 py-2`} required minLength={10} maxLength={1000} value={reason} onChange={(event) => setReason(event.target.value)}/></label><button disabled={busy} className="min-h-10 rounded-md bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:opacity-50 sm:col-span-3">Submit overtime</button></form>}
    {message && <p role="status" className="text-sm text-green-700">{message}</p>}{error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    <div className="space-y-3">{requests.length ? requests.map((item) => <article key={item.id} className="grid gap-3 rounded-md border border-border p-3 sm:grid-cols-[1fr_auto]"><div><p className="text-sm font-semibold">{item.employeeProfile ? `${item.employeeProfile.user.firstName} ${item.employeeProfile.user.lastName} · ` : ''}{item.date.slice(0, 10)} · {item.requestedMinutes} min <span className="ml-1 rounded bg-muted px-2 py-0.5 text-xs">{item.status}</span></p><p className="mt-1 text-sm text-muted-foreground">{item.reason}</p>{item.reviewNote && <p className="mt-1 text-xs text-muted-foreground">Review: {item.reviewNote}</p>}</div>{canReview && item.status === 'PENDING' && <div className="flex flex-wrap items-center gap-2"><input aria-label="Overtime review note" className={`${inputClass} w-44`} value={note[item.id] ?? ''} onChange={(event) => setNote({ ...note, [item.id]: event.target.value })} placeholder="Review note"/><button disabled={busy} onClick={() => void review(item, 'approve')} className="min-h-10 rounded-md bg-primary px-3 text-sm text-primary-foreground disabled:opacity-50">Approve</button><button disabled={busy || (note[item.id] ?? '').trim().length < 5} onClick={() => void review(item, 'reject')} className="min-h-10 rounded-md border border-border px-3 text-sm disabled:opacity-50">Reject</button></div>}</article>) : <p className="text-sm text-muted-foreground">No overtime requests.</p>}</div>
  </section>;
}
