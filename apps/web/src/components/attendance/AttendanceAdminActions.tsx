'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Check, Clock3, RefreshCw, Search, Users, X } from 'lucide-react';
import { fetchDepartments } from '@/lib/employees';
import * as A from '@/lib/attendance';

type Action = 'PUNCH_IN' | 'PUNCH_OUT';

function employeeName(employee: A.AdminAttendanceEmployee) {
  return `${employee.user.firstName} ${employee.user.lastName}`.trim();
}

function stateFor(record: A.AttendanceRecord | null) {
  if (!record) return 'Not punched in';
  if (record.checkOutAt) return 'Punched out';
  if (record.checkInAt) return record.status === 'LATE' ? 'Late · on duty' : 'On duty';
  return record.status.replaceAll('_', ' ');
}

function eligible(employee: A.AdminAttendanceEmployee, action: Action) {
  const record = employee.attendance;
  return action === 'PUNCH_IN' ? !record : Boolean(record?.checkInAt && !record.checkOutAt);
}

function organizationDateTimeInput(value?: string | null, timeZone = 'UTC') {
  if (!value) return '';
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(value));
  const part = (type: string) => parts.find((item) => item.type === type)?.value;
  return `${part('year')}-${part('month')}-${part('day')}T${part('hour')}:${part('minute')}`;
}

function formatPunchTime(value?: string | null, timeZone = 'UTC') {
  return value ? new Intl.DateTimeFormat('en-US', { hour: '2-digit', minute: '2-digit', hour12: true, timeZone }).format(new Date(value)) : '—';
}

function formatTimestamp(value?: string | null, timeZone = 'UTC') {
  return value ? new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true, timeZone }).format(new Date(value)) : '—';
}

export function AttendanceAdminActions({ canManage }: { canManage: boolean }) {
  const [departments, setDepartments] = useState<Array<{ id: string; name: string }>>([]);
  const [roster, setRoster] = useState<A.AdminAttendanceRoster | null>(null);
  const [employeeId, setEmployeeId] = useState('');
  const [departmentId, setDepartmentId] = useState('');
  const [date, setDate] = useState('');
  const [search, setSearch] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');
  const [page, setPage] = useState(1);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [confirmAction, setConfirmAction] = useState<Action | null>(null);
  const [processing, setProcessing] = useState(false);
  const [manualPunchAllowed, setManualPunchAllowed] = useState(false);
  const [manualPunchReason, setManualPunchReason] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [bulkResult, setBulkResult] = useState<A.AdminBulkAttendanceResult | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editStatus, setEditStatus] = useState<A.AttendanceStatus>('PRESENT');
  const [editLocation, setEditLocation] = useState<A.AttendanceWorkLocation>('OFFICE');
  const [editIn, setEditIn] = useState('');
  const [editOut, setEditOut] = useState('');
  const [editReason, setEditReason] = useState('');
  const [audit, setAudit] = useState<A.AttendanceAuditEntry[]>([]);

  useEffect(() => { void fetchDepartments().then(setDepartments).catch((cause) => setError(cause instanceof Error ? cause.message : 'Departments could not be loaded.')); }, []);
  useEffect(() => { void A.fetchAttendanceRequirements().then((policy) => setManualPunchAllowed(policy.allowAdminQuickPunchWithReason === true)).catch(() => setManualPunchAllowed(false)); }, []);
  useEffect(() => { const timer = window.setTimeout(() => { setPage(1); setAppliedSearch(search.trim()); }, 250); return () => window.clearTimeout(timer); }, [search]);

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const next = await A.fetchAdminAttendanceRoster({ date: date || undefined, departmentId: departmentId || undefined, search: appliedSearch || undefined, page, pageSize: 100 });
      setRoster(next);
      if (!date) setDate(next.organizationDate);
      if (!employeeId || !next.data.some((employee) => employee.id === employeeId)) setEmployeeId(next.data[0]?.id ?? '');
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Attendance roster could not be loaded.'); }
    finally { setLoading(false); }
  }, [date, departmentId, appliedSearch, page, employeeId]);

  useEffect(() => { if (canManage) void load(); else setLoading(false); }, [canManage, load]);
  useEffect(() => { setSelectedIds([]); setBulkResult(null); }, [departmentId, appliedSearch, date, page]);

  const employees = useMemo(() => roster?.data ?? [], [roster?.data]);
  const selectedEmployee = employees.find((employee) => employee.id === employeeId);
  const selectedRecord = selectedEmployee?.attendance ?? null;
  const currentDate = Boolean(roster && date === roster.organizationDate);
  const selectedEmployees = useMemo(() => employees.filter((employee) => selectedIds.includes(employee.id)), [employees, selectedIds]);
  const onPageSelected = employees.length > 0 && employees.every((employee) => selectedIds.includes(employee.id));
  const notEligibleCount = confirmAction ? selectedEmployees.filter((employee) => !eligible(employee, confirmAction)).length : 0;

  const doIndividual = async (action: Action, target: A.AdminAttendanceEmployee) => {
    if (!manualPunchAllowed || manualPunchReason.trim().length < 3) { setError('Quick punch requires an enabled organization policy and an audit reason of at least 3 characters.'); return; }
    setProcessing(true); setError(''); setSuccess(''); setBulkResult(null);
    try {
      await A.adminAttendancePunch(action, target.id, manualPunchReason.trim());
      setSuccess(`${action === 'PUNCH_IN' ? 'Punch-in' : 'Punch-out'} recorded for ${employeeName(target)}.`);
      await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Attendance action failed.'); }
    finally { setProcessing(false); }
  };

  const doBulk = async () => {
    if (!confirmAction || !selectedIds.length) return;
    if (!manualPunchAllowed || manualPunchReason.trim().length < 3) { setError('Quick punch requires an enabled organization policy and an audit reason of at least 3 characters.'); return; }
    setProcessing(true); setError(''); setSuccess('');
    try {
      const result = await A.bulkAdminAttendance(confirmAction, { employeeIds: selectedIds, ...(departmentId ? { departmentId } : {}), reason: manualPunchReason.trim() });
      setBulkResult(result);
      setSuccess(`${result.updated} updated · ${result.skipped} skipped · ${result.failed} failed.`);
      setSelectedIds([]); setConfirmAction(null);
      await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Bulk attendance action failed.'); }
    finally { setProcessing(false); }
  };

  const openEditor = async () => {
    if (!selectedEmployee) return;
    setEditStatus(selectedRecord?.status ?? 'PRESENT');
    setEditLocation(selectedRecord?.workLocation ?? 'OFFICE');
    setEditIn(organizationDateTimeInput(selectedRecord?.checkInAt, roster?.timeZone)); setEditOut(organizationDateTimeInput(selectedRecord?.checkOutAt, roster?.timeZone)); setEditReason(''); setAudit([]); setEditorOpen(true);
    if (selectedRecord) try { setAudit(await A.fetchManualAttendanceAudit(selectedRecord.id)); } catch { setAudit([]); }
  };
  const saveManual = async () => {
    if (!selectedEmployee || editReason.trim().length < 3) { setError('Choose an employee and enter a reason of at least 3 characters.'); return; }
    if (!window.confirm(`Save attendance for ${employeeName(selectedEmployee)} on ${date}? Review the status and punch times before confirming.`)) return;
    setProcessing(true); setError(''); setSuccess('');
    try {
      const record = await A.manualManageAttendance({ employeeId: selectedEmployee.id, date, status: editStatus, workLocation: editLocation, ...(editIn ? { checkInAt: editIn } : {}), ...(editOut ? { checkOutAt: editOut } : {}), reason: editReason.trim() });
      setSuccess('Attendance change saved.'); setEditorOpen(false); await load(); setAudit(await A.fetchManualAttendanceAudit(record.id));
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Attendance change failed.'); }
    finally { setProcessing(false); }
  };

  if (!canManage) return null;
  return <section id="attendance-actions" className="overflow-hidden rounded-xl border border-border bg-card shadow-sm">
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-4"><div><h2 className="font-semibold">Quick Attendance</h2><p className="mt-1 text-xs text-muted-foreground">Administrative punches are disabled unless the organization enables them. Every exception requires an audit reason.</p></div><button type="button" onClick={() => void load()} disabled={loading || processing} className="inline-flex h-9 items-center gap-2 rounded-lg border border-border px-3 text-sm hover:bg-muted disabled:opacity-60"><RefreshCw className="h-4 w-4"/>Refresh</button></div>
    <div className="grid gap-4 p-4 xl:grid-cols-[minmax(250px,0.8fr)_minmax(0,1.8fr)]">
      <div className="space-y-3">
        <label className="relative block"><Search className="absolute left-3 top-3 h-4 w-4 text-muted-foreground"/><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search employees" className="h-10 w-full rounded-lg border border-border bg-background pl-9 pr-3 text-sm"/></label>
        <label className="block text-xs font-medium text-muted-foreground">Department<select value={departmentId} onChange={(event) => { setDepartmentId(event.target.value); setPage(1); }} className="mt-1 h-10 w-full rounded-lg border border-border bg-background px-3 text-sm text-foreground"><option value="">All departments</option>{departments.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
        <label className="block text-xs font-medium text-muted-foreground">Attendance date<input type="date" value={date} max={roster?.organizationDate} onChange={(event) => { setDate(event.target.value); setPage(1); }} className="mt-1 h-10 w-full rounded-lg border border-border bg-background px-3 text-sm text-foreground"/></label>
        {manualPunchAllowed ? <label className="block text-xs font-medium text-muted-foreground">Quick punch exception reason (required)<textarea value={manualPunchReason} onChange={(event) => setManualPunchReason(event.target.value)} minLength={3} maxLength={500} rows={2} placeholder="Explain why verified employee evidence is unavailable" className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground"/></label> : <p className="rounded-lg bg-muted/50 p-3 text-xs text-muted-foreground">Quick punches are disabled by organization policy. Use Manage attendance for an audited correction.</p>}
        <label className="block text-xs font-medium text-muted-foreground">Employee<select value={employeeId} onChange={(event) => setEmployeeId(event.target.value)} className="mt-1 h-10 w-full rounded-lg border border-border bg-background px-3 text-sm text-foreground"><option value="">Select employee</option>{employees.map((employee) => <option key={employee.id} value={employee.id}>{employee.employeeId} · {employeeName(employee)}</option>)}</select></label>
        <div className="rounded-xl border border-border bg-muted/30 p-4">
        {loading ? <p className="text-sm text-muted-foreground">Loading attendance roster…</p> : selectedEmployee ? <><div className="flex items-start justify-between gap-3"><div><p className="font-semibold">{employeeName(selectedEmployee)}</p><p className="text-xs text-muted-foreground">{selectedEmployee.employeeId} · {selectedEmployee.department?.name ?? 'Unassigned'}</p></div><span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${selectedRecord?.checkInAt && !selectedRecord.checkOutAt ? 'bg-success/10 text-success' : selectedRecord?.checkOutAt ? 'bg-muted text-muted-foreground' : 'bg-warning/10 text-warning'}`}>{stateFor(selectedRecord)}</span></div><p className="mt-3 text-xs text-muted-foreground">Punch in: {formatPunchTime(selectedRecord?.checkInAt, roster?.timeZone)} <span className="mx-1">·</span> Punch out: {formatPunchTime(selectedRecord?.checkOutAt, roster?.timeZone)}</p><div className="mt-4 flex flex-wrap gap-2">{manualPunchAllowed && currentDate && !selectedRecord && <button type="button" disabled={processing || manualPunchReason.trim().length < 3} onClick={() => void doIndividual('PUNCH_IN', selectedEmployee)} className="inline-flex h-9 items-center gap-2 rounded-lg bg-success px-3 text-sm font-semibold text-white disabled:opacity-60"><Check className="h-4 w-4"/>Quick Punch-In</button>}{manualPunchAllowed && currentDate && selectedRecord?.checkInAt && !selectedRecord.checkOutAt && <button type="button" disabled={processing || manualPunchReason.trim().length < 3} onClick={() => void doIndividual('PUNCH_OUT', selectedEmployee)} className="inline-flex h-9 items-center gap-2 rounded-lg bg-primary px-3 text-sm font-semibold text-primary-foreground disabled:opacity-60"><Clock3 className="h-4 w-4"/>Quick Punch-Out</button>}<button type="button" disabled={processing} onClick={() => void openEditor()} className="h-9 rounded-lg border border-border px-3 text-sm hover:bg-background">Manage attendance</button></div>{!currentDate && <p className="mt-3 text-xs text-warning">Quick punches use the organization’s current date. Manual history changes require a reason and are audited.</p>}</> : <p className="text-sm text-muted-foreground">Select an employee to view the current attendance status.</p>}
        </div>
      </div>
      <div className="min-w-0 rounded-xl border border-border">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border p-3"><div><p className="font-semibold">{departmentId ? `${departments.find((item) => item.id === departmentId)?.name ?? 'Department'} attendance` : 'Employee attendance'}</p><p className="text-xs text-muted-foreground">{roster ? `${roster.total} active employees · ${date} (${roster.timeZone})` : '—'}</p></div><label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={onPageSelected} disabled={!employees.length || loading} onChange={(event) => setSelectedIds(event.target.checked ? [...new Set([...selectedIds, ...employees.map((employee) => employee.id)])] : selectedIds.filter((id) => !employees.some((employee) => employee.id === id)))} />Select all on page</label></div>
        {selectedIds.length > 0 && <div className="flex flex-wrap items-center gap-2 border-b border-border bg-primary/5 px-3 py-2"><span className="mr-auto text-xs font-medium">{selectedIds.length} selected</span>{manualPunchAllowed && <><button type="button" disabled={processing || !currentDate || manualPunchReason.trim().length < 3} onClick={() => setConfirmAction('PUNCH_IN')} className="rounded-lg bg-success px-3 py-2 text-xs font-semibold text-white disabled:opacity-50">Bulk Punch-In</button><button type="button" disabled={processing || !currentDate || manualPunchReason.trim().length < 3} onClick={() => setConfirmAction('PUNCH_OUT')} className="rounded-lg bg-primary px-3 py-2 text-xs font-semibold text-primary-foreground disabled:opacity-50">Bulk Punch-Out</button></>}<button type="button" onClick={() => setSelectedIds([])} className="rounded-lg border border-border px-3 py-2 text-xs">Clear</button></div>}
        <div className="max-h-[34rem] overflow-auto"><table className="w-full min-w-[650px] text-left text-sm"><thead className="sticky top-0 z-[1] bg-muted text-xs text-muted-foreground"><tr><th className="w-10 p-3"><span className="sr-only">Select</span></th><th className="p-3">Employee</th><th className="p-3">Department</th><th className="p-3">Status</th><th className="p-3">Punches</th><th className="p-3 text-right">Action</th></tr></thead><tbody className="divide-y divide-border">{employees.map((employee) => { const record = employee.attendance; return <tr key={employee.id} className="hover:bg-muted/30"><td className="p-3"><input aria-label={`Select ${employeeName(employee)}`} type="checkbox" checked={selectedIds.includes(employee.id)} onChange={(event) => setSelectedIds(event.target.checked ? [...selectedIds, employee.id] : selectedIds.filter((id) => id !== employee.id))}/></td><td className="p-3"><button type="button" onClick={() => setEmployeeId(employee.id)} className="text-left"><span className="block font-medium">{employeeName(employee)}</span><span className="text-xs text-muted-foreground">{employee.employeeId}</span></button></td><td className="p-3 text-muted-foreground">{employee.department?.name ?? '—'}</td><td className="p-3"><span className={`whitespace-nowrap rounded-full px-2 py-1 text-[11px] font-semibold ${record?.checkInAt && !record.checkOutAt ? 'bg-success/10 text-success' : record?.checkOutAt ? 'bg-muted text-muted-foreground' : 'bg-warning/10 text-warning'}`}>{stateFor(record)}</span></td><td className="p-3 text-xs text-muted-foreground">{formatPunchTime(record?.checkInAt, roster?.timeZone)} / {formatPunchTime(record?.checkOutAt, roster?.timeZone)}</td><td className="p-3 text-right">{manualPunchAllowed && currentDate && !record ? <button type="button" disabled={processing || manualPunchReason.trim().length < 3} onClick={() => void doIndividual('PUNCH_IN', employee)} className="rounded-lg bg-success px-2.5 py-1.5 text-xs font-semibold text-white disabled:opacity-50">Punch-In</button> : manualPunchAllowed && currentDate && record?.checkInAt && !record.checkOutAt ? <button type="button" disabled={processing || manualPunchReason.trim().length < 3} onClick={() => void doIndividual('PUNCH_OUT', employee)} className="rounded-lg bg-primary px-2.5 py-1.5 text-xs font-semibold text-primary-foreground disabled:opacity-50">Punch-Out</button> : <span className="text-xs text-muted-foreground">—</span>}</td></tr>; })}{!loading && !employees.length && <tr><td colSpan={6} className="p-8 text-center text-sm text-muted-foreground">No active employees match this department and search.</td></tr>}</tbody></table></div>
        <div className="flex items-center justify-between border-t border-border px-3 py-2 text-xs text-muted-foreground"><span>Page {roster?.page ?? page} of {Math.max(1, roster?.totalPages ?? 1)} · up to 100 employees per batch</span><div className="flex gap-2"><button type="button" disabled={page <= 1 || loading} onClick={() => setPage((value) => value - 1)} className="rounded border border-border px-2 py-1 disabled:opacity-40">Previous</button><button type="button" disabled={!roster || page >= roster.totalPages || loading} onClick={() => setPage((value) => value + 1)} className="rounded border border-border px-2 py-1 disabled:opacity-40">Next</button></div></div>
      </div>
    </div>
    {error && <p role="alert" className="border-t border-danger/20 bg-danger/5 px-5 py-3 text-sm text-danger">{error}</p>}{success && <p role="status" className="border-t border-success/20 bg-success/5 px-5 py-3 text-sm text-success">{success}</p>}
    {bulkResult && <div className="border-t border-border p-4"><p className="text-sm font-semibold">Bulk result · {bulkResult.updated} updated · {bulkResult.skipped} skipped · {bulkResult.failed} failed</p><ul className="mt-2 max-h-32 space-y-1 overflow-auto text-xs text-muted-foreground">{bulkResult.results.filter((result) => result.status !== 'UPDATED').map((result) => <li key={result.employeeId}>{employees.find((employee) => employee.id === result.employeeId)?.employeeId ?? result.employeeId}: {result.status.toLowerCase()} — {result.reason}</li>)}</ul></div>}
    {confirmAction && <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 p-4" role="presentation"><div role="dialog" aria-modal="true" aria-labelledby="bulk-attendance-title" className="w-full max-w-lg rounded-2xl border border-border bg-card p-5 shadow-2xl"><div className="flex items-start justify-between gap-3"><div><h3 id="bulk-attendance-title" className="text-lg font-semibold">Confirm {confirmAction === 'PUNCH_IN' ? 'Bulk Punch-In' : 'Bulk Punch-Out'}</h3><p className="mt-1 text-sm text-muted-foreground">Review the employees before applying this attendance action.</p></div><button type="button" onClick={() => setConfirmAction(null)} aria-label="Close confirmation" className="rounded-lg p-2 hover:bg-muted"><X className="h-4 w-4"/></button></div><dl className="mt-4 grid grid-cols-2 gap-3 rounded-xl bg-muted/40 p-4 text-sm"><div><dt className="text-xs text-muted-foreground">Selected employees</dt><dd className="mt-1 font-semibold">{selectedIds.length}</dd></div><div><dt className="text-xs text-muted-foreground">Department</dt><dd className="mt-1 font-semibold">{departmentId ? departments.find((item) => item.id === departmentId)?.name : 'All departments'}</dd></div><div><dt className="text-xs text-muted-foreground">Attendance date</dt><dd className="mt-1 font-semibold">{date} · {roster?.timeZone}</dd></div><div><dt className="text-xs text-muted-foreground">Requested action</dt><dd className="mt-1 font-semibold">{confirmAction === 'PUNCH_IN' ? 'Punch-In' : 'Punch-Out'}</dd></div><div className="col-span-2"><dt className="text-xs text-muted-foreground">Audit reason</dt><dd className="mt-1 font-medium">{manualPunchReason.trim()}</dd></div><div className="col-span-2 flex items-center gap-2 rounded-lg bg-warning/10 p-3 text-warning"><Users className="h-4 w-4 shrink-0"/><span>{notEligibleCount} selected employee(s) are already punched or otherwise ineligible and will be skipped or reported.</span></div></dl><div className="mt-5 flex justify-end gap-2"><button type="button" disabled={processing} onClick={() => setConfirmAction(null)} className="rounded-lg border border-border px-4 py-2 text-sm">Cancel</button><button type="button" disabled={processing || manualPunchReason.trim().length < 3} onClick={() => void doBulk()} className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-60">{processing ? 'Processing…' : 'Confirm and process'}</button></div></div></div>}
    {editorOpen && selectedEmployee && <div className="fixed inset-0 z-[110] flex items-center justify-center overflow-y-auto bg-black/50 p-4" role="presentation"><div role="dialog" aria-modal="true" aria-labelledby="attendance-editor-title" className="my-auto w-full max-w-2xl rounded-2xl border border-border bg-card p-5 shadow-2xl sm:p-6"><div className="flex items-start justify-between gap-3"><div><h3 id="attendance-editor-title" className="text-lg font-semibold">Manage attendance</h3><p className="mt-1 text-sm text-muted-foreground">{employeeName(selectedEmployee)} · {selectedEmployee.employeeId} · {date} ({roster?.timeZone})</p></div><button type="button" onClick={() => setEditorOpen(false)} aria-label="Close attendance editor" className="rounded-lg p-2 hover:bg-muted"><X className="h-4 w-4"/></button></div><div className="mt-5 grid gap-4 sm:grid-cols-2"><label className="text-sm">Attendance date<input type="date" value={date} max={roster?.organizationDate} onChange={(event) => { setDate(event.target.value); setEditorOpen(false); }} className="mt-1 h-10 w-full rounded-lg border border-border bg-background px-3" /></label><label className="text-sm">Status<select value={editStatus} onChange={(event) => setEditStatus(event.target.value as A.AttendanceStatus)} className="mt-1 h-10 w-full rounded-lg border border-border bg-background px-3">{(['PRESENT','LATE','ABSENT','ON_LEAVE','HALF_DAY','EARLY_LEAVE'] as A.AttendanceStatus[]).map((status) => <option key={status} value={status}>{status.replaceAll('_',' ')}</option>)}</select></label><label className="text-sm">Work location<select value={editLocation} onChange={(event) => setEditLocation(event.target.value as A.AttendanceWorkLocation)} className="mt-1 h-10 w-full rounded-lg border border-border bg-background px-3"><option value="OFFICE">Office</option><option value="WFH">Work from home</option><option value="REMOTE">Remote</option></select></label><label className="text-sm">Punch in<input type="datetime-local" value={editIn} onChange={(event) => setEditIn(event.target.value)} className="mt-1 h-10 w-full rounded-lg border border-border bg-background px-3" /></label><label className="text-sm">Punch out<input type="datetime-local" value={editOut} onChange={(event) => setEditOut(event.target.value)} className="mt-1 h-10 w-full rounded-lg border border-border bg-background px-3" /></label><label className="text-sm sm:col-span-2">Reason (required)<textarea value={editReason} onChange={(event) => setEditReason(event.target.value)} minLength={3} rows={3} placeholder="Explain the source and reason for this manual entry or correction" className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2" /></label></div><div className="mt-4 rounded-xl bg-muted/40 p-3 text-sm"><p className="font-semibold">Review change</p><p className="mt-1 text-muted-foreground">{selectedRecord ? `${selectedRecord.status} → ${editStatus}` : `New record · ${editStatus}`} · In: {editIn || '—'} · Out: {editOut || '—'}</p></div><div className="mt-5 flex justify-end gap-2"><button type="button" disabled={processing} onClick={() => setEditorOpen(false)} className="rounded-lg border border-border px-4 py-2 text-sm">Cancel</button><button type="button" disabled={processing || editReason.trim().length < 3} onClick={() => void saveManual()} className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50">{processing ? 'Saving…' : 'Review and save'}</button></div><section className="mt-6 border-t border-border pt-4"><h4 className="font-semibold">Manual change history</h4>{audit.length ? <ol className="mt-2 max-h-48 space-y-2 overflow-auto">{audit.map((entry) => { const old = entry.oldValues ?? {}; const next = entry.newValues ?? {}; return <li key={entry.id} className="rounded-lg border border-border p-3 text-xs"><p className="font-medium">{entry.action.replaceAll('.',' ')} · {entry.user ? `${entry.user.firstName} ${entry.user.lastName}` : 'Former user'}</p><p className="mt-1 text-muted-foreground">{formatTimestamp(entry.createdAt, roster?.timeZone)} · {String(old.status ?? '—')} → {String(next.status ?? '—')}</p><p className="mt-1 text-muted-foreground">Punches: {formatTimestamp(typeof old.checkInAt === 'string' ? old.checkInAt : null, roster?.timeZone)} / {formatTimestamp(typeof old.checkOutAt === 'string' ? old.checkOutAt : null, roster?.timeZone)} → {formatTimestamp(typeof next.checkInAt === 'string' ? next.checkInAt : null, roster?.timeZone)} / {formatTimestamp(typeof next.checkOutAt === 'string' ? next.checkOutAt : null, roster?.timeZone)}</p><p className="mt-1 text-muted-foreground">{String(next.reason ?? '')}</p></li>; })}</ol> : <p className="mt-2 text-xs text-muted-foreground">No manual changes have been recorded for this attendance entry.</p>}</section></div></div>}
  </section>;
}
