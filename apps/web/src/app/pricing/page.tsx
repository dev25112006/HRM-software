'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { BrandLogo } from '@/components/branding/BrandLogo';
import { formatCurrency } from '@/lib/currency';

type Region = 'IN' | 'SA' | 'AE' | 'ROW';
type Cycle = 'YEARLY' | 'SIX_MONTHLY';
type Price = { plan: string; region: Region; currency: string; cycle: Cycle; monthlyMinor: number; months: number; amountForMinimumEmployeesMinor: number; minimumEmployees: number; tax: { taxableMinor: number | null; taxMinor: number | null; breakdownAvailable: boolean }; addOn: { monthlyMinor: number } };
type Catalog = { minimumEmployees: number; taxInclusive: boolean; plan2PurchaseAvailable: boolean; plans: Array<{ key: string; name: string; purchaseAvailable: boolean; pricing: Price[] }> };
const API = (process.env.NEXT_PUBLIC_API_BASE_URL ?? 'http://localhost:4000').replace(/\/$/, '');
const REGIONS: Array<{ key: Region; label: string }> = [{ key: 'IN', label: 'India' }, { key: 'SA', label: 'Saudi Arabia' }, { key: 'AE', label: 'UAE' }, { key: 'ROW', label: 'Rest of world' }];

export default function PricingPage() {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [region, setRegion] = useState<Region>('IN');
  const [cycle, setCycle] = useState<Cycle>('YEARLY');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  useEffect(() => { fetch(`${API}/api/v1/pricing/approved`).then(async (response) => { if (!response.ok) throw new Error('Approved pricing is unavailable.'); return response.json() as Promise<Catalog>; }).then(setCatalog).catch((cause: unknown) => setError(cause instanceof Error ? cause.message : 'Approved pricing is unavailable.')).finally(() => setLoading(false)); }, []);
  const selected = useMemo(() => catalog?.plans.map((plan) => ({ ...plan, price: plan.pricing.find((item) => item.region === region && item.cycle === cycle) })), [catalog, region, cycle]);
  return <main className="min-h-screen bg-white text-slate-900">
    <header className="border-b border-sidebar-border bg-sidebar px-6 py-4 text-sidebar-foreground"><div className="mx-auto flex max-w-7xl items-center justify-between"><Link href="/" aria-label="People Pilot home"><BrandLogo className="h-11 w-44 rounded-md"/></Link><nav className="flex gap-5 text-sm"><Link href="/features">Features</Link><Link href="/contact">Contact</Link><Link href="/login">Login</Link></nav></div></header>
    <section className="mx-auto max-w-7xl px-5 py-12 sm:px-6 sm:py-16"><div className="mx-auto mb-9 max-w-2xl text-center"><h1 className="text-3xl font-bold">Plans and pricing</h1><p className="mt-3 text-slate-600">Simple per employee pricing. Displayed prices include applicable tax.</p><p className="mt-2 text-sm text-slate-500">Minimum billable quantity: {catalog?.minimumEmployees ?? 10} employees. Actual employee count is not changed by this minimum.</p></div>
      <div className="mx-auto mb-8 grid max-w-2xl gap-4 rounded-xl border bg-slate-50 p-4 sm:grid-cols-2"><label className="grid gap-1 text-sm font-medium">Billing region<select className="rounded-md border bg-white p-2.5" value={region} onChange={(event) => { const next = event.target.value as Region; setRegion(next); if (next !== 'IN') setCycle('YEARLY'); }} aria-label="Billing region">{REGIONS.map((item) => <option key={item.key} value={item.key}>{item.label}</option>)}</select></label><label className="grid gap-1 text-sm font-medium">Billing cycle<select className="rounded-md border bg-white p-2.5" value={cycle} onChange={(event) => setCycle(event.target.value as Cycle)} aria-label="Billing cycle"><option value="YEARLY">Annual</option>{region === 'IN' && <option value="SIX_MONTHLY">Six months</option>}</select></label></div>
      {loading && <p className="text-center text-slate-600" aria-busy="true">Loading approved prices…</p>}{error && <p role="alert" className="mx-auto max-w-xl rounded-lg bg-red-50 p-4 text-center text-red-800">{error}</p>}
      {!loading && !error && <div className="mx-auto grid max-w-5xl gap-6 md:grid-cols-2">{selected?.map((plan) => <article key={plan.key} className="flex flex-col rounded-xl border border-slate-200 p-6 shadow-sm"><p className="text-sm font-semibold text-blue-700">PeoplePilot HRM</p><h2 className="mt-2 text-2xl font-bold">{plan.name}</h2>{plan.price ? <><p className="mt-5 text-3xl font-extrabold">{formatCurrency(plan.price.monthlyMinor / 100, plan.price.currency)}<span className="text-sm font-medium text-slate-500"> / employee / month</span></p><p className="mt-2 text-sm text-slate-600">Billed {plan.price.months === 12 ? 'annually' : 'every six months'} · {formatCurrency(plan.price.amountForMinimumEmployeesMinor / 100, plan.price.currency)} for the minimum {plan.price.minimumEmployees} employees.</p><p className="mt-2 text-xs text-slate-500">Additional employee: {formatCurrency(plan.price.addOn.monthlyMinor / 100, plan.price.currency)} per employee / month. Currency and billing cycle are fixed at signup.</p>{plan.price.tax.breakdownAvailable ? <p className="mt-3 rounded-md bg-emerald-50 p-3 text-xs text-emerald-900">Includes 18% GST: {formatCurrency((plan.price.tax.taxableMinor ?? 0) / 100, plan.price.currency)} taxable value + {formatCurrency((plan.price.tax.taxMinor ?? 0) / 100, plan.price.currency)} GST per employee monthly rate.</p> : <p className="mt-3 text-xs text-slate-500">Tax is included in the displayed total; the tax breakup depends on the billing jurisdiction.</p>}</> : <p className="mt-5 text-sm text-slate-600">Not available for this region and billing cycle.</p>}
        {plan.key === 'complete-ai' ? <div className="mt-auto pt-6"><button type="button" disabled className="w-full cursor-not-allowed rounded-lg bg-slate-300 px-4 py-3 text-center font-semibold text-slate-600">Unavailable for purchase</button><p className="mt-2 text-xs text-slate-500">This plan is unavailable until payroll and AI Reports pass the required CTO retest.</p></div> : <div className="mt-auto pt-6"><button type="button" disabled className="w-full cursor-not-allowed rounded-lg bg-slate-300 px-4 py-3 text-center font-semibold text-slate-600">Online checkout unavailable</button><p className="mt-2 text-xs text-slate-500">Online checkout does not yet support the approved employee quantity and regional price. No payment will be started.</p></div>}</article>)}</div>}
    </section>
  </main>;
}
