'use client';

import { formatCurrency } from '@/lib/currency';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { BrandLogo } from '@/components/branding/BrandLogo';

type Price = { id: string; amountMinor: number; currency: string; billingInterval: string };
type Plan = { id: string; key: string; name: string; description?: string | null; entitlements?: { maxEmployees?: number; employeeLimit?: number; maxUsers?: number; perUserMonthlyFeeMinor?: number; maxStorageMb?: number; modules?: string[] } | null; prices: Price[] };
type Product = { id: string; slug: string; name: string; description?: string | null; plans: Plan[] };
const API = (process.env.NEXT_PUBLIC_API_BASE_URL ?? 'http://localhost:4000').replace(/\/$/, '');

export default function PricingPage() {
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  useEffect(() => { fetch(`${API}/api/v1/products`).then(async (r) => { if (!r.ok) throw new Error('Could not load the live catalogue.'); return r.json() as Promise<Product[]>; }).then(setProducts).catch((e: unknown) => setError(e instanceof Error ? e.message : 'Could not load plans.')).finally(() => setLoading(false)); }, []);
  const money = (price: Price) => formatCurrency(price.amountMinor / 100, price.currency);
  return <main className="min-h-screen bg-white text-slate-900">
    <header className="border-b border-sidebar-border bg-sidebar px-6 py-4 text-sidebar-foreground"><div className="mx-auto flex max-w-7xl items-center justify-between"><Link href="/" aria-label="People Pilot home"><BrandLogo className="h-11 w-44 rounded-md" /></Link><nav className="flex gap-5 text-sm"><Link href="/features">Features</Link><Link href="/contact">Contact</Link><Link href="/login">Login</Link></nav></div></header>
    <section className="mx-auto max-w-7xl px-6 py-16"><div className="mx-auto mb-12 max-w-2xl text-center"><h1 className="text-3xl font-bold">Plans and pricing</h1><p className="mt-3 text-slate-600">Current prices and plan details from the product catalogue.</p><p className="mt-2 text-sm text-slate-500">Taxes are not included in the displayed amounts.</p></div>
      {loading && <p className="text-center text-slate-600">Loading catalogue…</p>}{error && <p role="alert" className="mx-auto max-w-xl rounded-lg bg-red-50 p-4 text-center text-red-800">{error}</p>}
      {!loading && !error && products.length === 0 && <p className="text-center text-slate-600">No products are available yet.</p>}
      <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">{products.flatMap((product) => product.plans.map((plan) => { const monthly = plan.prices.find((price) => price.billingInterval === 'MONTHLY'); const yearly = plan.prices.find((price) => price.billingInterval === 'YEARLY'); const savings = monthly && yearly ? monthly.amountMinor * 12 - yearly.amountMinor : 0; const employeeLimit = plan.entitlements?.maxEmployees ?? plan.entitlements?.employeeLimit; const userLimit = plan.entitlements?.maxUsers; const perUserFee = plan.entitlements?.perUserMonthlyFeeMinor; const currency = monthly?.currency ?? yearly?.currency ?? 'INR'; return <article key={plan.id} className="rounded-xl border border-slate-200 p-6 shadow-sm"><p className="text-sm font-semibold text-blue-700">{product.name}</p><h2 className="mt-2 text-2xl font-bold">{plan.name}</h2>{plan.description && <p className="mt-2 text-sm text-slate-600">{plan.description}</p>}<ul className="mt-4 space-y-1 text-sm text-slate-700">{typeof employeeLimit === 'number' && <li>Up to {employeeLimit} employees</li>}{typeof userLimit === 'number' && <li>Up to {userLimit} registered users</li>}{typeof plan.entitlements?.maxStorageMb === 'number' && <li>{plan.entitlements.maxStorageMb} MB storage</li>}{plan.entitlements?.modules?.map((module) => <li key={module}>{module}</li>)}</ul><ul className="mt-5 space-y-2">{plan.prices.map((price) => <li key={price.id} className="flex justify-between border-t pt-2 text-sm"><span>{price.billingInterval === 'YEARLY' ? 'Yearly' : price.billingInterval === 'MONTHLY' ? 'Monthly' : price.billingInterval}</span><strong>{money(price)}</strong></li>)}</ul>{typeof perUserFee === 'number' && perUserFee > 0 && <p className="mt-3 text-sm text-slate-600"><strong>{formatCurrency(perUserFee / 100, currency)} per registered user / month.</strong> Added to the plan price; yearly billing charges 12 months of this fee.</p>}{savings > 0 && <p className="mt-2 text-sm font-semibold text-emerald-700">Save {formatCurrency(savings / 100, yearly!.currency)} yearly</p>}<Link href="/checkout" className="mt-6 block rounded-lg bg-blue-700 px-4 py-3 text-center font-medium text-white">Choose plan</Link></article>; }))}</div>
    </section>
  </main>;
}
