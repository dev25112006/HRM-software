'use client';

type Row = Record<string, unknown>;
type Props = { section: string; data: Row; reportTitle?: string; reportRows?: Row[] };
type ChartSpec = { title: string; key: string; label: string; value: string; format?: 'money' | 'percent'; kind: 'bar' | 'line' };

const SPECS: Record<string, [ChartSpec, ChartSpec]> = {
  workforce: [{ title: 'Employees by department', key: 'byDepartment', label: 'name', value: 'count', kind: 'bar' }, { title: 'New joiners over time', key: 'joinersByMonth', label: 'month', value: 'count', kind: 'line' }],
  attendance: [{ title: 'Attendance status distribution', key: 'byStatus', label: 'status', value: 'count', kind: 'bar' }, { title: 'Present and absent trend', key: 'trendByStatus', label: 'date', value: 'count', kind: 'line' }],
  leave: [{ title: 'Leave requests by type', key: 'byType', label: 'type', value: 'count', kind: 'bar' }, { title: 'Leave requests over time', key: 'byMonthAndType', label: 'month', value: 'count', kind: 'line' }],
  payroll: [{ title: 'Payroll by department', key: 'byDepartment', label: 'department', value: 'grossEarnings', format: 'money', kind: 'bar' }, { title: 'Monthly payroll gross earnings', key: 'byMonth', label: 'month', value: 'grossEarnings', format: 'money', kind: 'line' }],
  recruitment: [{ title: 'Applications by stage', key: 'applicationsByStage', label: 'stage', value: 'count', kind: 'bar' }, { title: 'Applications over time', key: 'applicationsByMonth', label: 'month', value: 'count', kind: 'line' }],
  documents: [{ title: 'Documents by review status', key: 'currentVersionsByStatus', label: 'status', value: 'count', kind: 'bar' }, { title: 'Required document completion by department', key: 'byDepartment', label: 'department', value: 'percent', format: 'percent', kind: 'bar' }],
  vendors: [{ title: 'Vendors by status', key: 'byStatus', label: 'status', value: 'count', kind: 'bar' }, { title: 'Vendor additions over time', key: 'trend', label: 'month', value: 'count', kind: 'line' }],
  projects: [{ title: 'Projects by status', key: 'byProjectStatus', label: 'status', value: 'count', kind: 'bar' }, { title: 'Tasks by status', key: 'byTaskStatus', label: 'status', value: 'count', kind: 'bar' }],
  assets: [{ title: 'Assets by status', key: 'byStatus', label: 'status', value: 'count', kind: 'bar' }, { title: 'Assignments by status', key: 'assignmentsByStatus', label: 'status', value: 'count', kind: 'bar' }],
  helpdesk: [{ title: 'Tickets by priority', key: 'byPriority', label: 'priority', value: 'count', kind: 'bar' }, { title: 'Tickets over time', key: 'createdByMonth', label: 'month', value: 'count', kind: 'line' }],
  training: [{ title: 'Enrollments by status', key: 'byStatus', label: 'status', value: 'count', kind: 'bar' }, { title: 'Training participation by department', key: 'byDepartment', label: 'department', value: 'employees', kind: 'bar' }],
  onboarding: [{ title: 'Onboarding cases by status', key: 'byStatus', label: 'status', value: 'count', kind: 'bar' }, { title: 'Required tasks by status', key: 'requiredTasksByStatus', label: 'status', value: 'count', kind: 'bar' }],
  offboarding: [{ title: 'Offboarding cases by status', key: 'byStatus', label: 'status', value: 'count', kind: 'bar' }, { title: 'Recorded separations over time', key: 'separationsByMonth', label: 'month', value: 'count', kind: 'line' }],
  engagement: [{ title: 'Engagement communications by status', key: 'byStatus', label: 'status', value: 'count', kind: 'bar' }, { title: 'Engagement communications over time', key: 'createdByMonth', label: 'month', value: 'count', kind: 'line' }],
};

const PALETTE = ['#f26722', '#12bf62', '#2085e8', '#a344b7', '#e34a7b', '#e5a900', '#0c7184', '#7957d5'];
const rows = (value: unknown): Row[] => Array.isArray(value) ? value.filter((row): row is Row => Boolean(row) && typeof row === 'object') : [];
const num = (value: unknown): number => typeof value === 'number' ? value : typeof value === 'string' ? Number(value) || 0 : 0;
const labelOf = (row: Row, key: string) => String(row[key] ?? 'Unspecified').replaceAll('_', ' ');
const valueText = (value: number, format?: ChartSpec['format']) => format === 'money' ? new Intl.NumberFormat(undefined, { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(value) : `${value.toLocaleString()}${format === 'percent' ? '%' : ''}`;

function Chart({ spec, data, index }: { spec: ChartSpec; data: Row; index: number }) {
  let values = rows(data[spec.key]).map((row) => ({ label: labelOf(row, spec.label), value: num(row[spec.value]), series: String(row.status ?? row.type ?? '') }));
  if (spec.key === 'trendByStatus') {
    const monthly = new Map<string, { present: number; absent: number }>();
    for (const row of rows(data.trendByStatus)) {
      const month = String(row.date ?? '').slice(0, 7);
      if (!/^\d{4}-\d{2}$/.test(month)) continue;
      const point = monthly.get(month) ?? { present: 0, absent: 0 };
      const status = String(row.status);
      if (['PRESENT', 'LATE', 'HALF_DAY', 'EARLY_LEAVE'].includes(status)) point.present += num(row.count);
      if (status === 'ABSENT') point.absent += num(row.count);
      monthly.set(month, point);
    }
    values = [...monthly].sort(([a], [b]) => a.localeCompare(b)).flatMap(([label, v]) => [{ label, value: v.present, series: 'Present' }, { label, value: v.absent, series: 'Absent' }]);
  } else if (spec.key === 'byMonthAndType') {
    const monthly = new Map<string, number>();
    for (const row of rows(data.byMonthAndType)) { const month = String(row.month ?? ''); if (month) monthly.set(month, (monthly.get(month) ?? 0) + num(row.count)); }
    values = [...monthly].sort(([a], [b]) => a.localeCompare(b)).map(([label, value]) => ({ label, value, series: '' }));
  }
  values = values.slice(-12);
  const maximum = Math.max(1, ...values.map((item) => item.value));
  const series = [...new Set(values.map((item) => item.series).filter(Boolean))];
  const trend = spec.kind === 'line';
  const points = values.map((item, i) => `${values.length < 2 ? 50 : i / (values.length - 1) * 90 + 5},${88 - item.value / maximum * 70}`).join(' ');
  return <article className="min-w-0 rounded-2xl border border-border bg-card p-5 shadow-sm">
    <header className="flex items-center justify-between gap-3"><div><p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Analytics</p><h3 className="mt-1 font-semibold text-foreground">{spec.title}</h3></div><span className="rounded-full px-2.5 py-1 text-xs font-semibold" style={{ backgroundColor: `${PALETTE[index]}20`, color: PALETTE[index] }}>{values.length ? `${values.length} data points` : 'No data'}</span></header>
    {!values.length ? <div className="mt-4 rounded-xl border border-dashed border-border px-4 py-10 text-center text-sm text-muted-foreground">No data is available for this visualization and reporting period.</div> : trend ? <div className="mt-4">
      <svg role="img" aria-label={spec.title} viewBox="0 0 100 100" preserveAspectRatio="none" className="h-48 w-full overflow-visible">
        {[18, 41, 64, 88].map((y) => <line key={y} x1="5" y1={y} x2="95" y2={y} stroke="currentColor" opacity=".12"/>)}
        {series.length > 1 ? series.map((group, groupIndex) => { const groupPoints = values.filter((v) => v.series === group); const seriesMax = Math.max(1, ...groupPoints.map((v) => v.value)); const coordinates = groupPoints.map((v, i) => `${groupPoints.length < 2 ? 50 : i / (groupPoints.length - 1) * 90 + 5},${88 - v.value / seriesMax * 70}`).join(' '); return <polyline key={group} points={coordinates} fill="none" stroke={PALETTE[(index + groupIndex) % PALETTE.length]} strokeWidth="2.5" vectorEffect="non-scaling-stroke"/>; }) : <polyline points={points} fill="none" stroke={PALETTE[index]} strokeWidth="2.5" vectorEffect="non-scaling-stroke"/>}
      </svg><div className="mt-2 grid gap-2 text-xs text-muted-foreground" style={{ gridTemplateColumns: `repeat(${Math.min(values.length, 6)}, minmax(0, 1fr))` }}>{values.filter((_, i) => i === 0 || i === values.length - 1 || i % Math.max(1, Math.ceil(values.length / 5)) === 0).map((item, i) => <span key={`${item.label}-${i}`} className="truncate" title={`${item.label}: ${valueText(item.value, spec.format)}`}>{item.label}</span>)}</div>
      {series.length > 0 && <div className="mt-3 flex flex-wrap gap-3 text-xs">{series.map((group, i) => <span key={group} className="inline-flex items-center gap-1.5"><i className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: PALETTE[(index + i) % PALETTE.length] }}/>{group}</span>)}</div>}
    </div> : <div className="mt-4 space-y-3">{values.map((item, i) => <div key={`${item.label}-${i}`} title={`${item.label}: ${valueText(item.value, spec.format)}`}><div className="mb-1 flex justify-between gap-3 text-xs"><span className="truncate text-muted-foreground">{item.label}</span><span className="shrink-0 font-semibold text-foreground">{valueText(item.value, spec.format)}</span></div><div className="h-2.5 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full transition-all" style={{ width: `${item.value ? Math.max(3, item.value / maximum * 100) : 0}%`, backgroundColor: PALETTE[(index + i) % PALETTE.length] }}/></div></div>)}</div>}
  </article>;
}

export function ReportVisualizations({ section, data, reportTitle, reportRows }: Props) {
  if (reportRows) {
    const valueKeys = ['count', 'days', 'employees', 'grossEarnings', 'netPay', 'deductions', 'totalAmount', 'purchaseCount', 'completionRate', 'requiredTaskCount', 'completedTaskCount'];
    const valueKey = valueKeys.find((key) => reportRows.some((row) => Number.isFinite(Number(row[key])) && row[key] !== null && row[key] !== undefined));
    const labelKeys = ['month', 'date', 'status', 'type', 'name', 'department', 'designation', 'band', 'audience', 'category', 'priority'];
    const labelKey = labelKeys.find((key) => reportRows.some((row) => row[key] !== null && row[key] !== undefined));
    if (!valueKey || !labelKey) return null;
    const values = reportRows.slice(0, 24).map((row, index) => ({ label: labelOf(row, labelKey), value: num(row[valueKey]), index }));
    const maximum = Math.max(1, ...values.map((row) => row.value));
    const trend = labelKey === 'month' || labelKey === 'date';
    const points = values.map((row, index) => `${values.length < 2 ? 50 : index / (values.length - 1) * 90 + 5},${88 - row.value / maximum * 70}`).join(' ');
    return <section aria-label={`${reportTitle ?? section} analytics`} className="rounded-2xl border border-border bg-card p-5 shadow-sm"><div className="mb-4"><p className="text-xs font-semibold uppercase tracking-wide text-primary">Filtered report analytics</p><h2 className="mt-1 font-semibold text-foreground">{reportTitle ?? 'Report distribution'}</h2></div>{trend ? <><svg role="img" aria-label={`${reportTitle ?? 'Report'} trend`} viewBox="0 0 100 100" preserveAspectRatio="none" className="h-44 w-full"><line x1="5" y1="88" x2="95" y2="88" stroke="currentColor" opacity=".2"/><polyline points={points} fill="none" stroke={PALETTE[0]} strokeWidth="2.5" vectorEffect="non-scaling-stroke"/></svg><div className="grid gap-2 text-xs text-muted-foreground" style={{ gridTemplateColumns: `repeat(${Math.min(values.length, 6)}, minmax(0, 1fr))` }}>{values.filter((_, index) => index === 0 || index === values.length - 1 || index % Math.max(1, Math.ceil(values.length / 5)) === 0).map((row, index) => <span key={`${row.label}-${index}`} className="truncate">{row.label}</span>)}</div></> : <div className="space-y-3">{values.map((row, index) => <div key={`${row.label}-${index}`}><div className="mb-1 flex justify-between gap-3 text-xs"><span className="truncate text-muted-foreground">{row.label}</span><span className="font-semibold text-foreground">{valueText(row.value)}</span></div><div className="h-2.5 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full" style={{ width: `${row.value ? Math.max(3, row.value / maximum * 100) : 0}%`, backgroundColor: PALETTE[index % PALETTE.length] }}/></div></div>)}</div>}</section>;
  }
  const specs = SPECS[section];
  if (!specs) return <section className="rounded-2xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">Analytics are not available for this report category.</section>;
  return <section aria-label={`${section} analytics`} className="space-y-3"><div><p className="text-xs font-semibold uppercase tracking-[0.16em] text-primary">Analytics &amp; patterns</p><h2 className="mt-1 text-lg font-semibold">Data visualizations</h2></div><div className="grid gap-4 xl:grid-cols-2">{specs.map((spec, i) => <Chart key={spec.key} spec={spec} data={data} index={i}/>)}</div></section>;
}
