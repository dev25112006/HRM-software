'use client';

import { formatCurrency } from '@/lib/currency';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { Activity, Building2, CreditCard, Users, Wallet } from 'lucide-react';
import * as P from '@/lib/platform';

const currency = (minor: number) => formatCurrency(minor / 100, 'INR');
const money = (minor: number, code: string) => formatCurrency(minor / 100, code);
const monthLabel = (value: string) => new Date(`${value}-01T00:00:00`).toLocaleDateString(undefined, { month: 'short', year: '2-digit' });

function TrendChart({ rows }: { rows: P.PlatformOverview['monthlyMetrics'] }) {
  const series = [
    { key: 'organizations', label: 'Organizations', color: 'var(--primary)' },
    { key: 'subscriptions', label: 'Subscriptions', color: 'var(--accent)' },
    { key: 'users', label: 'Users', color: 'var(--success)' },
  ] as const;
  const width = 560; const height = 220; const pad = 28;
  const max = Math.max(1, ...rows.flatMap((row) => series.map(({ key }) => row[key])));
  const points = (key: (typeof series)[number]['key']) => rows.map((row, index) => {
    const x = pad + (rows.length <= 1 ? 0 : index * (width - pad * 2) / (rows.length - 1));
    const y = height - pad - row[key] / max * (height - pad * 2);
    return [x, y] as const;
  });
  return <div>
    <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Six month organization, subscription, and user growth" className="h-56 w-full overflow-visible">
      {[0, 1, 2, 3].map((tick) => { const y = pad + tick * (height - pad * 2) / 3; return <line key={tick} x1={pad} y1={y} x2={width - pad} y2={y} stroke="#94a3b8" strokeOpacity=".18" />; })}
      {series.map(({ key, color, label }) => <g key={key}><polyline fill="none" stroke={color} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" points={points(key).map(([x, y]) => `${x},${y}`).join(' ')} /><title>{label}</title>{points(key).map(([x, y], index) => <circle key={`${key}-${index}`} cx={x} cy={y} r="3.5" fill={color}><title>{`${label}: ${rows[index]?.[key] ?? 0}`}</title></circle>)}</g>)}
    </svg>
    <div className="flex justify-between px-5 text-[11px] text-muted-foreground">{rows.map((row) => <span key={row.month}>{monthLabel(row.month)}</span>)}</div>
    <div className="mt-4 flex flex-wrap gap-4">{series.map((item) => <span key={item.key} className="inline-flex items-center gap-2 text-xs text-muted-foreground"><i className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: item.color }} />{item.label}</span>)}</div>
  </div>;
}

function PlanChart({ items }: { items: P.PlatformOverview['planDistribution'] }) {
  const colors = ['var(--primary)', 'var(--accent)', 'var(--success)', 'var(--warning)', 'var(--muted-foreground)'];
  const total = items.reduce((sum, item) => sum + item.count, 0);
  let current = 0;
  const stops = items.map((item, index) => {
    const start = current / Math.max(total, 1) * 100;
    current += item.count;
    return `${colors[index % colors.length]} ${start}% ${current / Math.max(total, 1) * 100}%`;
  }).join(', ');
  return <div className="flex min-h-48 flex-wrap items-center justify-center gap-6">
    <div aria-label={`${total} subscriptions distributed across ${items.length} plans`} role="img" className="flex h-40 w-40 items-center justify-center rounded-full" style={{ background: total ? `conic-gradient(${stops})` : '#e2e8f0' }}>
      <div className="flex h-24 w-24 flex-col items-center justify-center rounded-full bg-card text-center"><strong className="text-2xl text-foreground">{total}</strong><span className="text-[10px] text-muted-foreground">subscriptions</span></div>
    </div>
    {items.length ? <ul className="space-y-2 text-sm">{items.map((item, index) => <li key={item.key} className="flex items-center gap-2 text-muted-foreground"><i className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: colors[index % colors.length] }} />{item.name}<strong className="ml-2 text-foreground">{item.count}</strong></li>)}</ul> : <p className="text-sm text-muted-foreground">No plan assignments yet.</p>}
  </div>;
}

function RevenueChart({ rows }: { rows: P.PlatformOverview['monthlyMetrics'] }) {
  const max = Math.max(1, ...rows.map((row) => row.revenueMinor));
  return <div className="flex h-56 items-end gap-2 border-b border-border px-2 pt-5" role="img" aria-label="Verified INR payment revenue by month">
    {rows.map((row) => <div key={row.month} className="group flex h-full flex-1 flex-col items-center justify-end gap-2" title={`${monthLabel(row.month)}: ${currency(row.revenueMinor)}`}>
      <span className="text-[10px] text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100">{currency(row.revenueMinor)}</span>
      <div className="w-full max-w-12 rounded-t-md bg-primary transition-all group-hover:brightness-110" style={{ height: `${Math.max(row.revenueMinor > 0 ? 3 : 0, row.revenueMinor / max * 78)}%` }} />
      <span className="text-[10px] text-muted-foreground">{monthLabel(row.month)}</span>
    </div>)}
  </div>;
}

export default function PlatformDashboardPage() {
  const [overview, setOverview] = useState<P.PlatformOverview | null>(null);
  const [period, setPeriod] = useState(6);
  const [revenueCurrency, setRevenueCurrency] = useState('INR');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    P.fetchPlatformOverview().then((data) => { if (active) setOverview(data); })
      .catch((err: unknown) => { if (active) setError(err instanceof Error ? err.message : 'Failed to load platform overview'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  const trendRows = useMemo(() => overview?.monthlyMetrics.slice(-period) ?? [], [overview, period]);
  if (loading) return <div className="space-y-4" aria-label="Loading platform overview"><div className="h-24 animate-pulse rounded-xl bg-muted" /><div className="h-72 animate-pulse rounded-xl bg-muted" /></div>;
  if (error) return <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}<button className="ml-3 font-semibold underline" onClick={() => { setLoading(true); setError(null); P.fetchPlatformOverview().then(setOverview).catch((err: unknown) => setError(err instanceof Error ? err.message : 'Failed to load platform overview')).finally(() => setLoading(false)); }}>Retry</button></div>;
  if (!overview) return null;

  const revenueMinor = overview.verifiedRevenueByCurrency?.find((item) => item.currency === revenueCurrency)?.amountMinor ?? 0;

  const cards = [
    { label: 'Organizations', value: overview.totalOrganizations, detail: `${overview.activeOrganizations} active · ${overview.suspendedOrganizations} suspended`, Icon: Building2 },
    { label: 'Platform users', value: overview.totalUsers, detail: `${overview.totalEmployees} employee profiles`, Icon: Users },
    { label: 'Active subscriptions', value: overview.activeSubscriptions, detail: `${overview.trialSubscriptions} in trial`, Icon: CreditCard },
    { label: 'Expiring in 30 days', value: overview.expiringSubscriptions, detail: `${overview.expiredSubscriptions} expired`, Icon: Activity },
    { label: 'Pending payments', value: overview.pendingPayments, detail: `${overview.failedPayments} failed`, Icon: Wallet },
    { label: `Verified revenue · ${revenueCurrency}`, value: money(revenueMinor, revenueCurrency), detail: `Native ${revenueCurrency} transactions · no exchange conversion`, Icon: Wallet },
  ];

  return <div className="space-y-6">
    <section aria-label="Platform system status" className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-xl border border-border bg-card px-4 py-3 text-sm shadow-sm">
      <span className="font-semibold text-foreground">System status</span>
      <span className="inline-flex items-center gap-2"><i className={`h-2 w-2 rounded-full ${overview.systemStatus?.smtpEmail === 'ACTIVE' ? 'bg-emerald-500' : 'bg-red-500'}`} />SMTP Email: <strong>{overview.systemStatus?.smtpEmail === 'ACTIVE' ? 'Active' : 'Blocked'}</strong></span>
      <span className="inline-flex items-center gap-2"><i className={`h-2 w-2 rounded-full ${overview.systemStatus?.payuGateway === 'CONFIGURED' ? 'bg-emerald-500' : 'bg-amber-500'}`} />PayU Gateway: <strong>{overview.systemStatus?.payuGateway === 'CONFIGURED' ? 'Configured' : 'Not Configured'}</strong></span>
      <Link href="/platform/invitations" className="ml-auto rounded-lg bg-muted px-3 py-1.5 text-xs font-semibold text-foreground">Invitations · {overview.invitations?.pending ?? 0} pending · {overview.invitations?.failedEmail ?? 0} failed email</Link>
    </section>
    <div className="flex flex-wrap items-end justify-between gap-4"><div><p className="text-xs font-semibold uppercase tracking-[.18em] text-primary">Control center</p><h1 className="mt-1 text-2xl font-semibold tracking-tight text-foreground">Platform overview</h1><p className="mt-1 text-sm text-muted-foreground">Live organization, subscription, and payment records.</p></div><div className="flex flex-wrap gap-2"><Link href="/platform/organizations" className="rounded-lg bg-primary px-3 py-2 text-sm font-medium text-white">Add organization</Link><Link href="/platform/subscriptions" className="rounded-lg border border-border bg-card px-3 py-2 text-sm font-medium text-foreground">Assign subscription</Link></div></div>

    <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3" aria-label="Platform key metrics">{cards.map(({ label, value, detail, Icon }) => <article key={label} className="min-h-32 rounded-xl border border-border bg-card p-5 shadow-sm transition-shadow hover:shadow-md"><div className="flex items-start justify-between gap-3"><p className="text-sm font-medium text-muted-foreground">{label}</p>{label.startsWith('Verified revenue') ? <select aria-label="Verified revenue currency" value={revenueCurrency} onChange={(event) => setRevenueCurrency(event.target.value)} className="rounded-md border border-border bg-background px-2 py-1 text-xs">{['INR', 'USD', 'AED', 'SAR'].map((code) => <option key={code}>{code}</option>)}</select> : <span className="rounded-lg bg-muted p-2 text-muted-foreground"><Icon className="h-4 w-4" /></span>}</div><p className="mt-3 text-3xl font-semibold tracking-tight">{value}</p><p className="mt-2 text-xs text-muted-foreground">{detail}</p></article>)}</section>

    <section className="grid gap-5 xl:grid-cols-[1.5fr_1fr]">
      <article className="rounded-2xl border border-border bg-card p-5 shadow-sm"><div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="font-semibold text-foreground">Platform growth</h2><p className="mt-1 text-xs text-muted-foreground">Monthly organizations, subscriptions, and user records created</p></div><select aria-label="Growth chart date range" value={period} onChange={(event) => setPeriod(Number(event.target.value))} className="rounded-lg border border-border px-3 py-2 text-sm"><option value={3}>Last 3 months</option><option value={6}>Last 6 months</option></select></div>{trendRows.length ? <TrendChart rows={trendRows} /> : <p className="py-16 text-center text-sm text-muted-foreground">No history available for this period.</p>}</article>
      <article className="rounded-2xl border border-border bg-card p-5 shadow-sm"><h2 className="font-semibold text-foreground">Organizations by plan</h2><p className="mt-1 text-xs text-muted-foreground">Current subscription assignments</p><PlanChart items={overview.planDistribution} /></article>
    </section>

    <section className="grid gap-5 xl:grid-cols-2">
      <article className="rounded-2xl border border-border bg-card p-5 shadow-sm"><div className="mb-2"><h2 className="font-semibold text-foreground">Verified payment revenue</h2><p className="mt-1 text-xs text-muted-foreground">INR payments verified by the provider; sandbox and demo records are excluded.</p></div>{trendRows.length ? <RevenueChart rows={trendRows} /> : <p className="py-16 text-center text-sm text-muted-foreground">No verified revenue history for this period.</p>}</article>
      <article className="rounded-2xl border border-border bg-card p-5 shadow-sm"><h2 className="font-semibold text-foreground">Payment status</h2><p className="mt-1 text-xs text-muted-foreground">Current recorded transactions, including non-provider demo records.</p><div className="mt-6 grid grid-cols-3 gap-3">{[{ label: 'Successful', count: overview.successfulPayments, color: 'bg-muted text-foreground' }, { label: 'Pending', count: overview.pendingPayments, color: 'bg-muted text-foreground' }, { label: 'Failed', count: overview.failedPayments, color: 'bg-muted text-foreground' }].map((item) => <div key={item.label} className={`rounded-xl p-4 ${item.color}`}><p className="text-2xl font-bold">{item.count}</p><p className="mt-1 text-xs font-medium">{item.label}</p></div>)}</div><p className="mt-4 text-xs text-muted-foreground">Verified revenue to date: {currency(overview.verifiedRevenueMinor)}</p></article>
    </section>

    <section className="grid gap-5 xl:grid-cols-2">
      <article className="rounded-2xl border border-border bg-card p-5 shadow-sm"><div className="mb-4 flex items-center justify-between"><h2 className="font-semibold text-foreground">Recent organizations</h2><Link href="/platform/organizations" className="text-xs font-semibold text-primary">View all</Link></div>{overview.recentOrganizations.length ? <div className="space-y-3">{overview.recentOrganizations.map((org) => <div key={org.id} className="flex items-center justify-between gap-4 rounded-xl border border-border px-3 py-3"><div className="min-w-0"><p className="truncate text-sm font-medium text-foreground">{org.name}</p><p className="truncate text-xs text-muted-foreground">{org.slug} · {org._count?.employeeProfiles ?? 0} employees · {org._count?.memberships ?? 0} members</p></div><span className="rounded-full bg-muted px-2.5 py-1 text-[11px] font-medium text-muted-foreground">{org.status}</span></div>)}</div> : <p className="py-8 text-center text-sm text-muted-foreground">No organizations yet.</p>}</article>
      <article className="rounded-2xl border border-border bg-card p-5 shadow-sm"><div className="mb-4 flex items-center justify-between"><h2 className="font-semibold text-foreground">Latest subscriptions</h2><Link href="/platform/subscriptions" className="text-xs font-semibold text-primary">Manage</Link></div>{overview.recentSubscriptions.length ? <div className="space-y-3">{overview.recentSubscriptions.map((sub) => <div key={sub.id} className="flex items-center justify-between gap-4 rounded-xl border border-border px-3 py-3"><div className="min-w-0"><p className="truncate text-sm font-medium text-foreground">{sub.organization.name}</p><p className="text-xs text-muted-foreground">{sub.plan.name}{sub.price ? ` · ${sub.price.billingInterval.toLowerCase()} · ${money(sub.price.amountMinor, sub.price.currency)}` : ''}</p></div><span className="rounded-full bg-blue-50 px-2.5 py-1 text-[11px] font-medium text-primary">{sub.status}</span></div>)}</div> : <p className="py-8 text-center text-sm text-muted-foreground">No subscriptions yet.</p>}</article>
    </section>

    <section className="grid gap-5 xl:grid-cols-2">
      <article className="rounded-2xl border border-border bg-card p-5 shadow-sm"><div className="mb-4 flex items-center justify-between"><h2 className="font-semibold text-foreground">Recent payments</h2><Link href="/platform/orders" className="text-xs font-semibold text-primary">View billing</Link></div>{overview.recentPayments.length ? <div className="overflow-x-auto"><table className="min-w-full text-left text-sm"><thead className="text-xs uppercase text-muted-foreground"><tr><th className="py-2">Organization</th><th className="py-2">Amount</th><th className="py-2">Status</th></tr></thead><tbody className="divide-y divide-slate-100">{overview.recentPayments.map((payment) => <tr key={payment.providerPaymentId}><td className="py-3 pr-3"><p className="font-medium text-foreground">{payment.order.organizationName}</p><p className="text-xs text-muted-foreground">{payment.provider}</p></td><td className="py-3 pr-3">{money(payment.amountMinor, payment.currency)}</td><td className="py-3"><span className="text-xs font-medium">{payment.status}</span></td></tr>)}</tbody></table></div> : <p className="py-8 text-center text-sm text-muted-foreground">No payment transactions yet.</p>}</article>
      <article className="rounded-2xl border border-border bg-card p-5 shadow-sm"><div className="mb-4 flex items-center justify-between"><h2 className="font-semibold text-foreground">Recent platform activity</h2><Link href="/platform/audit-logs" className="text-xs font-semibold text-primary">Audit logs</Link></div>{overview.recentActivities.length ? <div className="space-y-3">{overview.recentActivities.slice(0, 6).map((activity) => <div key={activity.id} className="flex items-start gap-3 border-b border-border pb-3 last:border-0"><span className="mt-1 rounded-md bg-muted p-1.5"><Activity className="h-3.5 w-3.5 text-muted-foreground" /></span><div className="min-w-0"><p className="truncate text-sm text-foreground">{activity.action}</p><p className="text-xs text-muted-foreground">{activity.entityType} · {new Date(activity.createdAt).toLocaleString()}</p></div></div>)}</div> : <p className="py-8 text-center text-sm text-muted-foreground">No platform activity yet.</p>}</article>
    </section>
  </div>;
}
