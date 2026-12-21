'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/Button';
import { apiFetch } from '@/lib/http';
import { createUtf8CsvBlob } from '@/lib/csv';

const REQUIRED = ['firstName', 'lastName', 'workEmail', 'hireDate', 'employmentType'];
const TEMPLATE = 'firstName,lastName,middleName,workEmail,personalEmail,phone,employeeId,departmentId,designationId,branchId,hireDate,employmentType,employmentStatus,dateOfBirth,gender,nationality,managerId\nAsha,Shah,,asha@example.com,,,EMP-1001,,,,2026-01-15,FULL_TIME,ACTIVE,,,,\n';
type Result = { row: number; email?: string; status: 'created' | 'duplicate' | 'failed'; reason?: string; employeeId?: string; accountProvisioning?: string; invitationDelivery?: string };
type ImportResult = { total: number; created: number; duplicate: number; failed: number; accountsCreated: number; existingAccountsLinked: number; invitationsQueued: number; invitationsSent: number; invitationsFailed: number; invitationsDisabled: number; employeesRequiringCorrection: number; invitations: string; results: Result[] };

function rowsFromCsv(input: string): string[][] {
  const rows: string[][] = []; let row: string[] = [], field = '', quoted = false;
  for (let i = 0; i < input.length; i += 1) {
    const char = input[i]!;
    if (quoted && char === '"' && input[i + 1] === '"') { field += '"'; i += 1; }
    else if (char === '"') quoted = !quoted;
    else if (!quoted && char === ',') { row.push(field.trim()); field = ''; }
    else if (!quoted && (char === '\n' || char === '\r')) { if (char === '\r' && input[i + 1] === '\n') i += 1; row.push(field.trim()); field = ''; if (row.some(Boolean)) rows.push(row); row = []; }
    else field += char;
  }
  row.push(field.trim()); if (row.some(Boolean)) rows.push(row); return rows;
}

export function EmployeeCsvImport({ onComplete }: { onComplete: () => void }) {
  const [open, setOpen] = useState(false); const [file, setFile] = useState<File | null>(null); const [preview, setPreview] = useState<string[][]>([]); const [totalRows, setTotalRows] = useState(0); const [issues, setIssues] = useState<string[]>([]); const [result, setResult] = useState<ImportResult | null>(null); const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const choose = async (selected?: File) => {
    setFile(null); setPreview([]); setTotalRows(0); setIssues([]); setResult(null); setError('');
    if (!selected) return;
    if (!selected.name.toLowerCase().endsWith('.csv') || selected.size > 5 * 1024 * 1024) { setError('Choose a .csv file no larger than 5 MB.'); return; }
    const data = rowsFromCsv(await selected.text());
    if (data.length < 2) { setError('Add the header row and at least one employee.'); return; }
    const headers = data[0]!.map((value) => value.replace(/^\uFEFF/, ''));
    const missing = REQUIRED.filter((name) => !headers.includes(name));
    const notes = missing.map((name) => `Required column missing: ${name}`);
    const emailIndex = headers.indexOf('workEmail'), idIndex = headers.indexOf('employeeId');
    const emails = new Set<string>(), ids = new Set<string>();
    data.slice(1).forEach((row, index) => {
      if (row.length !== headers.length) notes.push(`Row ${index + 2}: expected ${headers.length} values, got ${row.length}.`);
      const email = row[emailIndex]?.toLowerCase(); const id = row[idIndex]?.toLowerCase();
      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) notes.push(`Row ${index + 2}: missing or invalid workEmail.`);
      else if (emails.has(email)) notes.push(`Row ${index + 2}: duplicate workEmail in this file.`);
      if (email) emails.add(email);
      if (id && ids.has(id)) notes.push(`Row ${index + 2}: duplicate employeeId in this file.`);
      if (id) ids.add(id);
    });
    setFile(selected); setPreview(data.slice(0, 6)); setTotalRows(data.length - 1); setIssues(notes);
  };
  const downloadErrors = () => {
    if (!result) return;
    const quote = (raw: string) => { const value = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw; return `"${value.replaceAll('"', '""')}"`; };
    const lines = [['row', 'email', 'status', 'reason'], ...result.results.filter((row) => row.status !== 'created').map((row) => [String(row.row), row.email ?? '', row.status, row.reason ?? ''])];
    const url = URL.createObjectURL(createUtf8CsvBlob(lines.map((line) => line.map(quote).join(',')).join('\r\n'))); const link = document.createElement('a'); link.href = url; link.download = 'employee-import-errors.csv'; link.click(); window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const submit = async () => {
    if (!file || issues.length || !window.confirm(`Import ${preview.length > 0 ? 'the selected CSV' : 'employees'}? Each row will be validated and committed independently.`)) return;
    setBusy(true); setError('');
    try { const body = new FormData(); body.append('file', file); const response = await apiFetch('/employees/import-csv', { method: 'POST', body }); const value = await response.json(); if (!response.ok) throw new Error(Array.isArray(value?.message) ? value.message.join('; ') : value?.message ?? 'Import failed'); setResult(value as ImportResult); onComplete(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Import failed'); }
    finally { setBusy(false); }
  };
  return <>
    <Button variant="outline" size="sm" onClick={() => setOpen(true)}>Import Employees via CSV</Button>
    {open && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"><section role="dialog" aria-modal="true" aria-labelledby="employee-import-title" className="max-h-[90vh] w-full max-w-3xl space-y-4 overflow-auto rounded-2xl bg-card p-5 text-foreground shadow-xl">
      <div className="flex items-start justify-between"><div><h2 id="employee-import-title" className="text-lg font-semibold">Import employees</h2><p className="text-sm text-muted-foreground">Upload a CSV. Department, designation, branch and manager columns accept tenant record IDs.</p></div><button type="button" aria-label="Close" onClick={() => setOpen(false)}>×</button></div>
      <a className="text-sm text-primary underline" download="employees-template.csv" href={`data:text/csv;charset=utf-8,${encodeURIComponent(TEMPLATE)}`}>Download CSV template</a>
      <label className="block rounded-xl border-2 border-dashed border-border p-6 text-center text-sm">Choose CSV file (maximum 5 MB)<input className="mt-3 block w-full" type="file" accept=".csv,text/csv" onChange={(event) => void choose(event.target.files?.[0])} /></label>
      {preview.length > 0 && <><p className="text-sm">{totalRows} total rows detected. First rows:</p><div className="overflow-x-auto"><table className="min-w-full text-left text-xs"><thead><tr>{preview[0]!.map((header) => <th key={header} className="px-2 py-1">{header}</th>)}</tr></thead><tbody>{preview.slice(1).map((row, index) => <tr key={index}>{row.map((cell, cellIndex) => <td key={cellIndex} className="max-w-40 truncate px-2 py-1">{cell}</td>)}</tr>)}</tbody></table></div></>}
      {!!issues.length && <div role="alert" className="max-h-28 overflow-auto text-sm text-danger">{issues.map((issue) => <p key={issue}>{issue}</p>)}</div>}
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
      {result && <div role="status" className="space-y-2 rounded-lg bg-muted p-3 text-sm"><p>Imported {result.created} employees · accounts created {result.accountsCreated} · existing accounts linked {result.existingAccountsLinked} · invitations queued {result.invitationsQueued} · sent {result.invitationsSent} · failed {result.invitationsFailed} · disabled by notification settings {result.invitationsDisabled} · duplicates {result.duplicate} · employees needing correction {result.employeesRequiringCorrection}.</p>{result.results.filter((item) => item.status !== 'created' || item.invitationDelivery === 'FAILED' || item.invitationDelivery === 'DISABLED').map((item) => <p key={item.row}>Row {item.row} ({item.email || 'no email'}): {item.status === 'created' ? item.invitationDelivery === 'DISABLED' ? 'welcome email is disabled in Email Management; enable it and resend from Manage Account Access' : 'invitation failed; resend from Manage Account Access' : `${item.status}${item.reason ? ` — ${item.reason}` : ''}`}</p>)}{(result.failed + result.duplicate > 0) && <Button size="sm" variant="outline" onClick={downloadErrors}>Download error CSV</Button>}</div>}
      <div className="flex justify-end gap-2"><Button variant="outline" onClick={() => setOpen(false)}>Close</Button><Button onClick={submit} disabled={!file || !!issues.length || busy || !!result}>{busy ? 'Importing…' : 'Confirm import'}</Button></div>
    </section></div>}
  </>;
}
