'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Activity, Calendar, Clock3 } from 'lucide-react';
import { apiFetch } from '@/lib/http';
import { AttendanceProofCapture } from './AttendanceProofCapture';

type Today = {
  status: string;
  date: string;
  timeZone: string;
  calculatedAt: string;
  elapsedSeconds: number;
  productiveSeconds: number;
  invalidRecord?: boolean;
  record: {
    checkInAt: string | null;
    checkOutAt: string | null;
    status: string;
    actualWorkMinutes?: number | null;
  } | null;
  shift: { name: string; startTime: string; endTime: string } | null;
  breakPolicy: {
    permittedShortBreaks: number;
    maxShortBreakMinutes: number;
    totalShortBreakMinutes: number;
    remainingTodayMinutes: number;
  };
  activeBreak: {
    id: string;
    startedAt: string;
    elapsedSeconds: number;
    elapsedMinutes: number;
    remainingSeconds: number;
    remainingMinutes: number;
    allowedMinutes: number;
    exceeded: boolean;
  } | null;
  nextBreakMinutes: number;
  completedBreaks: number;
  lunch: { startTime: string | null; endTime: string | null; durationMinutes: number; flexible: boolean };
};

function formatDuration(seconds: number) {
  const safe = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const remainder = safe % 60;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(remainder).padStart(2, '0')}`;
}

function formatPunchTime(value: string, timeZone: string) {
  return new Intl.DateTimeFormat('en-US', { hour: '2-digit', minute: '2-digit', hour12: true, timeZone }).format(new Date(value));
}

async function readResponse(response: Response) {
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof body.message === 'string' ? body.message : 'Attendance action failed.');
  return body;
}

export function EmployeeAttendanceQuickActions({ centerOnMobile = false, role, compact = false }: { centerOnMobile?: boolean; role?: string | null; compact?: boolean }) {
  const [today, setToday] = useState<Today | null>(null);
  const [now, setNow] = useState(Date.now());
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [proofOpen, setProofOpen] = useState(false);

  const refresh = useCallback(async () => {
    const body = await readResponse(await apiFetch('/attendance/me'));
    setToday(body as Today);
  }, []);

  useEffect(() => {
    const reportError = (cause: unknown) => setError(cause instanceof Error ? cause.message : 'Attendance state unavailable.');
    void refresh().catch(reportError);
    const timerId = window.setInterval(() => setNow(Date.now()), 1000);
    const refreshId = window.setInterval(() => { void refresh().catch(reportError); }, 60_000);
    return () => {
      window.clearInterval(timerId);
      window.clearInterval(refreshId);
    };
  }, [refresh]);

  const ageSeconds = today ? Math.max(0, Math.floor((now - new Date(today.calculatedAt).getTime()) / 1000)) : 0;
  const isPunchedOut = Boolean(today?.record?.checkOutAt);
  const elapsed = today && !today.invalidRecord ? today.elapsedSeconds + (isPunchedOut ? 0 : ageSeconds) : 0;
  const remaining = today?.activeBreak ? Math.max(0, today.activeBreak.remainingSeconds - ageSeconds) : 0;
  const productive = today && !today.invalidRecord ? today.productiveSeconds + (!isPunchedOut && !today.activeBreak ? ageSeconds : 0) : 0;
  const punchMode = today?.invalidRecord ? null : !today?.record?.checkInAt ? 'check-in' : today.record.checkOutAt ? null : 'check-out';
  const breakAllowed = Boolean(
    today
    && !today.activeBreak
    && punchMode === 'check-out'
    && today.completedBreaks < today.breakPolicy.permittedShortBreaks
    && today.nextBreakMinutes > 0
    && today.breakPolicy.remainingTodayMinutes > 0,
  );
  const statusMessage = !today ? 'Loading attendance status…'
    : today.invalidRecord ? 'Attendance needs correction. Contact your HR team.'
      : today.status === 'ON_BREAK' ? 'You are on break.'
      : today.status === 'YOU_ARE_LATE' ? 'You are late.'
        : today.status === 'ON_DUTY' ? 'You are on duty.'
          : today.status === 'PUNCHED_OUT' ? 'Your workday is complete.'
            : 'You have not punched in.';

  const breakAction = useCallback(async (path: string) => {
    setBusy(true);
    setError('');
    try {
      await readResponse(await apiFetch(path, { method: 'POST' }));
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Break action failed.');
    } finally {
      setBusy(false);
    }
  }, [refresh]);

  const endingBreakId = useRef<string | null>(null);
  useEffect(() => {
    const activeBreak = today?.activeBreak;
    if (!activeBreak) {
      endingBreakId.current = null;
      return;
    }
    if (remaining === 0 && endingBreakId.current !== activeBreak.id) {
      endingBreakId.current = activeBreak.id;
      void breakAction('/attendance/break/resume');
    }
  }, [today, remaining, breakAction]);

  const align = centerOnMobile ? 'text-center sm:text-left' : '';
  if (compact) return <><button type="button" disabled={busy || !today || !punchMode} onClick={() => setProofOpen(true)} className="inline-flex h-10 items-center rounded-md bg-[#fb6120] px-4 text-sm font-semibold text-white hover:bg-[#e95313] disabled:cursor-not-allowed disabled:opacity-50">{!today ? 'Loading…' : punchMode === 'check-out' ? 'Punch Out' : today?.record?.checkInAt ? 'Punched In' : 'Punch In'}</button>{error && <span role="alert" className="sr-only">{error}</span>}{proofOpen && punchMode && <AttendanceProofCapture actionMode={punchMode} onComplete={() => { setProofOpen(false); void refresh().catch((cause) => setError(cause instanceof Error ? cause.message : 'Attendance state unavailable.')); }}/>}</>;
  return (
    <section aria-label="Today's attendance" className="flex h-full min-w-0 flex-col overflow-hidden rounded-2xl border border-primary/25 bg-card shadow-sm">
      <div className="flex items-start justify-between gap-3 border-b border-border bg-primary/5 px-5 py-4 sm:px-6">
        <div>
          <h2 className="font-semibold tracking-tight">Attendance</h2>
          <p className="mt-1 text-xs text-muted-foreground">{today ? new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(`${today.date.slice(0, 10)}T00:00:00.000Z`)) : 'Today'}</p>
        </div>
        <Calendar className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
      </div>
      <div className="flex flex-1 flex-col p-5 sm:p-6">
        <p aria-live="polite" className={`text-sm font-semibold ${today?.status === 'ON_BREAK' ? 'text-warning' : 'text-foreground'} ${align}`}>
          {statusMessage}
        </p>
        {today?.record?.checkInAt && (
          <p className={`mt-1 text-xs text-muted-foreground ${align}`}>
            Punched in at {formatPunchTime(today.record.checkInAt, today.timeZone)}
            {today.shift?.name ? ` · ${today.shift.name}` : ''}
          </p>
        )}
        {today?.record?.checkInAt
          ? <div className={`mt-5 grid grid-cols-2 gap-3 ${centerOnMobile ? 'text-center sm:text-left' : ''}`}>
            <div className="rounded-xl bg-muted/60 p-3">
              <div className="flex items-center gap-2 text-xs text-muted-foreground"><Clock3 className="h-3.5 w-3.5" aria-hidden="true" />Total elapsed</div>
              <p className="mt-2 text-xl font-semibold tabular-nums tracking-tight">{today?.invalidRecord ? 'Review required' : formatDuration(elapsed)}</p>
            </div>
            <div className="rounded-xl bg-success/10 p-3">
              <div className="flex items-center gap-2 text-xs text-muted-foreground"><Activity className="h-3.5 w-3.5 text-success" aria-hidden="true" />Productive time</div>
              <p className="mt-2 text-xl font-semibold tabular-nums tracking-tight">{today?.invalidRecord ? 'Review required' : formatDuration(productive)}</p>
            </div>
          </div>
          : <div className="my-5 rounded-xl border border-dashed border-border bg-muted/20 p-5 text-center text-sm text-muted-foreground">
            Your live attendance and productive time will appear after you punch in.
          </div>}
        {today?.activeBreak && (
          <p role="timer" className={`mt-3 rounded-lg bg-warning/10 px-3 py-2 text-sm font-medium tabular-nums text-foreground ${centerOnMobile ? 'text-center sm:text-left' : ''}`}>
            {remaining > 0 ? `${today.activeBreak.allowedMinutes} min break · ${formatDuration(remaining)} remaining` : 'Break ending…'}
          </p>
        )}
        {error && <p role="alert" className="mt-3 text-xs text-danger">{error}</p>}
        <div className={`mt-auto flex flex-wrap gap-2 pt-5 ${centerOnMobile ? 'justify-center sm:justify-start' : ''}`}>
          {punchMode && (
            <button
              type="button"
              disabled={busy || !today}
              onClick={() => setProofOpen(true)}
              className="flex-1 rounded-lg bg-primary px-3 py-2.5 text-sm font-semibold text-primary-foreground transition-colors hover:opacity-90 disabled:opacity-50"
            >
              {punchMode === 'check-in' ? 'Punch in' : 'Punch out'}
            </button>
          )}
          {today?.activeBreak
            ? <button type="button" disabled={busy} onClick={() => void breakAction('/attendance/break/resume')} className="flex-1 rounded-lg border border-border px-3 py-2.5 text-sm font-semibold transition-colors hover:bg-muted disabled:opacity-50">Resume work</button>
            : role !== 'org_admin' && <button type="button" disabled={busy || !breakAllowed} onClick={() => void breakAction('/attendance/break/start')} className="flex-1 rounded-lg border border-border px-3 py-2.5 text-sm font-semibold transition-colors hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50">{today?.nextBreakMinutes ? `Take a break · ${today.nextBreakMinutes} min` : 'Take a break'}</button>}
        </div>
      </div>
      {proofOpen && punchMode && (
        <AttendanceProofCapture
          actionMode={punchMode}
          onComplete={() => {
            setProofOpen(false);
            void refresh().catch((cause) => setError(cause instanceof Error ? cause.message : 'Attendance state unavailable.'));
          }}
        />
      )}
    </section>
  );
}
