'use client';

import { FormEvent, useCallback, useEffect, useState } from 'react';
import { apiFetch } from '@/lib/http';
import { localDateInputValue } from '@/lib/date-input';
import { fetchBranches, fetchDepartmentOptions } from '@/lib/employees';

type Holiday = { id: string; name: string; date: string; description: string | null; type: string; paid: boolean; status: 'ACTIVE' | 'INACTIVE'; branchId: string | null; departmentId: string | null; branch?: { name: string } | null; department?: { name: string } | null };
type Choice = { id: string; name: string };
type Draft = { name: string; date: string; description: string | null; type: string; paid: boolean; status: 'ACTIVE' | 'INACTIVE'; branchId: string | null; departmentId: string | null };
type ImportPreview = { rows: Array<{ row: number; valid: boolean; errors: string[]; data?: Draft }>; validCount: number; invalidCount: number };
const emptyDraft = (): Draft => ({ name: '', date: localDateInputValue(), description: '', type: 'PUBLIC', paid: true, status: 'ACTIVE', branchId: null, departmentId: null });

async function read<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new Error(body?.message ?? 'The holiday request failed.');
  return body as T;
}

export function HolidayManagement() {
  const [items, setItems] = useState<Holiday[]>([]); const [branches, setBranches] = useState<Choice[]>([]); const [departments, setDepartments] = useState<Choice[]>([]);
  const [draft, setDraft] = useState<Draft>(emptyDraft); const [editing, setEditing] = useState<string | null>(null); const [loading, setLoading] = useState(true); const [saving, setSaving] = useState(false); const [error, setError] = useState(''); const [notice, setNotice] = useState('');
  const [departmentsLoading, setDepartmentsLoading] = useState(true); const [departmentError, setDepartmentError] = useState('');
  const [importFile, setImportFile] = useState<File | null>(null); const [preview, setPreview] = useState<ImportPreview | null>(null); const [importing, setImporting] = useState(false);

  const reload = useCallback(async () => {
    setLoading(true); setError('');
    setDepartmentsLoading(true); setDepartmentError('');
    try {
      const [holidaysResult, branchesResult, departmentsResult] = await Promise.allSettled([
        apiFetch('/holidays').then((response) => read<Holiday[]>(response)),
        fetchBranches(),
        fetchDepartmentOptions(),
      ]);
      if (holidaysResult.status === 'fulfilled') setItems(holidaysResult.value);
      else setError(holidaysResult.reason instanceof Error ? holidaysResult.reason.message : 'Could not load holidays.');
      if (branchesResult.status === 'fulfilled') setBranches(branchesResult.value);
      else setError((current) => current || (branchesResult.reason instanceof Error ? branchesResult.reason.message : 'Could not load branches.'));
      if (departmentsResult.status === 'fulfilled') setDepartments(departmentsResult.value);
      else {
        setDepartments([]);
        setDepartmentError(departmentsResult.reason instanceof Error ? departmentsResult.reason.message : 'Could not load departments.');
      }
    } finally { setLoading(false); setDepartmentsLoading(false); }
  }, []);
  useEffect(() => { void reload(); }, [reload]);

  const submit = async (event: FormEvent) => {
    event.preventDefault(); setSaving(true); setError(''); setNotice('');
    try {
      const response = await apiFetch(editing ? `/holidays/${editing}` : '/holidays', { method: editing ? 'PATCH' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...draft, name: draft.name.trim(), description: draft.description?.trim() || null, branchId: draft.branchId || null, departmentId: draft.departmentId || null }) });
      await read(response); setDraft(emptyDraft()); setEditing(null); setNotice(editing ? 'Holiday updated.' : 'Holiday created.'); await reload();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not save the holiday.'); }
    finally { setSaving(false); }
  };
  const edit = (holiday: Holiday) => { setEditing(holiday.id); setDraft({ name: holiday.name, date: holiday.date.slice(0, 10), description: holiday.description, type: holiday.type, paid: holiday.paid, status: holiday.status, branchId: holiday.branchId, departmentId: holiday.departmentId }); setNotice(''); setError(''); };
  const remove = async (holiday: Holiday) => { if (!window.confirm(`Delete ${holiday.name}?`)) return; setError(''); setNotice(''); try { await read(await apiFetch(`/holidays/${holiday.id}`, { method: 'DELETE' })); setNotice('Holiday deleted.'); await reload(); } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not delete the holiday.'); } };
  const uploadFile = async (path: string) => { if (!importFile) throw new Error('Choose a CSV file first.'); const form = new FormData(); form.append('file', importFile); return apiFetch(path, { method: 'POST', body: form }); };
  const previewCsv = async () => { setError(''); setNotice(''); setImporting(true); try { setPreview(await read<ImportPreview>(await uploadFile('/holidays/import/preview'))); } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not preview the CSV.'); } finally { setImporting(false); } };
  const importCsv = async () => { setError(''); setNotice(''); setImporting(true); try { const result = await read<{ createdCount: number }>(await uploadFile('/holidays/import')); setNotice(`${result.createdCount} holiday record(s) imported.`); setPreview(null); setImportFile(null); await reload(); } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not import the CSV.'); } finally { setImporting(false); } };

  return <section className="space-y-5 rounded-2xl border border-border bg-card p-5 shadow-sm sm:p-6" aria-labelledby="holiday-management-heading">
    <header><h2 id="holiday-management-heading" className="text-lg font-semibold">Holiday management</h2><p className="mt-1 text-sm text-muted-foreground">Manage organization holidays. Paid holidays are protected from unpaid absence deductions during payroll calculation.</p></header>
    {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}</p>}{notice && <p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p>}
    <form onSubmit={(event) => void submit(event)} className="grid gap-3 rounded-xl border border-border p-4 sm:grid-cols-2 lg:grid-cols-4">
      <label className="text-sm font-medium">Holiday name<input required maxLength={160} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} className="mt-1 block h-10 w-full rounded-lg border border-border bg-background px-3" /></label>
      <label className="text-sm font-medium">Date<input required type="date" value={draft.date} onChange={(e) => setDraft({ ...draft, date: e.target.value })} className="mt-1 block h-10 w-full rounded-lg border border-border bg-background px-3" /></label>
      <label className="text-sm font-medium">Type<select value={draft.type} onChange={(e) => setDraft({ ...draft, type: e.target.value })} className="mt-1 block h-10 w-full rounded-lg border border-border bg-background px-3"><option value="PUBLIC">Public holiday</option><option value="COMPANY">Company holiday</option><option value="RELIGIOUS">Religious holiday</option><option value="OTHER">Other</option></select></label>
      <label className="text-sm font-medium">Status<select value={draft.status} onChange={(e) => setDraft({ ...draft, status: e.target.value as Draft['status'] })} className="mt-1 block h-10 w-full rounded-lg border border-border bg-background px-3"><option value="ACTIVE">Active</option><option value="INACTIVE">Inactive</option></select></label>
      <label className="text-sm font-medium">Branch<select value={draft.branchId ?? ''} onChange={(e) => setDraft({ ...draft, branchId: e.target.value || null, departmentId: null })} className="mt-1 block h-10 w-full rounded-lg border border-border bg-background px-3"><option value="">All branches</option>{branches.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
      <label className="text-sm font-medium">Department<select disabled={departmentsLoading || Boolean(departmentError)} value={draft.departmentId ?? ''} onChange={(e) => setDraft({ ...draft, departmentId: e.target.value || null })} className="mt-1 block h-10 w-full rounded-lg border border-border bg-background px-3"><option value="">All departments</option>{departments.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select>{departmentsLoading ? <span role="status" className="mt-1 block text-xs text-muted-foreground">Loading departments…</span> : departmentError ? <span role="alert" className="mt-1 block text-xs text-red-700">Departments could not be loaded: {departmentError}</span> : departments.length === 0 ? <span className="mt-1 block text-xs text-muted-foreground">No departments are configured.</span> : null}</label>
      <label className="flex items-center gap-2 self-end rounded-lg border border-border px-3 py-2.5 text-sm"><input type="checkbox" checked={draft.paid} onChange={(e) => setDraft({ ...draft, paid: e.target.checked })} />Paid holiday</label>
      <label className="text-sm font-medium sm:col-span-2 lg:col-span-4">Description<textarea maxLength={1000} rows={2} value={draft.description ?? ''} onChange={(e) => setDraft({ ...draft, description: e.target.value })} className="mt-1 block w-full rounded-lg border border-border bg-background p-3" /></label>
      <div className="flex gap-2 sm:col-span-2 lg:col-span-4"><button disabled={saving} className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60">{saving ? 'Saving…' : editing ? 'Save holiday' : 'Create holiday'}</button>{editing && <button type="button" onClick={() => { setEditing(null); setDraft(emptyDraft()); }} className="rounded-lg border border-border px-4 py-2 text-sm">Cancel edit</button>}</div>
    </form>
    <section className="space-y-3 rounded-xl border border-border p-4" aria-labelledby="holiday-csv-heading"><div><h3 id="holiday-csv-heading" className="font-semibold">Import holidays from CSV</h3><p className="text-sm text-muted-foreground">Preview every row before importing. Invalid rows are skipped and reported.</p></div><div className="flex flex-wrap items-center gap-2"><input type="file" accept=".csv,text/csv" onChange={(event) => { setImportFile(event.target.files?.[0] ?? null); setPreview(null); }} className="max-w-full text-sm" /><button type="button" disabled={!importFile || importing} onClick={() => void previewCsv()} className="rounded-lg border border-border px-3 py-2 text-sm">{importing ? 'Working…' : 'Preview CSV'}</button><button type="button" onClick={async () => { try { const response = await apiFetch('/holidays/template'); const blob = await response.blob(); const url = URL.createObjectURL(blob); const link = document.createElement('a'); link.href = url; link.download = 'holidays-template.csv'; link.click(); URL.revokeObjectURL(url); } catch { setError('Could not download the CSV template.'); } }} className="rounded-lg border border-border px-3 py-2 text-sm">Download template</button>{preview && preview.validCount > 0 && <button type="button" disabled={importing} onClick={() => void importCsv()} className="rounded-lg bg-blue-600 px-3 py-2 text-sm font-semibold text-white">Import {preview.validCount} valid row(s)</button>}</div>{preview && <div className="space-y-2"><p className="text-sm">{preview.validCount} valid · {preview.invalidCount} invalid</p><div className="max-h-56 overflow-auto rounded-lg border border-border"><table className="w-full text-left text-xs"><thead className="sticky top-0 bg-muted"><tr><th className="p-2">Row</th><th className="p-2">Result</th><th className="p-2">Details</th></tr></thead><tbody className="divide-y divide-border">{preview.rows.map((row) => <tr key={row.row}><td className="p-2">{row.row}</td><td className="p-2">{row.valid ? row.data?.name : 'Invalid'}</td><td className="p-2 text-red-700">{row.errors.join(' ') || `${row.data?.date ?? ''} · ${row.data?.paid ? 'Paid' : 'Unpaid'}`}</td></tr>)}</tbody></table></div></div>}</section>
    {loading ? <div aria-busy="true" className="h-20 animate-pulse rounded-xl bg-muted" /> : items.length ? <div className="overflow-x-auto rounded-xl border border-border"><table className="w-full min-w-[650px] text-left text-sm"><thead className="bg-muted/50 text-xs uppercase text-muted-foreground"><tr><th className="p-3">Holiday</th><th className="p-3">Date</th><th className="p-3">Scope</th><th className="p-3">Pay</th><th className="p-3">Status</th><th className="p-3">Actions</th></tr></thead><tbody className="divide-y divide-border">{items.map((item) => <tr key={item.id}><td className="p-3 font-medium">{item.name}<span className="block text-xs text-muted-foreground">{item.type}{item.description ? ` · ${item.description}` : ''}</span></td><td className="p-3">{new Date(`${item.date.slice(0, 10)}T00:00:00`).toLocaleDateString()}</td><td className="p-3">{[item.branch?.name, item.department?.name].filter(Boolean).join(' · ') || 'Organization-wide'}</td><td className="p-3">{item.paid ? 'Paid' : 'Unpaid'}</td><td className="p-3">{item.status === 'ACTIVE' ? 'Active' : 'Inactive'}</td><td className="p-3"><div className="flex gap-2"><button type="button" onClick={() => edit(item)} className="rounded border border-border px-2 py-1">Edit</button><button type="button" onClick={() => void remove(item)} className="rounded border border-border px-2 py-1 text-red-700">Delete</button></div></td></tr>)}</tbody></table></div> : <p className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">No holidays have been added yet.</p>}
  </section>;
}
