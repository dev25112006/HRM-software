'use client';

import { FormEvent, useCallback, useEffect, useState } from 'react';
import { apiFetch } from '@/lib/http';
import { useAuth } from '@/lib/use-auth';

type Department = {
  id: string; name: string; code: string | null; description: string | null; isActive: boolean;
  branchId: string | null; headId: string | null; parentId: string | null;
  branch: { id: string; name: string } | null; parent: { id: string; name: string } | null;
  head: { id: string; employeeId: string; user: { firstName: string; lastName: string; email: string } } | null;
  employeeProfiles: Array<{ id: string; employeeId: string; employmentStatus: string; user: { firstName: string; lastName: string; email: string } }>;
};
type Employee = { id: string; employeeId: string; user: { firstName: string; lastName: string } };
type Branch = { id: string; name: string };
type DepartmentResponse = { data: Department[]; count: number; limit: number | null; reached: boolean };
type DepartmentArchivePreview = { dryRun: true; organizationId: string; departmentId: string; department: { id: string; name: string; code: string | null; isActive: boolean }; action: 'ARCHIVE_ONLY'; willFreeActiveDepartmentSlot: boolean; deletesRecords: false; references: Record<string, number> };
type FormValues = { name: string; code: string; description: string; branchId: string; headId: string; parentId: string; isActive: boolean };
const emptyForm: FormValues = { name: '', code: '', description: '', branchId: '', headId: '', parentId: '', isActive: true };

async function readResponse<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => null) as { message?: string | string[] } | null;
  if (!response.ok) throw new Error(Array.isArray(body?.message) ? body.message.join(', ') : body?.message ?? `Request failed (${response.status})`);
  return body as T;
}

export function DepartmentManagement() {
  const { user } = useAuth();
  const [result, setResult] = useState<DepartmentResponse | null>(null);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [form, setForm] = useState<FormValues>(emptyForm);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [archivePreview, setArchivePreview] = useState<DepartmentArchivePreview | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const [departments, employeeResponse, branchResponse] = await Promise.all([
        apiFetch('/settings/departments').then(readResponse<DepartmentResponse>),
        apiFetch('/employees?page=1&pageSize=100').then(readResponse<{ data: Employee[] }>),
        apiFetch('/employees/branches').then(readResponse<Branch[]>),
      ]);
      setResult(departments); setEmployees(employeeResponse.data); setBranches(branchResponse);
      setError('');
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Departments could not be loaded.'); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  const submit = async (event: FormEvent) => {
    event.preventDefault(); setError(''); setNotice(''); setSaving(true);
    try {
      const payload = { name: form.name, code: form.code || null, description: form.description || null, branchId: form.branchId || null, headId: form.headId || null, parentId: form.parentId || null, ...(editingId ? { isActive: form.isActive } : {}) };
      await readResponse(await apiFetch(editingId ? `/settings/departments/${editingId}` : '/settings/departments', { method: editingId ? 'PATCH' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) }));
      setForm(emptyForm); setEditingId(null); setNotice(editingId ? 'Department updated.' : 'Department created.'); await refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Department could not be saved.'); }
    finally { setSaving(false); }
  };

  const edit = (department: Department) => {
    setEditingId(department.id); setForm({ name: department.name, code: department.code ?? '', description: department.description ?? '', branchId: department.branchId ?? '', headId: department.headId ?? '', parentId: department.parentId ?? '', isActive: department.isActive }); setNotice(''); setError('');
  };

  const archive = async (department: Department) => {
    setSaving(true); setError(''); setNotice(''); setArchivePreview(null);
    try { setArchivePreview(await readResponse<DepartmentArchivePreview>(await apiFetch(`/settings/departments/${department.id}/archive-preview`))); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Department archive preview could not be loaded.'); }
    finally { setSaving(false); }
  };

  const confirmArchive = async () => {
    if (!archivePreview) return;
    setSaving(true); setError(''); setNotice('');
    try { await readResponse(await apiFetch(`/settings/departments/${archivePreview.departmentId}/archive`, { method: 'PATCH' })); setArchivePreview(null); setNotice('Department archived. Employee and historical references were preserved.'); await refresh(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Department could not be archived.'); }
    finally { setSaving(false); }
  };

  return <section id="department-management" className="space-y-5 rounded-2xl border border-border bg-card p-5 shadow-sm sm:p-7">
    <header><h2 className="text-lg font-semibold">Department management</h2><p className="mt-1 text-sm text-muted-foreground">Create and manage departments, department heads, branches, and employee assignments.</p></header>
    {result && <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-muted/60 px-4 py-3"><p className="text-sm font-semibold">{result.count}{result.limit === null ? '' : `/${result.limit}`} active departments</p><p className="text-xs text-muted-foreground">Archived departments remain in history and do not use an active department slot.</p>{result.reached && <p role="status" className="text-sm text-amber-800 dark:text-amber-200">Your active department limit has been reached. Archive an unused department or upgrade your plan.</p>}</div>}
    {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}</p>}{notice && <p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p>}
    {archivePreview && <section role="dialog" aria-modal="true" aria-labelledby="department-archive-preview-title" className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-amber-950"><h3 id="department-archive-preview-title" className="font-semibold">Archive preview · dry run</h3><p className="mt-1 text-sm">Department: {archivePreview.department.name} · ID {archivePreview.departmentId} · organization {archivePreview.organizationId}</p><p className="mt-1 text-sm">Archiving only marks this department inactive. It will not delete or reassign employee or historical records.</p><div className="mt-3 grid gap-1 text-xs sm:grid-cols-2">{Object.entries(archivePreview.references).map(([key, count]) => <p key={key}>{key.replaceAll(/([A-Z])/g, ' $1')}: <strong>{count}</strong></p>)}</div><p className="mt-3 text-xs">This will {archivePreview.willFreeActiveDepartmentSlot ? 'free one active department slot' : 'not change the active department count'}.</p><div className="mt-4 flex gap-2"><button type="button" disabled={saving} onClick={() => void confirmArchive()} className="rounded-lg bg-amber-800 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50">{saving ? 'Archiving…' : 'Confirm archive'}</button><button type="button" disabled={saving} onClick={() => setArchivePreview(null)} className="rounded-lg border border-amber-400 px-3 py-2 text-sm">Cancel</button></div></section>}
    {loading ? <div aria-busy="true" className="h-24 animate-pulse rounded-xl bg-muted" /> : <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
      <form onSubmit={submit} className="space-y-3 rounded-xl border border-border p-4">
        <h3 className="font-semibold">{editingId ? 'Edit department' : 'Create department'}</h3>
        <label className="block text-sm">Name<input required minLength={2} maxLength={120} value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} className="mt-1 block h-10 w-full rounded-lg border border-border bg-background px-3" /></label>
        <label className="block text-sm">Code<input maxLength={32} value={form.code} onChange={(event) => setForm({ ...form, code: event.target.value })} className="mt-1 block h-10 w-full rounded-lg border border-border bg-background px-3" /></label>
        <label className="block text-sm">Description<textarea maxLength={1000} rows={2} value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} className="mt-1 block w-full rounded-lg border border-border bg-background px-3 py-2" /></label>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block text-sm">Branch<select value={form.branchId} onChange={(event) => setForm({ ...form, branchId: event.target.value })} className="mt-1 block h-10 w-full rounded-lg border border-border bg-background px-2"><option value="">No branch</option>{branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}</select></label>
          <label className="block text-sm">Department head<select value={form.headId} onChange={(event) => setForm({ ...form, headId: event.target.value })} className="mt-1 block h-10 w-full rounded-lg border border-border bg-background px-2"><option value="">No department head</option>{employees.map((employee) => <option key={employee.id} value={employee.id}>{employee.user.firstName} {employee.user.lastName} · {employee.employeeId}</option>)}</select></label>
        </div>
        <label className="block text-sm">Parent department<select value={form.parentId} onChange={(event) => setForm({ ...form, parentId: event.target.value })} className="mt-1 block h-10 w-full rounded-lg border border-border bg-background px-2"><option value="">No parent department</option>{result?.data.filter((department) => department.id !== editingId && (department.isActive || department.id === form.parentId)).map((department) => <option key={department.id} value={department.id}>{department.name}{department.isActive ? '' : ' · Archived (existing reference)'}</option>)}</select></label>
        {editingId && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.isActive} onChange={(event) => setForm({ ...form, isActive: event.target.checked })} />Active department</label>}
        <div className="flex gap-2"><button disabled={saving || (!editingId && Boolean(result?.reached))} className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50">{saving ? 'Saving…' : editingId ? 'Save changes' : 'Create department'}</button>{editingId && <button type="button" onClick={() => { setEditingId(null); setForm(emptyForm); }} className="rounded-lg border border-border px-4 py-2 text-sm">Cancel</button>}</div>
      </form>
      <div className="space-y-3">{result?.data.map((department) => <article key={department.id} className="rounded-xl border border-border p-4">
        <div className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="font-semibold">{department.name} {!department.isActive && <span className="text-xs text-muted-foreground">· Archived</span>}</h3><p className="text-xs text-muted-foreground">{department.code || 'No code'}{department.branch ? ` · ${department.branch.name}` : ''}{department.head ? ` · Head: ${department.head.user.firstName} ${department.head.user.lastName}` : ''}</p>{department.description && <p className="mt-2 text-sm text-muted-foreground">{department.description}</p>}</div><div className="flex gap-2"><button type="button" onClick={() => edit(department)} className="rounded-lg border border-border px-3 py-1.5 text-xs font-semibold">Edit</button>{department.isActive && (user?.role === 'org_admin' || user?.permissions.includes('employees.update')) && <button type="button" disabled={saving} onClick={() => void archive(department)} className="rounded-lg border border-amber-200 px-3 py-1.5 text-xs font-semibold text-amber-800">Archive</button>}</div></div>
        <details className="mt-3"><summary className="cursor-pointer text-sm font-medium">Employees ({department.employeeProfiles.length})</summary>{department.employeeProfiles.length ? <ul className="mt-2 divide-y divide-border">{department.employeeProfiles.map((employee) => <li key={employee.id} className="py-2 text-sm"><span className="font-medium">{employee.user.firstName} {employee.user.lastName}</span><span className="ml-2 text-xs text-muted-foreground">{employee.employeeId} · {employee.employmentStatus}</span></li>)}</ul> : <p className="mt-2 text-sm text-muted-foreground">No employees are assigned to this department.</p>}</details>
      </article>)}{!result?.data.length && <p className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">No departments yet. Create the first department.</p>}</div>
    </div>}
  </section>;
}
