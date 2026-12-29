'use client';

import { FormEvent, useCallback, useEffect, useState } from 'react';
import { Clock3 } from 'lucide-react';
import { apiFetch } from '@/lib/http';
import { createShift, fetchShifts, assignShift, updateShift, type Shift } from '@/lib/attendance';
import { localDateInputValue } from '@/lib/date-input';
import { fetchDepartments } from '@/lib/employees';

type Employee = { id: string; employeeId: string; user: { firstName: string; lastName: string } };
type Department = { id: string; name: string };
type Assignment = { id: string; effectiveFrom: string; effectiveTo: string | null; shift: { name: string; startTime: string; endTime: string; isActive: boolean }; employeeProfile: { employeeId: string; user: { firstName: string; lastName: string } } | null; department: Department | null };
const blank = { name: '', startTime: '09:00', endTime: '17:00', gracePeriodMinutes: 0, breakMinutes: 0, workdays: [] as number[] };

export function ShiftManagement() {
  const [shifts, setShifts] = useState<Shift[]>([]); const [employees, setEmployees] = useState<Employee[]>([]); const [departments, setDepartments] = useState<Department[]>([]);
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [form, setForm] = useState(blank); const [editing, setEditing] = useState<string | null>(null);
  const [assignmentTarget, setAssignmentTarget] = useState<'employee'|'department'>('employee'); const [employeeId, setEmployeeId] = useState(''); const [departmentId, setDepartmentId] = useState(''); const [shiftId, setShiftId] = useState(''); const [effectiveFrom, setEffectiveFrom] = useState(localDateInputValue());
  const [busy, setBusy] = useState(false); const [error, setError] = useState(''); const [notice, setNotice] = useState('');
  const refresh = useCallback(async () => {
    const [shiftRows, employeeResponse, assignmentRows, departmentRows] = await Promise.all([fetchShifts(), apiFetch('/employees?page=1&pageSize=100').then((response) => response.json()), apiFetch('/attendance/shift-assignments').then((response) => response.json()), fetchDepartments()]);
    setShifts(shiftRows); setEmployees((employeeResponse.data ?? []) as Employee[]); setAssignments(assignmentRows as Assignment[]); setDepartments(departmentRows);
    setShiftId((current) => current || shiftRows.find((item) => item.isActive)?.id || '');
  }, []);
  useEffect(() => { void refresh().catch((cause) => setError(cause instanceof Error ? cause.message : 'Shift data could not be loaded.')); }, [refresh]);
  const submit = async (event: FormEvent) => {
    event.preventDefault(); setBusy(true); setError(''); setNotice('');
    try {
      const payload = { ...form, workdays: [...form.workdays].sort((a, b) => a - b), isActive: true };
      if (editing) await updateShift(editing, payload); else await createShift(payload);
      setEditing(null); setForm(blank); setNotice(editing ? 'Shift updated.' : 'Shift created.'); await refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Shift could not be saved.'); }
    finally { setBusy(false); }
  };
  const saveAssignment = async () => {
    if (!(assignmentTarget === 'employee' ? employeeId : departmentId) || !shiftId) return; setBusy(true); setError(''); setNotice('');
    try { await assignShift({ ...(assignmentTarget === 'employee' ? { employeeId } : { departmentId }), shiftId, effectiveFrom }); setNotice(assignmentTarget === 'employee' ? 'Employee shift assignment saved.' : 'Department shift assignment saved.'); await refresh(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Shift assignment could not be saved.'); }
    finally { setBusy(false); }
  };
  const toggleDay = (day: number) => setForm((current) => ({ ...current, workdays: current.workdays.includes(day) ? current.workdays.filter((value) => value !== day) : [...current.workdays, day] }));
  return <section className="space-y-5 rounded-2xl border border-border bg-card p-5 shadow-sm sm:p-7">
    <header><h2 className="text-lg font-semibold">Shift management</h2><p className="mt-1 text-sm text-muted-foreground">Configure schedules for departments and individual employees. Individual assignments override department schedules.</p></header>
    {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}</p>}{notice && <p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p>}
    <div className="grid gap-5 lg:grid-cols-2">
      <form onSubmit={(event) => void submit(event)} className="space-y-3 rounded-xl border border-border p-4">
        <h3 className="font-semibold">{editing ? 'Edit shift' : 'Create shift'}</h3>
        <input required maxLength={80} placeholder="Shift name" value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} className="h-10 w-full rounded-lg border border-border bg-background px-3 text-sm" />
        <div className="grid grid-cols-2 gap-3"><label className="text-sm">Start<input required type="time" value={form.startTime} onChange={(event) => setForm({ ...form, startTime: event.target.value })} className="mt-1 h-10 w-full rounded-lg border border-border bg-background px-2" /></label><label className="text-sm">End<input required type="time" value={form.endTime} onChange={(event) => setForm({ ...form, endTime: event.target.value })} className="mt-1 h-10 w-full rounded-lg border border-border bg-background px-2" /></label></div>
        <div className="grid grid-cols-2 gap-3"><label className="text-sm">Grace (minutes)<input type="number" min="0" max="240" value={form.gracePeriodMinutes} onChange={(event) => setForm({ ...form, gracePeriodMinutes: Number(event.target.value) })} className="mt-1 h-10 w-full rounded-lg border border-border bg-background px-3" /></label><label className="text-sm">Break minutes<input type="number" min="0" max="480" value={form.breakMinutes} onChange={(event) => setForm({ ...form, breakMinutes: Number(event.target.value) })} className="mt-1 h-10 w-full rounded-lg border border-border bg-background px-3" /></label></div>
        <fieldset><legend className="text-sm font-medium">Working days</legend><p className="mt-1 text-xs text-muted-foreground">Choose the days this shift is scheduled. No weekday pattern is preselected.</p><div className="mt-2 flex flex-wrap gap-2">{['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((label, day) => <label key={label} className={`flex items-center gap-1 rounded-md border px-2 py-1 text-xs transition-colors ${form.workdays.includes(day) ? 'border-blue-300 bg-blue-50 text-blue-800 dark:border-blue-900 dark:bg-blue-950/40 dark:text-blue-300' : 'border-border text-muted-foreground'}`}><input type="checkbox" checked={form.workdays.includes(day)} onChange={() => toggleDay(day)} />{label}</label>)}</div></fieldset>
        <div className="flex gap-2"><button disabled={busy || form.workdays.length === 0} className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{editing ? 'Save shift' : 'Create shift'}</button>{editing && <button type="button" onClick={() => { setEditing(null); setForm(blank); }} className="rounded-lg border border-border px-4 py-2 text-sm">Cancel</button>}</div>
      </form>
      <div className="space-y-3">
        {shifts.map((shift) => <article key={shift.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border p-4"><div><p className="flex items-center gap-2 font-semibold"><Clock3 className={`h-4 w-4 ${shift.isActive ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-500 dark:text-slate-400'}`} />{shift.name}<span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${shift.isActive ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300' : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'}`}>{shift.isActive ? 'Active' : 'Inactive'}</span></p><p className="text-sm text-muted-foreground">{shift.startTime}–{shift.endTime} · {shift.gracePeriodMinutes} min grace · {shift.workdays.map((day) => ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][day]).join(', ')}</p></div><div className="flex gap-2"><button type="button" onClick={() => { setEditing(shift.id); setForm({ name: shift.name, startTime: shift.startTime, endTime: shift.endTime, gracePeriodMinutes: shift.gracePeriodMinutes, breakMinutes: shift.breakMinutes, workdays: shift.workdays }); }} className="rounded-lg border border-border px-3 py-1.5 text-xs">Edit</button><button type="button" disabled={busy} onClick={() => void updateShift(shift.id, { isActive: !shift.isActive }).then(refresh).catch((cause) => setError(cause instanceof Error ? cause.message : 'Shift could not be updated.'))} className="rounded-lg border border-border px-3 py-1.5 text-xs">{shift.isActive ? 'Deactivate' : 'Activate'}</button></div></article>)}
        {!shifts.length && <p className="rounded-xl border border-dashed border-border p-5 text-sm text-muted-foreground">No shifts configured yet.</p>}
        <div className="rounded-xl border border-border p-4"><h3 className="font-semibold">Assign a shift</h3><div className="mt-3 grid gap-3 sm:grid-cols-2"><select aria-label="Assignment scope" value={assignmentTarget} onChange={(event) => setAssignmentTarget(event.target.value as 'employee'|'department')} className="h-10 rounded-lg border border-border bg-background px-2 text-sm"><option value="employee">Individual employee</option><option value="department">Entire department</option></select>{assignmentTarget==='employee'?<select aria-label="Employee" value={employeeId} onChange={(event) => setEmployeeId(event.target.value)} className="h-10 rounded-lg border border-border bg-background px-2 text-sm"><option value="">Select employee</option>{employees.map((item) => <option key={item.id} value={item.id}>{item.employeeId} · {item.user.firstName} {item.user.lastName}</option>)}</select>:<select aria-label="Department" value={departmentId} onChange={(event) => setDepartmentId(event.target.value)} className="h-10 rounded-lg border border-border bg-background px-2 text-sm"><option value="">Select department</option>{departments.map((department) => <option key={department.id} value={department.id}>{department.name}</option>)}</select>}<select aria-label="Shift" value={shiftId} onChange={(event) => setShiftId(event.target.value)} className="h-10 rounded-lg border border-border bg-background px-2 text-sm"><option value="">Shift</option>{shifts.filter((item) => item.isActive).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select><input aria-label="Effective from" type="date" value={effectiveFrom} onChange={(event) => setEffectiveFrom(event.target.value)} className="h-10 rounded-lg border border-border bg-background px-2 text-sm" /></div><button type="button" disabled={busy || !(assignmentTarget==='employee'?employeeId:departmentId) || !shiftId} onClick={() => void saveAssignment()} className="mt-3 rounded-lg border border-border px-4 py-2 text-sm font-semibold disabled:opacity-50">Assign shift</button></div>
        <div className="rounded-xl border border-border p-4"><h3 className="font-semibold">Shift assignments</h3>{assignments.length ? <ul className="mt-2 divide-y divide-border">{assignments.map((assignment) => <li key={assignment.id} className="py-2 text-sm"><span className="font-medium">{assignment.employeeProfile?`${assignment.employeeProfile.employeeId} · ${assignment.employeeProfile.user.firstName} ${assignment.employeeProfile.user.lastName}`:`Department · ${assignment.department?.name??'Unknown'}`}</span><span className="block text-xs text-muted-foreground">{assignment.shift.name} ({assignment.shift.startTime}–{assignment.shift.endTime}) · from {new Date(assignment.effectiveFrom).toLocaleDateString()}{assignment.effectiveTo ? ` to ${new Date(assignment.effectiveTo).toLocaleDateString()}` : ' · active assignment'}</span></li>)}</ul> : <p className="mt-2 text-sm text-muted-foreground">No shift assignments yet.</p>}</div>
      </div>
    </div>
  </section>;
}
