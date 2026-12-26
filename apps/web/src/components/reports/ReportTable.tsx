'use client';

import { useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import { formatReportValue } from './report-format.mjs';

type Row = Record<string, unknown>;
type Props = {
  title: string;
  rows: Row[];
  loading: boolean;
  timeZone: string;
  page: number;
  totalPages: number;
  totalRows: number;
  onPageChange: (page: number) => void;
};

const headerLabels: Record<string, string> = {
  employeeId: 'Employee ID',
  firstName: 'First Name',
  lastName: 'Last Name',
  department: 'Department',
  designation: 'Designation',
  checkInAt: 'Punch In',
  checkOutAt: 'Punch Out',
  actualWorkMinutes: 'Working Hours',
  createdAt: 'Created At',
  updatedAt: 'Updated At',
  submittedAt: 'Submitted At',
  approvedAt: 'Approved At',
  rejectedAt: 'Rejected At',
  completedAt: 'Completed At',
  dueAt: 'Due At',
};

const labelFor = (field: string) => headerLabels[field] ?? field.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/^./, (letter) => letter.toUpperCase());
const isNumeric = (value: unknown) => typeof value === 'number' || (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value)));

export default function ReportTable({ title, rows, loading, timeZone, page, totalPages, totalRows, onPageChange }: Props) {
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<{ field: string; direction: 'asc' | 'desc' } | null>(null);
  const columns = useMemo(() => {
    const available = [...new Set(rows.flatMap((row) => Object.keys(row)))];
    const preferred = ['employeeId', 'firstName', 'lastName', 'department', 'designation'];
    return [...preferred.filter((column) => available.includes(column)), ...available.filter((column) => !preferred.includes(column))];
  }, [rows]);
  const visibleRows = useMemo(() => {
    const query = search.trim().toLowerCase();
    const filtered = query ? rows.filter((row) => Object.values(row).map((value) => formatReportValue(value, '', timeZone)).join(' ').toLowerCase().includes(query)) : rows;
    if (!sort) return filtered;
    const direction = sort.direction === 'asc' ? 1 : -1;
    return [...filtered].sort((left, right) => {
      const a = left[sort.field]; const b = right[sort.field];
      if (isNumeric(a) && isNumeric(b)) return (Number(a) - Number(b)) * direction;
      return formatReportValue(a, sort.field, timeZone).localeCompare(formatReportValue(b, sort.field, timeZone), undefined, { numeric: true, sensitivity: 'base' }) * direction;
    });
  }, [rows, search, sort, timeZone]);

  return <section className="overflow-hidden rounded-2xl border border-border bg-card shadow-sm" aria-label={`${title} table`}>
    <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-4">
      <div><h2 className="font-semibold text-foreground">{title}</h2><p className="mt-1 text-xs text-muted-foreground">{totalRows.toLocaleString()} records</p></div>
      <label className="relative block w-full sm:w-72"><Search aria-hidden="true" className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted-foreground"/><input aria-label="Search report rows" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search report rows" className="h-9 w-full rounded-lg border border-input bg-background pl-9 pr-3 text-sm" /></label>
    </header>
    {loading ? <div className="space-y-3 p-5" aria-label="Loading report rows">{[1, 2, 3].map((item) => <div key={item} className="h-9 animate-pulse rounded-lg bg-muted" />)}</div> : visibleRows.length ? <>
      <div className="overflow-x-auto"><table className="min-w-full border-collapse text-left text-sm"><thead className="bg-muted/70 text-xs uppercase tracking-wide text-muted-foreground"><tr>{columns.map((column) => <th key={column} scope="col" className={`whitespace-nowrap px-4 py-3 ${isNumeric(rows[0]?.[column]) ? 'text-right' : ''}`}><button type="button" onClick={() => setSort((current) => current?.field === column ? { field: column, direction: current.direction === 'asc' ? 'desc' : 'asc' } : { field: column, direction: 'asc' })} className="font-semibold hover:text-foreground">{labelFor(column)}{sort?.field === column ? (sort.direction === 'asc' ? ' ↑' : ' ↓') : ''}</button></th>)}</tr></thead><tbody className="divide-y divide-border">{visibleRows.map((row, rowIndex) => <tr key={`${String(row.employeeId ?? row.id ?? row.title ?? 'row')}-${rowIndex}`} className="hover:bg-muted/30">{columns.map((column) => <td key={column} className={`max-w-sm whitespace-nowrap px-4 py-3 text-foreground ${isNumeric(row[column]) ? 'text-right tabular-nums' : ''}`} title={formatReportValue(row[column], column, timeZone)}>{formatReportValue(row[column], column, timeZone)}</td>)}</tr>)}</tbody></table></div>
      <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-5 py-3 text-sm text-muted-foreground"><span>Page {page} of {Math.max(1, totalPages)}{search ? ` · ${visibleRows.length} loaded matches` : ''}</span><div className="flex gap-2"><button type="button" disabled={page <= 1} onClick={() => onPageChange(page - 1)} className="rounded-lg border border-border px-3 py-1.5 disabled:opacity-40">Previous</button><button type="button" disabled={page >= totalPages} onClick={() => onPageChange(page + 1)} className="rounded-lg border border-border px-3 py-1.5 disabled:opacity-40">Next</button></div></footer>
    </> : <div className="px-6 py-12 text-center"><p className="font-medium text-foreground">No records match this report</p><p className="mt-1 text-sm text-muted-foreground">Adjust the report filters or check whether this module has records for the selected period.</p></div>}
  </section>;
}
